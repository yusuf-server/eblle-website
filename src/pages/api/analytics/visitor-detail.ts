// src/pages/api/analytics/visitor-detail.ts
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

  const url = new URL(request.url);
  const visitorId = url.searchParams.get('visitor_id');
  if (!visitorId || !db) {
    return new Response(JSON.stringify({ error: 'Missing visitor_id' }), { status: 400 });
  }

  try {
    const profile = await db
      .prepare(`SELECT * FROM visitor_profiles WHERE visitor_id = ?`)
      .bind(visitorId)
      .first();

    const eventsRes = await db
      .prepare(
        `SELECT id, event_type, page_url, order_id, payment_method, amount, meta, created_at
         FROM track_events
         WHERE visitor_id = ?
         ORDER BY created_at DESC
         LIMIT 80`
      )
      .bind(visitorId)
      .all();

    return new Response(
      JSON.stringify({
        profile: profile || null,
        events: eventsRes.results || [],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};