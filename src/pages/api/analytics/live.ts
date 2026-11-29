// src/pages/api/analytics/live.ts
import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';

export const prerender = false;

export const GET: APIRoute = async ({ request }) => {
  const cfEnv = env as any;
  const db = cfEnv?.DB;
  const adminToken = cfEnv?.ANALYTICS_ADMIN_TOKEN || import.meta.env.ANALYTICS_ADMIN_TOKEN;

  const authHeader = request.headers.get('Authorization');
  const token = authHeader?.replace('Bearer ', '').trim();
  if (!adminToken || token !== adminToken) {
    return new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 });
  }

  if (!db) {
    return new Response(JSON.stringify({ error: 'DB not bound' }), { status: 500 });
  }

  try {
    const todayStr = new Date().toISOString().slice(0, 10);

    // 仅统计最近 5 分钟内真正活跃的访客（超过 5 分钟自动退出在线状态）
    const activeRes = await db
      .prepare(
        `SELECT visitor_id, user_id, last_ip as ip, country, city, lat, lng, last_event, total_spent, last_seen_at
         FROM visitor_profiles
         WHERE last_seen_at >= datetime('now', '-5 minutes')
         ORDER BY last_seen_at DESC
         LIMIT 50`
      )
      .all();

    const todayRes = await db
      .prepare(
        `SELECT COALESCE(gmv, 0) as gmv, COALESCE(order_count, 0) as order_count, COALESCE(uv_count, 0) as uv_count
         FROM daily_metrics
         WHERE date_str = ? AND country = 'ALL' AND payment_method = 'ALL'`
      )
      .bind(todayStr)
      .first();

    return new Response(
      JSON.stringify({
        activeVisitors: activeRes.results || [],
        todaySummary: todayRes || { gmv: 0, order_count: 0, uv_count: 0 },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};