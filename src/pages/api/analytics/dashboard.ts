// src/pages/api/analytics/dashboard.ts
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
    return new Response(JSON.stringify({ error: 'D1 Database (DB) not bound' }), { status: 500 });
  }

  const url = new URL(request.url);
  const range = url.searchParams.get('range') || '7d';
  const countryFilter = url.searchParams.get('country') || 'ALL';
  const userTypeFilter = url.searchParams.get('userType') || 'ALL';
  const orderedFilter = url.searchParams.get('ordered') || 'ALL';
  const paymentFilter = url.searchParams.get('payment') || 'ALL';

  // 分页参数（每页 20 条，兼顾 D1 读取行数控制与历史数据检索）
  const page = Math.max(1, Number(url.searchParams.get('page') || 1));
  const pageSize = 20;
  const offset = (page - 1) * pageSize;

  const daysMap: Record<string, number> = { today: 1, '7d': 7, '30d': 30, month: 90 };
  const spanDays = daysMap[range] ?? 7;

  const now = Date.now();
  const currentStart = new Date(now - (spanDays - 1) * 86400000).toISOString().slice(0, 10);
  const prevStart = new Date(now - (spanDays * 2 - 1) * 86400000).toISOString().slice(0, 10);
  const prevEnd = new Date(now - spanDays * 86400000).toISOString().slice(0, 10);

  try {
    let trendsResults: any[] = [];
    let prevTrendsResults: any[] = [];

    // 1. 趋势数据：'today' 按小时聚合 24 小时分时折线；其余周期按天查询 daily_metrics
    if (range === 'today') {
      const todayStr = new Date().toISOString().slice(0, 10);
      const yesterdayStr = new Date(now - 86400000).toISOString().slice(0, 10);

      const hourlyRes = await db
        .prepare(
          `SELECT
             substr(created_at, 1, 10) as d_str,
             substr(created_at, 12, 2) || ':00' as hour_str,
             COUNT(DISTINCT CASE WHEN event_type = 'page_view' THEN visitor_id END) as uv_count,
             SUM(CASE WHEN event_type = 'page_view' THEN 1 ELSE 0 END) as pv_count,
             SUM(CASE WHEN event_type = 'add_to_cart' THEN 1 ELSE 0 END) as cart_count,
             SUM(CASE WHEN event_type = 'begin_checkout' THEN 1 ELSE 0 END) as checkout_count,
             SUM(CASE WHEN event_type = 'order_paid' THEN 1 ELSE 0 END) as order_count,
             SUM(CASE WHEN event_type = 'order_paid' THEN amount ELSE 0 END) as gmv,
             SUM(CASE WHEN event_type = 'order_refunded' THEN 1 ELSE 0 END) as refund_count,
             SUM(CASE WHEN event_type = 'order_refunded' THEN amount ELSE 0 END) as refund_amount,
             SUM(CASE WHEN event_type = 'order_disputed' THEN 1 ELSE 0 END) as dispute_count
           FROM track_events
           WHERE substr(created_at, 1, 10) IN (?, ?)
           GROUP BY d_str, hour_str
           ORDER BY hour_str ASC`
        )
        .bind(todayStr, yesterdayStr)
        .all();

      const rows = hourlyRes.results || [];
      const currentHour = new Date().getUTCHours();
      const maxHour = Math.max(currentHour, 5);

      for (let h = 0; h <= maxHour; h++) {
        const hh = `${String(h).padStart(2, '0')}:00`;
        const curRow = rows.find((r: any) => r.d_str === todayStr && r.hour_str === hh);
        const prevRow = rows.find((r: any) => r.d_str === yesterdayStr && r.hour_str === hh);

        trendsResults.push({
          date_str: hh,
          uv_count: Number(curRow?.uv_count || 0),
          pv_count: Number(curRow?.pv_count || 0),
          cart_count: Number(curRow?.cart_count || 0),
          checkout_count: Number(curRow?.checkout_count || 0),
          order_count: Number(curRow?.order_count || 0),
          gmv: Number(curRow?.gmv || 0),
          refund_count: Number(curRow?.refund_count || 0),
          refund_amount: Number(curRow?.refund_amount || 0),
          dispute_count: Number(curRow?.dispute_count || 0),
        });

        prevTrendsResults.push({
          date_str: hh,
          uv_count: Number(prevRow?.uv_count || 0),
          pv_count: Number(prevRow?.pv_count || 0),
          cart_count: Number(prevRow?.cart_count || 0),
          checkout_count: Number(prevRow?.checkout_count || 0),
          order_count: Number(prevRow?.order_count || 0),
          gmv: Number(prevRow?.gmv || 0),
          refund_count: Number(prevRow?.refund_count || 0),
          refund_amount: Number(prevRow?.refund_amount || 0),
          dispute_count: Number(prevRow?.dispute_count || 0),
        });
      }
    } else {
      const currentTrendsRes = await db
        .prepare(
          `SELECT date_str, uv_count, pv_count, cart_count, checkout_count, order_count, gmv, refund_count, refund_amount, dispute_count
           FROM daily_metrics
           WHERE country = 'ALL' AND payment_method = 'ALL' AND date_str >= ?
           ORDER BY date_str ASC`
        )
        .bind(currentStart)
        .all();

      const prevTrendsRes = await db
        .prepare(
          `SELECT date_str, uv_count, pv_count, cart_count, checkout_count, order_count, gmv, refund_count, refund_amount, dispute_count
           FROM daily_metrics
           WHERE country = 'ALL' AND payment_method = 'ALL' AND date_str >= ? AND date_str <= ?
           ORDER BY date_str ASC`
        )
        .bind(prevStart, prevEnd)
        .all();

      trendsResults = currentTrendsRes.results || [];
      prevTrendsResults = prevTrendsRes.results || [];
    }

    // 2. 支付渠道拆分 (PayPal vs Airwallex)
    const paymentRes = await db
      .prepare(
        `SELECT payment_method, SUM(order_count) as orders, SUM(gmv) as gmv, SUM(refund_count) as refunds, SUM(dispute_count) as disputes
         FROM daily_metrics
         WHERE country = 'ALL' AND payment_method != 'ALL' AND date_str >= ?
         GROUP BY payment_method`
      )
      .bind(currentStart)
      .all();

    // 3. 按国家/地区 Top 10 排行
    const countryRes = await db
      .prepare(
        `SELECT country, COUNT(*) as visitors, SUM(total_orders) as orders, SUM(total_spent) as gmv
         FROM visitor_profiles
         WHERE last_seen_at >= ? AND country != 'UNKNOWN'
         GROUP BY country
         ORDER BY gmv DESC, visitors DESC
         LIMIT 10`
      )
      .bind(`${currentStart} 00:00:00`)
      .all();

    // 4. 注册会员 vs 匿名访客归因对比
    const identityRes = await db
      .prepare(
        `SELECT
           CASE WHEN user_id IS NOT NULL AND user_id != '' THEN 'registered' ELSE 'guest' END as identity_type,
           COUNT(*) as visitors,
           SUM(total_orders) as orders,
           SUM(total_spent) as gmv
         FROM visitor_profiles
         WHERE last_seen_at >= ?
         GROUP BY identity_type`
      )
      .bind(`${currentStart} 00:00:00`)
      .all();

    // 5. 动态获取库中所有实际出现过的国家/地区（供筛选下拉框自动渲染）
    const allCountriesRes = await db
      .prepare(
        `SELECT country, COUNT(*) as cnt
         FROM visitor_profiles
         WHERE country IS NOT NULL AND country != '' AND country != 'UNKNOWN'
         GROUP BY country
         ORDER BY cnt DESC`
      )
      .all();

    // 6. 单用户行为与订单明细表（支持多条件筛选 + 分页）
    const conditions: string[] = ['1=1'];
    const params: any[] = [];

    if (countryFilter !== 'ALL') {
      conditions.push('country = ?');
      params.push(countryFilter);
    }
    if (userTypeFilter === 'registered') {
      conditions.push("user_id IS NOT NULL AND user_id != ''");
    } else if (userTypeFilter === 'guest') {
      conditions.push("(user_id IS NULL OR user_id = '')");
    }
    if (orderedFilter === 'yes') {
      conditions.push('total_orders > 0');
    } else if (orderedFilter === 'no') {
      conditions.push('total_orders = 0');
    }
    if (paymentFilter !== 'ALL') {
      conditions.push('last_payment_method = ?');
      params.push(paymentFilter);
    }

    const whereClause = conditions.join(' AND ');

    const totalVisitorsRes = await db
      .prepare(`SELECT COUNT(*) as total FROM visitor_profiles WHERE ${whereClause}`)
      .bind(...params)
      .first();

    const visitorsRes = await db
      .prepare(
        `SELECT visitor_id, user_id, last_ip, country, city, device, traffic_source, total_views, total_carts, total_orders, total_spent, last_payment_method, last_seen_at
         FROM visitor_profiles
         WHERE ${whereClause}
         ORDER BY last_seen_at DESC
         LIMIT ? OFFSET ?`
      )
      .bind(...params, pageSize, offset)
      .all();

    const totalCount = Number(totalVisitorsRes?.total || 0);

    return new Response(
      JSON.stringify({
        trends: trendsResults,
        prevTrends: prevTrendsResults,
        payments: paymentRes.results || [],
        countries: countryRes.results || [],
        identities: identityRes.results || [],
        availableCountries: allCountriesRes.results || [],
        visitors: visitorsRes.results || [],
        visitorPagination: {
          page,
          pageSize,
          total: totalCount,
          totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};