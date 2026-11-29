/**
 * Airwallex 异步 Webhook 接收端点
 * 监听 payment_intent.succeeded、refund.* 与 payment_dispute.*，同步 WooCommerce 并上报 D1 经营分析事件
 */
import type { APIRoute } from 'astro';
import { getEnv, validateEnv } from '../../../lib/env';
import { trackServerEvent } from '../../../lib/analytics';

export const prerender = false;

const FX_TO_USD: Record<string, number> = {
  USD: 1,
  EUR: 1.087,
  GBP: 1.266,
  CAD: 0.735,
  AUD: 0.65,
  JPY: 0.0067,
};

function toUsdAmount(amount: number, currency: string): number {
  const cur = String(currency || 'USD').toUpperCase();
  if (cur === 'USD') return Number(amount.toFixed(2));
  const rate = FX_TO_USD[cur] || 1;
  return Number((amount * rate).toFixed(2));
}

async function hmacSha256Hex(secretStr: string, payload: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secretStr),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const signedBuffer = await crypto.subtle.sign('HMAC', key, encoder.encode(payload));
  return Array.from(new Uint8Array(signedBuffer))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function verifyAirwallexSignature(
  secret: string,
  timestamp: string,
  rawBody: string,
  signatureHeader: string
): Promise<boolean> {
  if (!secret || !timestamp || !signatureHeader) return false;

  const cleanSecret = secret.trim();
  const cleanTs = timestamp.trim();
  const cleanSig = signatureHeader.trim().replace(/^(v1=|sha256=)/i, '').toLowerCase();
  const signedPayload = `${cleanTs}${rawBody}`;

  const expectedFull = await hmacSha256Hex(cleanSecret, signedPayload);
  if (expectedFull === cleanSig) return true;

  if (cleanSecret.startsWith('whsec_')) {
    const strippedSecret = cleanSecret.slice(6);
    const expectedStripped = await hmacSha256Hex(strippedSecret, signedPayload);
    if (expectedStripped === cleanSig) return true;
  }

  return false;
}

