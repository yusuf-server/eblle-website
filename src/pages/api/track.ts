// src/pages/api/track.ts
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';

export const prerender = false;

const BOT_REGEX = /bot|spider|crawler|slurp|bingpreview|facebookexternalhit|headless|lighthouse|pingdom|uptimerobot/i;

export const POST: APIRoute = async ({ request }) => {
  try {
    const ua = request.headers.get('user-agent') || '';
    if (!ua || BOT_REGEX.test(ua)) return new Response(null, { status: 204 });

    const db = (env as any)?.DB;
    if (!db) return new Response(null, { status: 204 });

    const rawText = await request.text();
    if (!rawText) return new Response(null, { status: 204 });
    const body = JSON.parse(rawText);

    const {
      event_type = 'page_view',
      visitor_id,
      user_id = null,
      page_url = '',
      page_title = '',
      traffic_source = 'Direct (直接访问)',
      is_new_session = false,
      meta = {},
    } = body;

    if (!visitor_id || typeof visitor_id !== 'string') {
      return new Response(null, { status: 204 });
    }

    const cleanUserId = user_id ? String(user_id).toLowerCase().trim() : null;
    let profileKey = visitor_id;

    if (cleanUserId) {
      const existing = await db
        .prepare(`SELECT user_id FROM visitor_profiles WHERE visitor_id = ?`)
        .bind(visitor_id)
        .first();
      if (existing && existing.user_id && String(existing.user_id).toLowerCase() !== cleanUserId) {
        profileKey = `acct_${cleanUserId}`;
      }
    }

    // 轻量分支：如果是购物车快照同步（删减商品），仅覆写 cart_snapshot，不增加流水表行数
    if (event_type === 'cart_sync' && Array.isArray(meta?.cart_items)) {
      await db
        .prepare(
          `UPDATE visitor_profiles SET cart_snapshot = ?, last_seen_at = datetime('now') WHERE visitor_id = ?`
        )
        .bind(JSON.stringify(meta.cart_items), profileKey)
        .run();
      return new Response(null, { status: 204 });
    }

    const headers = request.headers;
    const cf = (request as any).cf || {};
    const rawIp =
      headers.get('cf-connecting-ip') ||
      headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
      '127.0.0.1';

    const isLocal = rawIp === '127.0.0.1' || rawIp === '::1' || !headers.get('cf-connecting-ip');
    const mock = isLocal && meta?._mock ? meta._mock : null;

    const ip = mock?.ip || rawIp;
    const country = (mock?.country || cf.country || headers.get('cf-ipcountry') || 'UNKNOWN').toUpperCase();
    const city = mock?.city || cf.city || headers.get('cf-ipcity') || '';
    const lat = mock?.lat ?? (cf.latitude ? Number(cf.latitude) : null);
    const lng = mock?.lng ?? (cf.longitude ? Number(cf.longitude) : null);
    const device = /Mobile|Android|iPhone|iPad/i.test(ua) ? 'Mobile' : 'Desktop';
    const dateStr = new Date().toISOString().slice(0, 10);

    const isPv = event_type === 'page_view' ? 1 : 0;
    const isCart = event_type === 'add_to_cart' ? 1 : 0;
    const isCheckout = event_type === 'begin_checkout' ? 1 : 0;
    const isUv = is_new_session ? 1 : 0;

    const mergedMeta = JSON.stringify({ ...meta, page_title, traffic_source });

    await db.batch([
      db.prepare(
        `INSERT INTO track_events (event_type, visitor_id, user_id, ip, country, city, lat, lng, device, page_url, meta)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(event_type, profileKey, cleanUserId, ip, country, city, lat, lng, device, page_url, mergedMeta),

      db.prepare(
        `INSERT INTO visitor_profiles (visitor_id, user_id, last_ip, country, city, lat, lng, device, traffic_source, last_event, total_views, total_carts, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(visitor_id) DO UPDATE SET
           user_id = COALESCE(excluded.user_id, visitor_profiles.user_id),
           last_ip = excluded.last_ip,
           country = excluded.country,
           city = COALESCE(NULLIF(excluded.city, ''), visitor_profiles.city),
           lat = COALESCE(excluded.lat, visitor_profiles.lat),
           lng = COALESCE(excluded.lng, visitor_profiles.lng),
           device = excluded.device,
           traffic_source = COALESCE(NULLIF(excluded.traffic_source, 'Direct (直接访问)'), visitor_profiles.traffic_source),
           last_event = CASE WHEN excluded.last_event = 'page_view' AND visitor_profiles.last_event IN ('add_to_cart', 'begin_checkout') THEN visitor_profiles.last_event ELSE excluded.last_event END,
           total_views = total_views + excluded.total_views,
           total_carts = total_carts + excluded.total_carts,
           last_seen_at = datetime('now')`
      ).bind(profileKey, cleanUserId, ip, country, city, lat, lng, device, traffic_source, event_type, isPv, isCart),

      db.prepare(
        `INSERT INTO daily_metrics (date_str, country, payment_method, uv_count, pv_count, cart_count, checkout_count)
         VALUES (?, 'ALL', 'ALL', ?, ?, ?, ?)
         ON CONFLICT(date_str, country, payment_method) DO UPDATE SET
           uv_count = uv_count + excluded.uv_count,
           pv_count = pv_count + excluded.pv_count,
           cart_count = cart_count + excluded.cart_count,
           checkout_count = checkout_count + excluded.checkout_count`
      ).bind(dateStr, isUv, isPv, isCart, isCheckout),
    ]);

    return new Response(null, { status: 204 });
  } catch {
    return new Response(null, { status: 204 });
  }
};