import type { APIRoute } from 'astro';

// 简单内存缓存（5 分钟 TTL），避免重复请求打到 WordPress
const CACHE_TTL_MS = 5 * 60 * 1000;
const cache = new Map<string, { data: any; expiresAt: number }>();

const BEST_SELLERS_CAT_ID = '1124';

function getEnv(key: string): string {
  return (import.meta.env[key] || process.env[key] || '').toString().trim();
}

export const POST: APIRoute = async ({ request }) => {
  try {
    const body = await request.json().catch(() => ({}));

    const storeUrl = (getEnv('WC_STORE_URL') || 'https://api.ebbellejewelry.com').replace(/\/$/, '');
    const consumerKey = getEnv('WC_CONSUMER_KEY');
    const consumerSecret = getEnv('WC_CONSUMER_SECRET');

    if (!consumerKey || !consumerSecret) {
      return new Response(
        JSON.stringify({ error: 'Missing WC_CONSUMER_KEY or WC_CONSUMER_SECRET' }),
        { status: 500, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const page = Math.max(1, parseInt(String(body.page || 1), 10) || 1);
    const perPage = Math.min(50, Math.max(1, parseInt(String(body.per_page || 20), 10) || 20));

    // 排序参数白名单映射
    const sortMode = String(body.sort || body.orderby || 'best_selling');
    let orderby = 'popularity';
    let order = 'desc';

    if (sortMode === 'best_selling' || sortMode === 'popularity') {
      orderby = 'popularity';
      order = 'desc';
    } else if (sortMode === 'recommended') {
      // 严格按 WordPress 后台分类的产品顺序 (menu_order)
      orderby = 'menu_order';
      order = 'asc';
    } else if (sortMode === 'new_arrivals' || sortMode === 'date') {
      orderby = 'date';
      order = 'desc';
    } else if (sortMode === 'price_asc') {
      orderby = 'price';
      order = 'asc';
    } else if (sortMode === 'price_desc') {
      orderby = 'price';
      order = 'desc';
    } else if (sortMode === 'price') {
      orderby = 'price';
      order = body.order === 'asc' ? 'asc' : 'desc';
    }

    // 组装 WooCommerce REST API 参数（组合筛选全量透传）
    const params = new URLSearchParams();
    params.set('status', 'publish');
    params.set('per_page', String(perPage));
    params.set('page', String(page));
    params.set('orderby', orderby);
    params.set('order', order);

    // 分类：始终包含 Best Sellers (1124)，如同时选了子分类则逗号拼接
    const extraCat = body.category ? String(body.category).trim() : '';
    if (extraCat && extraCat !== BEST_SELLERS_CAT_ID) {
      const catList = extraCat
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean);
      if (!catList.includes(BEST_SELLERS_CAT_ID)) {
        catList.unshift(BEST_SELLERS_CAT_ID);
      }
      params.set('category', catList.join(','));
    } else {
      params.set('category', BEST_SELLERS_CAT_ID);
    }

    // 材质筛选（WooCommerce 原生属性筛选）
    if (body.material) {
      params.set('attribute', 'pa_material');
      params.set('attribute_term', String(body.material).trim());
    }

    // Ready to Ship（库存状态筛选）
    if (body.stock_status === 'instock' || body.stock_status === 'outofstock') {
      params.set('stock_status', body.stock_status);
    }

    // 价格区间（由 WooCommerce 数据库直接过滤，页码和总数准确）
    if (body.min_price !== undefined && body.min_price !== null && String(body.min_price).trim() !== '') {
      const minVal = parseFloat(String(body.min_price));
      if (!isNaN(minVal) && minVal >= 0) {
        params.set('min_price', String(minVal));
      }
    }
    if (body.max_price !== undefined && body.max_price !== null && String(body.max_price).trim() !== '') {
      const maxVal = parseFloat(String(body.max_price));
      if (!isNaN(maxVal) && maxVal >= 0) {
        params.set('max_price', String(maxVal));
      }
    }

    // 生成唯一缓存 key（包含全部筛选条件 + sortMode）
    const cacheKey = `bs:${sortMode}:${params.toString()}`;
    const forceRefresh = request.headers.get('X-Force-Refresh') === 'true';

    if (!forceRefresh) {
      const cached = cache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return new Response(JSON.stringify(cached.data), {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'X-Cache': 'HIT',
          },
        });
      }
    }

    // 发起单次 WooCommerce 请求（不逐个拉取变体，保护 WordPress CPU）
    params.set('consumer_key', consumerKey);
    params.set('consumer_secret', consumerSecret);

    const wcUrl = `${storeUrl}/wp-json/wc/v3/products?${params.toString()}`;
    const wcRes = await fetch(wcUrl, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'EBBelle-Astro-SSR/1.0',
      },
    });

    if (!wcRes.ok) {
      const errText = await wcRes.text().catch(() => '');
      return new Response(
        JSON.stringify({ error: `WooCommerce API error: ${wcRes.status}`, detail: errText }),
        { status: wcRes.status, headers: { 'Content-Type': 'application/json' } }
      );
    }

    const total = parseInt(wcRes.headers.get('X-WP-Total') || '0', 10) || 0;
    const totalPages = parseInt(wcRes.headers.get('X-WP-TotalPages') || '1', 10) || 1;
    let products = await wcRes.json();

    if (!Array.isArray(products)) {
      products = [];
    }

    // 仅精简返回前端卡片与 Quick Order 所需的字段，减少传输体积
    const payload = {
      products: products.map((p: any) => ({
        id: p.id,
        name: p.name,
        slug: p.slug,
        type: p.type,
        price: p.price,
        regular_price: p.regular_price,
        sale_price: p.sale_price,
        stock_status: p.stock_status,
        stock_quantity: p.stock_quantity,
        manage_stock: p.manage_stock,
        is_in_stock: p.stock_status === 'instock',
        total_sales: parseInt(p.total_sales, 10) || 0,
        date_created: p.date_created,
        average_rating: p.average_rating,
        weight: p.weight,
        images: Array.isArray(p.images) ? p.images.slice(0, 5) : [],
        categories: Array.isArray(p.categories) ? p.categories : [],
        attributes: Array.isArray(p.attributes) ? p.attributes : [],
        variations: Array.isArray(p.variations) ? p.variations : [],
      })),
      total,
      totalPages,
      page,
      per_page: perPage,
    };

    cache.set(cacheKey, { data: payload, expiresAt: Date.now() + CACHE_TTL_MS });

    // 简单限制缓存条目上限，防止内存无限增长
    if (cache.size > 200) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey) cache.delete(oldestKey);
    }

    return new Response(JSON.stringify(payload), {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        'X-Cache': 'MISS',
      },
    });
  } catch (err: any) {
    return new Response(
      JSON.stringify({ error: 'Internal server error', message: err?.message || String(err) }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    );
  }
};