export const POST: APIRoute = async (context) => {
  const { request } = context;
  try {
    const env = getEnv(context);
    const validation = validateEnv(env, false);
    if (!validation.valid) {
      return new Response(
        JSON.stringify({ error: 'Server configuration error', missing: validation.missing }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const rawBody = await request.text();
    const webhookSecret = env.AIRWALLEX_WEBHOOK_SECRET || '';
    const isProd = (env.AIRWALLEX_ENV || '').toLowerCase() === 'prod';

    if (webhookSecret) {
      const timestamp =
        request.headers.get('x-timestamp') ||
        request.headers.get('x-airwallex-timestamp') ||
        '';
      const signature =
        request.headers.get('x-signature') ||
        request.headers.get('x-airwallex-signature') ||
        request.headers.get('airwallex-signature') ||
        '';

      const isValid = await verifyAirwallexSignature(webhookSecret, timestamp, rawBody, signature);

      if (!isValid) {
        console.warn('⚠️ Airwallex Webhook 签名未匹配:', {
          isProd,
          hasTimestamp: Boolean(timestamp),
          sigPreview: signature.slice(0, 16),
        });
        if (isProd) {
          return new Response(JSON.stringify({ error: 'Invalid signature' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }
    }

    const event = JSON.parse(rawBody);
    const eventName = String(event?.name || '');
    const obj = event?.data?.object || {};

    const wcAuth = btoa(`${env.WC_CONSUMER_KEY}:${env.WC_CONSUMER_SECRET}`);
    const wcBase = env.WC_STORE_URL;

    // 1. 支付成功兜底核单 + 上报 order_paid（与 confirm-order.ts 严格互斥防重）
    if (eventName === 'payment_intent.succeeded') {
      const orderId = parseInt(String(obj.merchant_order_id || obj.metadata?.wc_order_id || '0'), 10);
      const attemptId = obj.latest_payment_attempt?.id || obj.id || '';

      if (orderId > 0) {
        const checkRes = await fetch(`${wcBase}/wp-json/wc/v3/orders/${orderId}`, {
          headers: { Authorization: `Basic ${wcAuth}` },
        });
        if (checkRes.ok) {
          const existing = await checkRes.json();
          const metaList = Array.isArray(existing.meta_data) ? existing.meta_data : [];
          const alreadyReported = metaList.some(
            (m: any) => m.key === '_eb_analytics_paid_reported' && m.value === 'yes'
          );

          if (existing.status !== 'processing' && existing.status !== 'completed' && existing.status !== 'refunded') {
            await fetch(`${wcBase}/wp-json/wc/v3/orders/${orderId}`, {
              method: 'PUT',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Basic ${wcAuth}`,
              },
              body: JSON.stringify({
                status: 'processing',
                set_paid: true,
                payment_method: 'airwallex_card',
                payment_method_title: 'Credit / Debit Card (Airwallex)',
                transaction_id: attemptId,
                meta_data: [
                  { key: '_airwallex_intent_id', value: obj.id || '' },
                  { key: '_airwallex_attempt_id', value: attemptId },
                  { key: '_airwallex_payment_status', value: 'SUCCEEDED' },
                  { key: '_eb_analytics_paid_reported', value: 'yes' },
                ],
              }),
            });

            if (!alreadyReported) {
              const savedVisitorId =
                metaList.find((m: any) => m.key === '_eb_visitor_id')?.value ||
                obj.metadata?.eb_visitor_id ||
                null;
              let savedGeo: any = {};
              try {
                const geoRaw = metaList.find((m: any) => m.key === '_eb_analytics_geo')?.value;
                if (geoRaw) savedGeo = JSON.parse(geoRaw);
              } catch {}

              const rawAmount = parseFloat(String(obj.amount || existing.total || '0')) || 0;
              const rawCurrency = String(obj.currency || existing.currency || 'USD').toUpperCase();

              const orderItems = Array.isArray(existing.line_items) ? existing.line_items : [];

            await trackServerEvent({
              eventType: 'order_paid',
              orderId: String(orderId),
              userId: existing.billing?.email || obj.customer?.email || null,
              visitorId: savedVisitorId || savedGeo.visitorId || null,
              country: savedGeo.country || existing.billing?.country || 'UNKNOWN',
              ip: savedGeo.ip || '',
              lat: savedGeo.lat ?? null,
              lng: savedGeo.lng ?? null,
              paymentMethod: 'airwallex_card',
              amount: toUsdAmount(rawAmount, rawCurrency),
              currency: 'USD',
              meta: {
                items: orderItems.map((it: any) => ({
                  title: it.name || it.title || '',
                  qty: Number(it.quantity) || 1,
                  price: Number(it.price || 0),
                  image: it.image?.src || (typeof it.image === 'string' ? it.image : ''),
                })),
              },
            });
            }
          }
        }
      }
    }

    // 2. 退款受理或结算完成（refund.accepted / refund.settled / refund.succeeded）自动同步 WooCommerce 订单退款 + 上报 order_refunded
    if (
      eventName === 'refund.accepted' ||
      eventName === 'refund.settled' ||
      eventName === 'refund.succeeded'
    ) {
      const orderId = parseInt(String(obj.merchant_order_id || obj.metadata?.wc_order_id || '0'), 10);
      const refundId = String(obj.id || '');
      const refundAmount = parseFloat(String(obj.amount || '0')) || 0;
      const refundReason = String(obj.reason || 'Airwallex Refund');
      const refundStatusLabel = eventName === 'refund.accepted' ? 'ACCEPTED' : 'SETTLED';

      if (orderId > 0) {
        const orderRes = await fetch(`${wcBase}/wp-json/wc/v3/orders/${orderId}`, {
          headers: { Authorization: `Basic ${wcAuth}` },
        });

        if (orderRes.ok) {
          const orderData = await orderRes.json();
          const orderTotal = parseFloat(String(orderData.total || '0')) || 0;
          const metaList = Array.isArray(orderData.meta_data) ? orderData.meta_data : [];

          // 幂等防重：检查是否已处理过同一笔 refundId
          const alreadyProcessed =
            metaList.some((m: any) => m.key === '_airwallex_refund_id' && m.value === refundId);

          if (!alreadyProcessed && orderData.status !== 'refunded') {
            const finalRefundAmount = refundAmount > 0 ? refundAmount : orderTotal;

            await fetch(`${wcBase}/wp-json/wc/v3/orders/${orderId}/refunds`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Basic ${wcAuth}`,
              },
              body: JSON.stringify({
                amount: finalRefundAmount.toFixed(2),
                reason: `${refundReason} (Airwallex ID: ${refundId})`,
                api_refund: false,
              }),
            }).catch(() => {});

            const isFullRefund = refundAmount <= 0 || refundAmount >= orderTotal - 0.01;
            await fetch(`${wcBase}/wp-json/wc/v3/orders/${orderId}`, {
              method: 'PUT',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Basic ${wcAuth}`,
              },
              body: JSON.stringify({
                ...(isFullRefund ? { status: 'refunded' } : {}),
                meta_data: [
                  { key: '_airwallex_refund_id', value: refundId },
                  { key: '_airwallex_refund_status', value: refundStatusLabel },
                ],
              }),
            });

            // 上报 order_refunded 到经营分析看板
            const savedVisitorId = metaList.find((m: any) => m.key === '_eb_visitor_id')?.value || null;
            let savedGeo: any = {};
            try {
              const geoRaw = metaList.find((m: any) => m.key === '_eb_analytics_geo')?.value;
              if (geoRaw) savedGeo = JSON.parse(geoRaw);
            } catch {}

            const rawCurrency = String(obj.currency || orderData.currency || 'USD').toUpperCase();

            const orderItems = Array.isArray(orderData.line_items) ? orderData.line_items : [];

          await trackServerEvent({
            eventType: 'order_refunded',
            orderId: String(orderId),
            userId: orderData.billing?.email || null,
            visitorId: savedVisitorId || savedGeo.visitorId || null,
            country: savedGeo.country || orderData.billing?.country || 'UNKNOWN',
            paymentMethod: 'airwallex_card',
            amount: toUsdAmount(finalRefundAmount, rawCurrency),
            currency: 'USD',
            meta: {
              items: orderItems.map((it: any) => ({
                title: it.name || it.title || '',
                qty: Number(it.quantity) || 1,
                price: Number(it.price || 0),
                image: it.image?.src || (typeof it.image === 'string' ? it.image : ''),
              })),
            },
          });
          } else if (alreadyProcessed && refundStatusLabel === 'SETTLED') {
            await fetch(`${wcBase}/wp-json/wc/v3/orders/${orderId}`, {
              method: 'PUT',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Basic ${wcAuth}`,
              },
              body: JSON.stringify({
                meta_data: [{ key: '_airwallex_refund_status', value: 'SETTLED' }],
              }),
            }).catch(() => {});
          }
        }
      }
    }

    // 3. 信用卡拒付 / 争议事件（payment_dispute.*）上报 order_disputed 红线监控
    if (eventName.startsWith('payment_dispute.')) {
      const orderId = parseInt(
        String(obj.merchant_order_id || obj.payment_intent?.merchant_order_id || obj.metadata?.wc_order_id || '0'),
        10
      );
      const disputeId = String(obj.id || '');
      const disputeAmount = parseFloat(String(obj.amount || '0')) || 0;
      const disputeCurrency = String(obj.currency || 'USD').toUpperCase();

      if (orderId > 0) {
        const orderRes = await fetch(`${wcBase}/wp-json/wc/v3/orders/${orderId}`, {
          headers: { Authorization: `Basic ${wcAuth}` },
        });
        if (orderRes.ok) {
          const orderData = await orderRes.json();
          const metaList = Array.isArray(orderData.meta_data) ? orderData.meta_data : [];
          const disputeReported = metaList.some(
            (m: any) => m.key === '_airwallex_dispute_id' && m.value === disputeId
          );

          if (!disputeReported) {
            await fetch(`${wcBase}/wp-json/wc/v3/orders/${orderId}`, {
              method: 'PUT',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Basic ${wcAuth}`,
              },
              body: JSON.stringify({
                meta_data: [
                  { key: '_airwallex_dispute_id', value: disputeId || 'reported' },
                  { key: '_airwallex_dispute_status', value: eventName },
                ],
              }),
            }).catch(() => {});

            const savedVisitorId = metaList.find((m: any) => m.key === '_eb_visitor_id')?.value || null;
            const orderTotal = parseFloat(String(orderData.total || '0')) || 0;

            await trackServerEvent({
              eventType: 'order_disputed',
              orderId: String(orderId),
              userId: orderData.billing?.email || null,
              visitorId: savedVisitorId || null,
              country: orderData.billing?.country || 'UNKNOWN',
              paymentMethod: 'airwallex_card',
              amount: toUsdAmount(disputeAmount > 0 ? disputeAmount : orderTotal, disputeCurrency),
              currency: 'USD',
            });
          }
        }
      }
    }

    return new Response(JSON.stringify({ received: true, event: eventName }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    console.error('❌ Airwallex Webhook Error:', err);
    return new Response(JSON.stringify({ error: err.message || 'Webhook processing failed' }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};