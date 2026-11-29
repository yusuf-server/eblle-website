// src/lib/analytics.ts
import { env as workerEnv } from 'cloudflare:workers';

export type ServerEventType = 'order_paid' | 'order_refunded' | 'order_disputed';

export interface ServerTrackPayload {
  eventType: ServerEventType;
  orderId: string;
  userId?: string | null;       // 结账/订单邮箱（或登录邮箱）
  accountEmail?: string | null; // 明确传入的登录账号邮箱（如有，优先级最高）
  visitorId?: string | null;
  country?: string | null;
  ip?: string | null;
  lat?: number | null;
  lng?: number | null;
  paymentMethod: 'paypal' | 'airwallex_card' | string;
  amount: number;
  currency?: string;
  meta?: Record<string, unknown>;
}

export async function trackServerEvent(
  envOrPayload: any,
  maybePayload?: ServerTrackPayload
): Promise<void> {
  try {
    const hasExplicitEnv = maybePayload !== undefined;
    const activeEnv = hasExplicitEnv ? envOrPayload : workerEnv;
    const payload: ServerTrackPayload = hasExplicitEnv ? maybePayload! : envOrPayload;

    const db = activeEnv?.DB || (workerEnv as any)?.DB;
    if (!db || !payload || !payload.orderId) return;

    const {
      eventType,
      orderId,
      userId = null,
      accountEmail = null,
      visitorId,
      country = 'UNKNOWN',
      ip = '',
      lat = null,
      lng = null,
      paymentMethod,
      amount = 0,
      currency = 'USD',
      meta = {},
    } = payload;

    const cleanOrderId = String(orderId).trim();

    // =========================================================================
    // 防线 1：订单事件幂等防重（同一订单的付款/全额退款/拒付只记一次，防止 Webhook 重试翻倍）
    // =========================================================================
    const duplicateCheck = await db
      .prepare(`SELECT id FROM track_events WHERE order_id = ? AND event_type = ? LIMIT 1`)
      .bind(cleanOrderId, eventType)
      .first();

    if (duplicateCheck) {
      return; // 已记录过，静默跳过
    }

    const cleanCountry = (country || 'UNKNOWN').toUpperCase();
    const dateStr = new Date().toISOString().slice(0, 10);
    const cleanInputEmail = (accountEmail || userId || '').toLowerCase().trim() || null;

    let resolvedAccountEmail: string | null = accountEmail ? accountEmail.toLowerCase().trim() : null;
    let targetProfileKey = visitorId || (cleanInputEmail ? `acct_${cleanInputEmail}` : `server_${cleanOrderId}`);

    // =========================================================================
    // 防线 2：退款 / 拒付优先溯源原订单（order_paid）的归属人，绝不串号！
    // =========================================================================
    if (eventType === 'order_refunded' || eventType === 'order_disputed') {
      const origOrder = await db
        .prepare(`SELECT visitor_id, user_id, country FROM track_events WHERE order_id = ? AND event_type = 'order_paid' LIMIT 1`)
        .bind(cleanOrderId)
        .first();

      if (origOrder) {
        targetProfileKey = origOrder.visitor_id;
        resolvedAccountEmail = origOrder.user_id || cleanInputEmail;
      } else if (cleanInputEmail) {
        const byEmail = await db
          .prepare(`SELECT visitor_id FROM visitor_profiles WHERE lower(user_id) = ? ORDER BY last_seen_at DESC LIMIT 1`)
          .bind(cleanInputEmail)
          .first();
        targetProfileKey = byEmail?.visitor_id || `acct_${cleanInputEmail}`;
        resolvedAccountEmail = cleanInputEmail;
      }
    } else if (visitorId) {
      // 正常下单（order_paid）：检查当前浏览器是否已登录
      const existingProfile = await db
        .prepare(`SELECT visitor_id, user_id FROM visitor_profiles WHERE visitor_id = ?`)
        .bind(visitorId)
        .first();

      if (existingProfile?.user_id) {
        // 规则1：当前浏览器已登录，无论结账填写什么收件邮箱，一律归并到已登录账号
        resolvedAccountEmail = String(existingProfile.user_id).toLowerCase().trim();
        targetProfileKey = visitorId;
      } else if (cleanInputEmail) {
        // 规则2：当前浏览器未登录（Guest），但结账填写了邮箱
        targetProfileKey = existingProfile ? visitorId : `acct_${cleanInputEmail}`;
        resolvedAccountEmail = cleanInputEmail;
      }
    } else if (cleanInputEmail) {
      const byEmail = await db
        .prepare(`SELECT visitor_id FROM visitor_profiles WHERE lower(user_id) = ? ORDER BY last_seen_at DESC LIMIT 1`)
        .bind(cleanInputEmail)
        .first();
      targetProfileKey = byEmail?.visitor_id || `acct_${cleanInputEmail}`;
      resolvedAccountEmail = cleanInputEmail;
    }

    const fullMeta = JSON.stringify({
      ...meta,
      ...(cleanInputEmail && cleanInputEmail !== resolvedAccountEmail ? { checkout_email: cleanInputEmail } : {}),
    });

    const statements: any[] = [];

    // 写入明细流水表
    statements.push(
      db.prepare(
        `INSERT INTO track_events 
        (event_type, visitor_id, user_id, ip, country, lat, lng, order_id, payment_method, amount, currency, meta) 
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(
        eventType,
        targetProfileKey,
        resolvedAccountEmail,
        ip,
        cleanCountry,
        lat,
        lng,
        cleanOrderId,
        paymentMethod,
        amount,
        currency,
        fullMeta
      )
    );

    // 更新按日经营指标汇总表
    const isPaid = eventType === 'order_paid' ? 1 : 0;
    const paidAmt = eventType === 'order_paid' ? amount : 0;
    const isRefund = eventType === 'order_refunded' ? 1 : 0;
    const refundAmt = eventType === 'order_refunded' ? amount : 0;
    const isDispute = eventType === 'order_disputed' ? 1 : 0;

    const upsertDaily = (c: string, pm: string) =>
      db.prepare(
        `INSERT INTO daily_metrics (date_str, country, payment_method, order_count, gmv, refund_count, refund_amount, dispute_count)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(date_str, country, payment_method) DO UPDATE SET
           order_count = order_count + excluded.order_count,
           gmv = gmv + excluded.gmv,
           refund_count = refund_count + excluded.refund_count,
           refund_amount = refund_amount + excluded.refund_amount,
           dispute_count = dispute_count + excluded.dispute_count`
      ).bind(dateStr, c, pm, isPaid, paidAmt, isRefund, refundAmt, isDispute);

    statements.push(upsertDaily('ALL', 'ALL'));
    statements.push(upsertDaily('ALL', paymentMethod));
    statements.push(upsertDaily(cleanCountry, 'ALL'));

    // 更新归并后的客户主档案
    if (isPaid) {
      statements.push(
        db.prepare(
          `INSERT INTO visitor_profiles (visitor_id, user_id, last_ip, country, lat, lng, last_event, total_orders, total_spent, last_payment_method, last_seen_at)
           VALUES (?, ?, ?, ?, ?, ?, 'order_paid', 1, ?, ?, datetime('now'))
           ON CONFLICT(visitor_id) DO UPDATE SET
             user_id = COALESCE(visitor_profiles.user_id, excluded.user_id),
             total_orders = total_orders + 1,
             total_spent = total_spent + excluded.total_spent,
             last_payment_method = excluded.last_payment_method,
             last_event = 'order_paid',
             last_seen_at = datetime('now')`
        ).bind(targetProfileKey, resolvedAccountEmail, ip, cleanCountry, lat, lng, amount, paymentMethod)
      );
    }

    await db.batch(statements);
  } catch (err) {
    console.error('[Analytics Silent Error]:', err);
  }
}