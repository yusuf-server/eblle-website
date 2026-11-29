-- schema.sql
-- 1. 行为与订单明细表
CREATE TABLE IF NOT EXISTS track_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    event_type TEXT NOT NULL,           -- 'page_view' | 'view_item' | 'add_to_cart' | 'begin_checkout' | 'order_paid' | 'order_refunded' | 'order_disputed'
    visitor_id TEXT NOT NULL,
    user_id TEXT,
    ip TEXT,
    country TEXT,
    city TEXT,
    lat REAL,                           -- Cloudflare 边缘经度
    lng REAL,                           -- Cloudflare 边缘纬度
    device TEXT,
    page_url TEXT,
    order_id TEXT,
    payment_method TEXT,                -- 'paypal' | 'airwallex_card'
    amount REAL DEFAULT 0,
    currency TEXT DEFAULT 'USD',
    meta TEXT,
    created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_events_created_at ON track_events(created_at);
CREATE INDEX IF NOT EXISTS idx_events_visitor_id ON track_events(visitor_id);
CREATE INDEX IF NOT EXISTS idx_events_event_type ON track_events(event_type);

-- 2. 访客画像与实时活跃表（同时支撑 3D 地球与访客列表）
CREATE TABLE IF NOT EXISTS visitor_profiles (
    visitor_id TEXT PRIMARY KEY,
    user_id TEXT,
    last_ip TEXT,
    country TEXT,
    city TEXT,
    lat REAL,
    lng REAL,
    device TEXT,
    last_event TEXT DEFAULT 'page_view', -- 最新动作阶段（用于 3D 地球颜色区分）
    total_views INTEGER DEFAULT 0,
    total_carts INTEGER DEFAULT 0,
    total_orders INTEGER DEFAULT 0,
    total_spent REAL DEFAULT 0,
    last_payment_method TEXT,
    last_seen_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_profiles_last_seen ON visitor_profiles(last_seen_at);
CREATE INDEX IF NOT EXISTS idx_profiles_country ON visitor_profiles(country);

-- 3. 按日经营指标汇总表（支撑 Shopify 看板秒级查询与环比计算）
CREATE TABLE IF NOT EXISTS daily_metrics (
    date_str TEXT NOT NULL,
    country TEXT NOT NULL DEFAULT 'ALL',
    payment_method TEXT NOT NULL DEFAULT 'ALL',
    uv_count INTEGER DEFAULT 0,
    pv_count INTEGER DEFAULT 0,
    cart_count INTEGER DEFAULT 0,
    checkout_count INTEGER DEFAULT 0,
    order_count INTEGER DEFAULT 0,
    gmv REAL DEFAULT 0,
    refund_count INTEGER DEFAULT 0,
    refund_amount REAL DEFAULT 0,
    dispute_count INTEGER DEFAULT 0,
    PRIMARY KEY (date_str, country, payment_method)
);