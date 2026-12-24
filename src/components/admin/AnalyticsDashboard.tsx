// src/components/admin/AnalyticsDashboard.tsx
import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  ResponsiveContainer,
  ComposedChart,
  Line,
  Area,
  AreaChart,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import {
  Globe,
  TrendingUp,
  Lock,
  RefreshCw,
  LogOut,
  Eye,
  X,
  ShoppingBag,
  Compass,
  Calendar as CalendarIcon,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import ShopifyLiveGlobe, { type LiveVisitorPoint } from './ShopifyLiveGlobe';

interface DailyMetric {
  date_str: string;
  uv_count: number;
  pv_count: number;
  cart_count: number;
  checkout_count: number;
  order_count: number;
  gmv: number;
  refund_count: number;
  refund_amount: number;
  dispute_count: number;
}

const COUNTRY_NAMES: Record<string, string> = {
  US: '美国', GB: '英国', AU: '澳大利亚', CA: '加拿大', DE: '德国',
  FR: '法国', IT: '意大利', ES: '西班牙', NL: '荷兰', SE: '瑞典',
  NO: '挪威', DK: '丹麦', FI: '芬兰', CH: '瑞士', AT: '奥地利',
  BE: '比利时', IE: '爱尔兰', PT: '葡萄牙', PL: '波兰', CZ: '捷克',
  GR: '希腊', JP: '日本', KR: '韩国', SG: '新加坡', HK: '中国香港',
  TW: '中国台湾', MO: '中国澳门', CN: '中国大陆', MY: '马来西亚', TH: '泰国',
  VN: '越南', PH: '菲律宾', ID: '印度尼西亚', IN: '印度', AE: '阿联酋',
  SA: '沙特阿拉伯', QA: '卡塔尔', KW: '科威特', IL: '以色列', TR: '土耳其',
  BR: '巴西', MX: '墨西哥', AR: '阿根廷', CL: '智利', CO: '哥伦比亚',
  NZ: '新西兰', ZA: '南非',
};

function formatCountryLabel(code: string, count?: number) {
  const upper = (code || '').toUpperCase();
  const zh = COUNTRY_NAMES[upper];
  const base = zh ? `${zh} (${upper})` : upper;
  return typeof count === 'number' ? `${base} · ${count}` : base;
}

function calcDelta(curr: number, prev: number): { text: string; isPositive: boolean } {
  if (prev === 0) return { text: curr > 0 ? '↗ 100%' : '— 0.0%', isPositive: curr >= 0 };
  const pct = ((curr - prev) / prev) * 100;
  return {
    text: `${pct >= 0 ? '↗' : '↘'} ${Math.abs(pct).toFixed(1)}%`,
    isPositive: pct >= 0,
  };
}

function pad2(n: number) {
  return String(n).padStart(2, '0');
}

function toYMD(y: number, mZeroBased: number, d: number) {
  return `${y}-${pad2(mZeroBased + 1)}-${pad2(d)}`;
}

function Sparkline({
  data,
  dataKey,
  prevKey,
  showCompare,
  color = '#007ace',
}: {
  data: any[];
  dataKey: string;
  prevKey?: string;
  showCompare: boolean;
  color?: string;
}) {
  const chartData = data.length > 0 ? data : [{ [dataKey]: 0, [prevKey || 'p']: 0 }, { [dataKey]: 0, [prevKey || 'p']: 0 }];
  return (
    <div style={{ width: '100%', height: 76, marginTop: 12 }}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={chartData} margin={{ top: 4, right: 2, left: 2, bottom: 0 }}>
          <Area type="monotone" dataKey={dataKey} stroke={color} strokeWidth={2} fill={color} fillOpacity={0.08} isAnimationActive={false} />
          {showCompare && prevKey && (
            <Line type="monotone" dataKey={prevKey} stroke="#b5b9bd" strokeWidth={1.5} strokeDasharray="4 4" dot={false} isAnimationActive={false} />
          )}
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

function renderSourceBadge(source?: string) {
  const s = source || 'Direct (直接访问)';
  if (s.startsWith('AI')) {
    return <span style={{ padding: '2px 8px', borderRadius: 6, fontSize: 11, fontWeight: 600, backgroundColor: '#f3e8ff', color: '#7e22ce' }}>✨ {s}</span>;
  }
  if (s.startsWith('社媒')) {
    return <span style={{ padding: '2px 8px', borderRadius: 6, fontSize: 11, fontWeight: 500, backgroundColor: '#e0f2fe', color: '#0369a1' }}>{s}</span>;
  }
  if (s.startsWith('搜索')) {
    return <span style={{ padding: '2px 8px', borderRadius: 6, fontSize: 11, fontWeight: 500, backgroundColor: '#e3f1df', color: '#008060' }}>{s}</span>;
  }
  return <span style={{ padding: '2px 8px', borderRadius: 6, fontSize: 11, backgroundColor: '#f1f2f4', color: '#5c5f62' }}>{s}</span>;
}

export default function AnalyticsDashboard() {
  const [token, setToken] = useState('');
  const [tokenInput, setTokenInput] = useState('');
  const [isAuthed, setIsAuthed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const [activeTab, setActiveTab] = useState<'overview' | 'live'>('overview');

  // 默认时间选项为「今日 (today)」
  const todayStr = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const [range, setRange] = useState('today');
  const [customStart, setCustomStart] = useState(todayStr);
  const [customEnd, setCustomEnd] = useState(todayStr);

  // 日历弹窗状态
  const [calendarOpen, setCalendarOpen] = useState(false);
  const calendarRef = useRef<HTMLDivElement | null>(null);
  const nowObj = new Date();
  const [viewYear, setViewYear] = useState(nowObj.getFullYear());
  const [viewMonth, setViewMonth] = useState(nowObj.getMonth()); // 0 - 11
  const [draftStart, setDraftStart] = useState<string>(todayStr);
  const [draftEnd, setDraftEnd] = useState<string>(todayStr);

  const [showCompare, setShowCompare] = useState(true);
  const [countryFilter, setCountryFilter] = useState('ALL');
  const [userTypeFilter, setUserTypeFilter] = useState('ALL');
  const [orderedFilter, setOrderedFilter] = useState('ALL');
  const [paymentFilter, setPaymentFilter] = useState('ALL');

  const [page, setPage] = useState(1);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 20, total: 0, totalPages: 1 });
  const [availableCountries, setAvailableCountries] = useState<{ country: string; cnt: number }[]>([]);

  const [trends, setTrends] = useState<DailyMetric[]>([]);
  const [prevTrends, setPrevTrends] = useState<DailyMetric[]>([]);
  const [payments, setPayments] = useState<any[]>([]);
  const [countries, setCountries] = useState<any[]>([]);
  const [identities, setIdentities] = useState<any[]>([]);
  const [visitors, setVisitors] = useState<any[]>([]);

  const [liveVisitors, setLiveVisitors] = useState<LiveVisitorPoint[]>([]);
  const [todaySummary, setTodaySummary] = useState({ gmv: 0, order_count: 0, uv_count: 0 });
  const [focusCoords, setFocusCoords] = useState<{ lat: number; lng: number } | null>(null);

  const [selectedVisitor, setSelectedVisitor] = useState<any | null>(null);
  const [selectedProfileDetail, setSelectedProfileDetail] = useState<any | null>(null);
  const [visitorEvents, setVisitorEvents] = useState<any[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);

  // 点击弹窗外部自动关闭日历
  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (calendarRef.current && !calendarRef.current.contains(e.target as Node)) {
        setCalendarOpen(false);
      }
    };
    if (calendarOpen) document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [calendarOpen]);

  useEffect(() => {
    const saved = localStorage.getItem('_eb_admin_token');
    if (saved) {
      setToken(saved);
      setIsAuthed(true);
    }
  }, []);

  useEffect(() => {
    setPage(1);
  }, [range, customStart, customEnd, countryFilter, userTypeFilter, orderedFilter, paymentFilter]);

  const handleLogout = () => {
    localStorage.removeItem('_eb_admin_token');
    setToken('');
    setTokenInput('');
    setIsAuthed(false);
    setSelectedVisitor(null);
    setSelectedProfileDetail(null);
  };

  // 切换到分析总览时默认回到「今日」
  const switchToOverview = () => {
    setActiveTab('overview');
    setRange('today');
    setCustomStart(todayStr);
    setCustomEnd(todayStr);
  };

  const openVisitorDetail = async (visitorRow: any) => {
    setSelectedVisitor(visitorRow);
    setSelectedProfileDetail(visitorRow);
    setVisitorEvents([]);
    setDetailLoading(true);
    try {
      const res = await fetch(`/api/analytics/visitor-detail?visitor_id=${encodeURIComponent(visitorRow.visitor_id)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = await res.json();
        if (data.profile) setSelectedProfileDetail(data.profile);
        setVisitorEvents(data.events || []);
      }
    } catch {} finally {
      setDetailLoading(false);
    }
  };

  const fetchOverviewData = async (activeToken = token, targetPage = page) => {
    if (!activeToken) return;
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        range,
        country: countryFilter,
        userType: userTypeFilter,
        ordered: orderedFilter,
        payment: paymentFilter,
        page: String(targetPage),
      });
      if (range === 'custom') {
        qs.set('startDate', customStart);
        qs.set('endDate', customEnd);
      }

      const res = await fetch(`/api/analytics/dashboard?${qs.toString()}`, {
        headers: { Authorization: `Bearer ${activeToken}` },
      });
      if (res.status === 401) {
        handleLogout();
        setError('访问密钥无效，请重新输入');
        setLoading(false);
        return;
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || '加载失败');

      setTrends(data.trends || []);
      setPrevTrends(data.prevTrends || []);
      setPayments(data.payments || []);
      setCountries(data.countries || []);
      setIdentities(data.identities || []);
      setAvailableCountries(data.availableCountries || []);
      setVisitors(data.visitors || []);
      if (data.visitorPagination) {
        setPagination(data.visitorPagination);
      }
      setIsAuthed(true);
      localStorage.setItem('_eb_admin_token', activeToken);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const fetchLiveData = async (activeToken = token) => {
    if (!activeToken) return;
    try {
      const res = await fetch('/api/analytics/live', {
        headers: { Authorization: `Bearer ${activeToken}` },
      });
      if (!res.ok) return;
      const data = await res.json();
      setLiveVisitors(data.activeVisitors || []);
      if (data.todaySummary) setTodaySummary(data.todaySummary);
    } catch {}
  };

  useEffect(() => {
    if (isAuthed && token) {
      fetchOverviewData(token, page);
      fetchLiveData(token);
    }
  }, [isAuthed, range, customStart, customEnd, countryFilter, userTypeFilter, orderedFilter, paymentFilter, page]);

  useEffect(() => {
    if (!isAuthed || !token) return;
    const interval = setInterval(() => {
      fetchLiveData(token);
    }, activeTab === 'live' ? 5000 : 15000);
    return () => clearInterval(interval);
  }, [isAuthed, token, activeTab]);

  // 日历网格生成
  const calendarDays = useMemo(() => {
    const firstDayWeekday = new Date(viewYear, viewMonth, 1).getDay(); // 0=周日
    const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
    const cells: (number | null)[] = [];
    for (let i = 0; i < firstDayWeekday; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) cells.push(d);
    return cells;
  }, [viewYear, viewMonth]);

  const handleCalendarDayClick = (day: number) => {
    const clicked = toYMD(viewYear, viewMonth, day);
    if (!draftStart || (draftStart && draftEnd && draftStart !== draftEnd)) {
      setDraftStart(clicked);
      setDraftEnd(clicked);
    } else if (clicked < draftStart) {
      setDraftStart(clicked);
      setDraftEnd(draftStart);
    } else {
      setDraftEnd(clicked);
    }
  };

  const applyCustomCalendar = () => {
    if (!draftStart) return;
    const finalEnd = draftEnd || draftStart;
    setCustomStart(draftStart <= finalEnd ? draftStart : finalEnd);
    setCustomEnd(draftStart <= finalEnd ? finalEnd : draftStart);
    setRange('custom');
    setCalendarOpen(false);
  };

  const shiftMonth = (delta: number) => {
    const d = new Date(viewYear, viewMonth + delta, 1);
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  };

  const yearOptions = useMemo(() => {
    const curY = new Date().getFullYear();
    const arr: number[] = [];
    for (let y = curY - 3; y <= curY + 1; y++) arr.push(y);
    return arr;
  }, []);

  const kpi = useMemo(() => {
    const sumMetrics = (arr: DailyMetric[]) =>
      arr.reduce(
        (acc, cur) => ({
          gmv: acc.gmv + (cur.gmv || 0),
          orders: acc.orders + (cur.order_count || 0),
          uv: acc.uv + (cur.uv_count || 0),
          carts: acc.carts + (cur.cart_count || 0),
          checkouts: acc.checkouts + (cur.checkout_count || 0),
          refunds: acc.refunds + (cur.refund_count || 0),
          refundAmount: acc.refundAmount + (cur.refund_amount || 0),
          disputes: acc.disputes + (cur.dispute_count || 0),
        }),
        { gmv: 0, orders: 0, uv: 0, carts: 0, checkouts: 0, refunds: 0, refundAmount: 0, disputes: 0 }
      );

    const cur = sumMetrics(trends);
    const prev = sumMetrics(prevTrends);

    const aov = cur.orders > 0 ? cur.gmv / cur.orders : 0;
    const prevAov = prev.orders > 0 ? prev.gmv / prev.orders : 0;
    const cr = cur.uv > 0 ? (cur.orders / cur.uv) * 100 : 0;
    const prevCr = prev.uv > 0 ? (prev.orders / prev.uv) * 100 : 0;
    const refundRate = cur.gmv > 0 ? (cur.refundAmount / cur.gmv) * 100 : 0;
    const disputeRate = cur.orders > 0 ? (cur.disputes / cur.orders) * 100 : 0;

    return {
      ...cur,
      aov,
      cr,
      refundRate,
      disputeRate,
      cartRate: cur.uv > 0 ? ((cur.carts / cur.uv) * 100).toFixed(2) : '0.00',
      checkoutRate: cur.uv > 0 ? ((cur.checkouts / cur.uv) * 100).toFixed(2) : '0.00',
      checkoutToPaidRate: cur.checkouts > 0 ? ((cur.orders / cur.checkouts) * 100).toFixed(2) : '0.00',
      gmvDelta: calcDelta(cur.gmv, prev.gmv),
      uvDelta: calcDelta(cur.uv, prev.uv),
      aovDelta: calcDelta(aov, prevAov),
      crDelta: calcDelta(cr, prevCr),
    };
  }, [trends, prevTrends]);

  const mergedChartData = useMemo(() => {
    return trends.map((item, idx) => {
      const p = prevTrends[idx];
      const gmv = Number(item.gmv || 0);
      const prevGmv = Number(p?.gmv || 0);
      const orders = Number(item.order_count || 0);
      const prevOrders = Number(p?.order_count || 0);
      return {
        date: item.date_str,
        gmv,
        prevGmv,
        uv: Number(item.uv_count || 0),
        prevUv: Number(p?.uv_count || 0),
        aov: orders > 0 ? Number((gmv / orders).toFixed(2)) : 0,
        prevAov: prevOrders > 0 ? Number((prevGmv / prevOrders).toFixed(2)) : 0,
        refundRate: gmv > 0 ? Number(((Number(item.refund_amount || 0) / gmv) * 100).toFixed(2)) : 0,
        orders,
      };
    });
  }, [trends, prevTrends]);

  const currentCartItems = useMemo(() => {
    try {
      const rawSnap = selectedProfileDetail?.cart_snapshot;
      if (rawSnap && rawSnap !== '[]') {
        const snap = JSON.parse(rawSnap);
        if (Array.isArray(snap)) {
          return snap.map((it: any) => ({
            title: it.title || '商品',
            image: it.image || '',
            qty: it.qty || 1,
            price: it.price || 0,
            subText: `数量: ×${it.qty || 1}${it.price ? ` · $${Number(it.price).toFixed(2)}` : ''}${it.variant ? ` (${it.variant})` : ''}`,
          }));
        }
      }
    } catch {}

    const items: { title: string; image: string; qty: number; price: number; subText: string }[] = [];
    const seen = new Set<string>();
    visitorEvents.forEach((ev) => {
      if (ev.event_type !== 'add_to_cart') return;
      let meta: any = {};
      try { meta = JSON.parse(ev.meta || '{}'); } catch {}
      const title = meta.product_title || meta.page_title || ev.page_url || '未命名商品';
      const image = meta.product_image || '';
      const key = `${title}_${image}`;
      if (!seen.has(key)) {
        seen.add(key);
        items.push({ title, image, qty: 1, price: 0, subText: `加购时间：${ev.created_at}` });
      }
    });
    return items;
  }, [selectedProfileDetail, visitorEvents]);

  const visitorOrders = useMemo(() => {
    return visitorEvents
      .filter((ev) => ev.event_type === 'order_paid' || ev.event_type === 'order_refunded')
      .map((ev) => {
        let meta: any = {};
        try { meta = JSON.parse(ev.meta || '{}'); } catch {}
        return {
          id: ev.id,
          type: ev.event_type as 'order_paid' | 'order_refunded',
          orderId: ev.order_id || '-',
          amount: Number(ev.amount || 0),
          paymentMethod: ev.payment_method || '-',
          time: ev.created_at,
          items: Array.isArray(meta.items) ? meta.items : [],
          checkoutEmail: meta.checkout_email || '',
        };
      });
  }, [visitorEvents]);

  if (!isAuthed) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: '#f1f2f4', padding: 16 }}>
        <div style={{ width: '100%', maxWidth: 400, backgroundColor: '#fff', borderRadius: 12, padding: 24, boxShadow: '0 1px 3px rgba(0,0,0,0.08)', border: '1px solid #dfe3e8' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 18, marginBottom: 8 }}>
            <Lock className="h-5 w-5 text-[#008060]" />
            <span>Ebbelle Analytics 数据中心</span>
          </div>
          <p style={{ fontSize: 12, color: '#6d7175', marginBottom: 16 }}>请输入 ANALYTICS_ADMIN_TOKEN 密钥解锁经营分析与 3D 实时视图</p>
          <Input
            type="password"
            placeholder="输入访问密钥..."
            value={tokenInput}
            onChange={(e) => setTokenInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                setToken(tokenInput);
                fetchOverviewData(tokenInput, 1);
              }
            }}
          />
          {error && <p style={{ fontSize: 12, color: '#d72c0d', marginTop: 8 }}>{error}</p>}
          <Button
            style={{ width: '100%', marginTop: 16, backgroundColor: '#202223', color: '#fff' }}
            onClick={() => {
              setToken(tokenInput);
              fetchOverviewData(tokenInput, 1);
            }}
            disabled={loading || !tokenInput}
          >
            {loading ? '验证中...' : '进入分析后台'}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100vh', width: '100%', margin: 0, display: 'flex', flexDirection: 'column', backgroundColor: '#f1f2f4', color: '#202223', fontFamily: '-apple-system, BlinkMacSystemFont, "San Francisco", "Segoe UI", Roboto, sans-serif' }}>
      {/* 顶部 Shopify 黑栏 */}
      <header style={{ height: 56, backgroundColor: '#1a1a1a', color: '#ffffff', padding: '0 24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexShrink: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div style={{ width: 28, height: 28, borderRadius: 8, backgroundColor: '#008060', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, fontSize: 14 }}>E</div>
          <span style={{ fontWeight: 600, fontSize: 14 }}>Ebbelle Jewelry</span>
          <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 4, backgroundColor: 'rgba(255,255,255,0.1)', color: '#d4d4d4' }}>ebbellejewelry.com</span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12 }}>
          <button
            onClick={() => setActiveTab('live')}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '5px 12px', borderRadius: 9999, backgroundColor: 'rgba(255,255,255,0.12)', color: '#e5e5e5', border: 'none', cursor: 'pointer' }}
          >
            <span style={{ width: 8, height: 8, borderRadius: '50%', backgroundColor: '#34d399' }} />
            <span>在线访客 <strong>{liveVisitors.length}</strong> 人</span>
          </button>

          <button
            onClick={() => { fetchOverviewData(token, page); fetchLiveData(token); }}
            style={{ width: 32, height: 32, borderRadius: 8, backgroundColor: 'rgba(255,255,255,0.08)', color: '#fff', border: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
            title="刷新数据"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>

          <button
            onClick={handleLogout}
            style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '6px 12px', borderRadius: 8, backgroundColor: 'rgba(239, 68, 68, 0.16)', color: '#fca5a5', border: '1px solid rgba(239, 68, 68, 0.3)', fontSize: 12, fontWeight: 500, cursor: 'pointer' }}
            title="退出当前管理会话"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>退出</span>
          </button>
        </div>
      </header>

      {/* 左右两栏 */}
      <div style={{ flex: 1, display: 'flex', flexDirection: 'row', minHeight: 0 }}>
        {/* 左侧导航栏 */}
        <aside style={{ width: 232, backgroundColor: '#ebebeb', borderRight: '1px solid #dfe3e8', padding: 12, flexShrink: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ padding: '6px 10px', fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.05em', color: '#6d7175' }}>数据中心 (ANALYTICS)</div>

            <button
              onClick={switchToOverview}
              style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 12px', borderRadius: 8, fontSize: 13, border: 'none', cursor: 'pointer', backgroundColor: activeTab === 'overview' ? '#ffffff' : 'transparent', color: activeTab === 'overview' ? '#202223' : '#5c5f62', fontWeight: activeTab === 'overview' ? 600 : 400, boxShadow: activeTab === 'overview' ? '0 1px 2px rgba(0,0,0,0.06)' : 'none' }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <TrendingUp className="w-4 h-4" />
                <span>分析 (Analytics)</span>
              </span>
              <span style={{ fontSize: 11, color: '#6d7175' }}>总览</span>
            </button>

            <button
              onClick={() => setActiveTab('live')}
              style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '8px 12px', borderRadius: 8, fontSize: 13, border: 'none', cursor: 'pointer', backgroundColor: activeTab === 'live' ? '#ffffff' : 'transparent', color: activeTab === 'live' ? '#202223' : '#5c5f62', fontWeight: activeTab === 'live' ? 600 : 400, boxShadow: activeTab === 'live' ? '0 1px 2px rgba(0,0,0,0.06)' : 'none' }}
            >
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Globe className="w-4 h-4 text-[#008060]" />
                <span>实时视图 (Live View)</span>
              </span>
              <span style={{ padding: '1px 6px', borderRadius: 9999, fontSize: 10, fontWeight: 600, backgroundColor: '#e3f1df', color: '#008060' }}>3D</span>
            </button>
          </div>

          <div style={{ padding: 12, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.75)', border: '1px solid #dfe3e8', fontSize: 11, color: '#5c5f62' }}>
            <div style={{ fontWeight: 600, color: '#202223', display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
              <span>WP 源站负载隔离</span>
              <span style={{ color: '#008060' }}>正常</span>
            </div>
            <div style={{ color: '#6d7175', lineHeight: 1.5 }}>
              WP 请求数：<strong>0 次</strong><br />
              边缘引擎：Cloudflare D1
            </div>
          </div>
        </aside>

        {/* 右侧主区 */}
        <main style={{ flex: 1, minWidth: 0 }}>
          {activeTab === 'overview' ? (
            <div style={{ padding: '24px 28px', maxWidth: 1380, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 20 }}>
              {/* 顶部控制栏 */}
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <h1 style={{ fontSize: 20, fontWeight: 600, margin: 0 }}>分析 (Analytics)</h1>
                  <button
                    onClick={() => setActiveTab('live')}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '4px 12px', borderRadius: 9999, fontSize: 12, fontWeight: 500, backgroundColor: '#ffffff', border: '1px solid #dfe3e8', cursor: 'pointer' }}
                  >
                    <span style={{ width: 8, height: 8, borderRadius: '50%', backgroundColor: '#008060' }} />
                    <span>切换 3D 实时地球 →</span>
                  </button>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                  {/* 快捷时间切换 */}
                  <div style={{ display: 'inline-flex', backgroundColor: '#ffffff', borderRadius: 8, padding: 2, border: '1px solid #c9cccf', fontSize: 12, fontWeight: 500 }}>
                    {[
                      { id: 'today', label: '今日' },
                      { id: '7d', label: '近 7 天' },
                      { id: '30d', label: '近 30 天' },
                      { id: 'month', label: '近 90 天' },
                    ].map((t) => (
                      <button
                        key={t.id}
                        onClick={() => {
                          setRange(t.id);
                          setCalendarOpen(false);
                        }}
                        style={{ padding: '6px 12px', borderRadius: 6, border: 'none', cursor: 'pointer', backgroundColor: range === t.id ? '#202223' : 'transparent', color: range === t.id ? '#ffffff' : '#5c5f62', fontWeight: 500 }}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>

                  {/* 自定义日历选择器（支持切换年 / 月 / 单日或区间） */}
                  <div ref={calendarRef} style={{ position: 'relative' }}>
                    <button
                      onClick={() => {
                        setDraftStart(range === 'custom' ? customStart : todayStr);
                        setDraftEnd(range === 'custom' ? customEnd : todayStr);
                        const base = new Date(`${range === 'custom' ? customStart : todayStr}T00:00:00`);
                        setViewYear(base.getFullYear());
                        setViewMonth(base.getMonth());
                        setCalendarOpen(!calendarOpen);
                      }}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        backgroundColor: range === 'custom' ? '#202223' : '#ffffff',
                        color: range === 'custom' ? '#ffffff' : '#202223',
                        border: '1px solid #c9cccf',
                        borderRadius: 8,
                        padding: '6px 12px',
                        fontSize: 12,
                        fontWeight: 500,
                        cursor: 'pointer',
                      }}
                    >
                      <CalendarIcon className="w-3.5 h-3.5" />
                      <span>
                        {range === 'custom'
                          ? customStart === customEnd
                            ? customStart
                            : `${customStart} 至 ${customEnd}`
                          : '自选日历'}
                      </span>
                    </button>

                    {calendarOpen && (
                      <div
                        style={{
                          position: 'absolute',
                          top: 'calc(100% + 8px)',
                          right: 0,
                          width: 292,
                          backgroundColor: '#ffffff',
                          borderRadius: 12,
                          border: '1px solid #dfe3e8',
                          boxShadow: '0 10px 28px rgba(0,0,0,0.12)',
                          padding: 14,
                          zIndex: 60,
                        }}
                      >
                        {/* 年月切换栏 */}
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12, gap: 6 }}>
                          <button
                            onClick={() => shiftMonth(-1)}
                            style={{ width: 28, height: 28, borderRadius: 6, border: '1px solid #e1e3e5', backgroundColor: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
                            title="上个月"
                          >
                            <ChevronLeft className="w-4 h-4" />
                          </button>

                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <select
                              value={viewYear}
                              onChange={(e) => setViewYear(Number(e.target.value))}
                              style={{ padding: '3px 6px', borderRadius: 6, border: '1px solid #e1e3e5', fontSize: 12, fontWeight: 600, backgroundColor: '#fff', cursor: 'pointer' }}
                            >
                              {yearOptions.map((y) => (
                                <option key={y} value={y}>{y}年</option>
                              ))}
                            </select>

                            <select
                              value={viewMonth}
                              onChange={(e) => setViewMonth(Number(e.target.value))}
                              style={{ padding: '3px 6px', borderRadius: 6, border: '1px solid #e1e3e5', fontSize: 12, fontWeight: 600, backgroundColor: '#fff', cursor: 'pointer' }}
                            >
                              {Array.from({ length: 12 }).map((_, m) => (
                                <option key={m} value={m}>{m + 1}月</option>
                              ))}
                            </select>
                          </div>

                          <button
                            onClick={() => shiftMonth(1)}
                            style={{ width: 28, height: 28, borderRadius: 6, border: '1px solid #e1e3e5', backgroundColor: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
                            title="下个月"
                          >
                            <ChevronRight className="w-4 h-4" />
                          </button>
                        </div>

                        {/* 星期表头 */}
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', textAlign: 'center', fontSize: 11, color: '#6d7175', marginBottom: 6 }}>
                          {['日', '一', '二', '三', '四', '五', '六'].map((w) => (
                            <div key={w}>{w}</div>
                          ))}
                        </div>

                        {/* 日期网格 */}
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: 2 }}>
                          {calendarDays.map((day, idx) => {
                            if (day === null) return <div key={`empty-${idx}`} />;
                            const ymd = toYMD(viewYear, viewMonth, day);
                            const isSelectedEdge = ymd === draftStart || ymd === draftEnd;
                            const isInRange = draftStart && draftEnd && ymd > draftStart && ymd < draftEnd;
                            const isTodayCell = ymd === todayStr;

                            return (
                              <button
                                key={ymd}
                                onClick={() => handleCalendarDayClick(day)}
                                style={{
                                  height: 32,
                                  borderRadius: isSelectedEdge ? 6 : isInRange ? 2 : 6,
                                  border: isTodayCell && !isSelectedEdge ? '1px solid #008060' : 'none',
                                  backgroundColor: isSelectedEdge ? '#202223' : isInRange ? '#e3f1df' : 'transparent',
                                  color: isSelectedEdge ? '#ffffff' : isInRange ? '#008060' : '#202223',
                                  fontSize: 12,
                                  fontWeight: isSelectedEdge || isTodayCell ? 600 : 400,
                                  cursor: 'pointer',
                                }}
                              >
                                {day}
                              </button>
                            );
                          })}
                        </div>

                        {/* 当前选中区间与操作按钮 */}
                        <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid #f1f2f4', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 11 }}>
                          <span style={{ color: '#6d7175' }}>
                            {draftStart === draftEnd ? `单日：${draftStart}` : `${draftStart} ~ ${draftEnd}`}
                          </span>
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button
                              onClick={() => setCalendarOpen(false)}
                              style={{ padding: '4px 10px', borderRadius: 6, border: '1px solid #c9cccf', backgroundColor: '#fff', fontSize: 11, cursor: 'pointer' }}
                            >
                              取消
                            </button>
                            <button
                              onClick={applyCustomCalendar}
                              style={{ padding: '4px 10px', borderRadius: 6, border: 'none', backgroundColor: '#008060', color: '#fff', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
                            >
                              应用
                            </button>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  <button
                    onClick={() => setShowCompare(!showCompare)}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6, backgroundColor: '#ffffff', border: '1px solid #c9cccf', borderRadius: 8, padding: '6px 12px', fontSize: 12, fontWeight: 500, cursor: 'pointer' }}
                  >
                    <span style={{ width: 14, height: 14, borderRadius: 3, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, backgroundColor: showCompare ? '#202223' : '#ffffff', color: showCompare ? '#ffffff' : 'transparent', border: showCompare ? 'none' : '1px solid #c9cccf' }}>✓</span>
                    <span>对比：上一周期</span>
                  </button>
                </div>
              </div>

              {/* 6 宫格 KPI 卡片 */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 16 }}>
                <div style={{ backgroundColor: '#fff', borderRadius: 12, padding: 20, boxShadow: '0 1px 2px rgba(0,0,0,0.05), 0 0 0 1px rgba(63,63,68,0.06)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, fontWeight: 600 }}>
                    <span style={{ borderBottom: '1px dashed #8c9196' }}>总销售额 (Total sales)</span>
                    <span style={{ fontSize: 12, fontWeight: 400, color: '#6d7175' }}>双通道实收</span>
                  </div>
                  <div style={{ marginTop: 8, display: 'flex', alignItems: 'baseline', gap: 10 }}>
                    <span style={{ fontSize: 24, fontWeight: 700 }}>${kpi.gmv.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    <span style={{ fontSize: 12, fontWeight: 600, padding: '2px 6px', borderRadius: 4, backgroundColor: kpi.gmvDelta.isPositive ? '#e3f1df' : '#fbeae5', color: kpi.gmvDelta.isPositive ? '#008060' : '#d72c0d' }}>{kpi.gmvDelta.text}</span>
                  </div>
                  <Sparkline data={mergedChartData} dataKey="gmv" prevKey="prevGmv" showCompare={showCompare} />
                </div>

                <div style={{ backgroundColor: '#fff', borderRadius: 12, padding: 20, boxShadow: '0 1px 2px rgba(0,0,0,0.05), 0 0 0 1px rgba(63,63,68,0.06)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, fontWeight: 600 }}>
                    <span style={{ borderBottom: '1px dashed #8c9196' }}>在线商店会话数 (Sessions)</span>
                    <span style={{ fontSize: 12, fontWeight: 400, color: '#6d7175' }}>独立 UV</span>
                  </div>
                  <div style={{ marginTop: 8, display: 'flex', alignItems: 'baseline', gap: 10 }}>
                    <span style={{ fontSize: 24, fontWeight: 700 }}>{kpi.uv.toLocaleString()}</span>
                    <span style={{ fontSize: 12, fontWeight: 600, padding: '2px 6px', borderRadius: 4, backgroundColor: kpi.uvDelta.isPositive ? '#e3f1df' : '#fbeae5', color: kpi.uvDelta.isPositive ? '#008060' : '#d72c0d' }}>{kpi.uvDelta.text}</span>
                  </div>
                  <Sparkline data={mergedChartData} dataKey="uv" prevKey="prevUv" showCompare={showCompare} />
                </div>

                <div style={{ backgroundColor: '#fff', borderRadius: 12, padding: 20, boxShadow: '0 1px 2px rgba(0,0,0,0.05), 0 0 0 1px rgba(63,63,68,0.06)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, fontWeight: 600 }}>
                    <span style={{ borderBottom: '1px dashed #8c9196' }}>平均订单金额 (AOV)</span>
                    <span style={{ fontSize: 12, fontWeight: 400, color: '#6d7175' }}>共 {kpi.orders} 笔订单</span>
                  </div>
                  <div style={{ marginTop: 8, display: 'flex', alignItems: 'baseline', gap: 10 }}>
                    <span style={{ fontSize: 24, fontWeight: 700 }}>${kpi.aov.toFixed(2)}</span>
                    <span style={{ fontSize: 12, fontWeight: 600, padding: '2px 6px', borderRadius: 4, backgroundColor: kpi.aovDelta.isPositive ? '#e3f1df' : '#fbeae5', color: kpi.aovDelta.isPositive ? '#008060' : '#d72c0d' }}>{kpi.aovDelta.text}</span>
                  </div>
                  <Sparkline data={mergedChartData} dataKey="aov" prevKey="prevAov" showCompare={showCompare} />
                </div>

                <div style={{ backgroundColor: '#fff', borderRadius: 12, padding: 20, boxShadow: '0 1px 2px rgba(0,0,0,0.05), 0 0 0 1px rgba(63,63,68,0.06)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, fontWeight: 600 }}>
                    <span style={{ borderBottom: '1px dashed #8c9196' }}>在线商店转化率</span>
                    <span style={{ fontSize: 12, fontWeight: 400, color: '#6d7175' }}>行业均值 ~2.4%</span>
                  </div>
                  <div style={{ marginTop: 8, display: 'flex', alignItems: 'baseline', gap: 10 }}>
                    <span style={{ fontSize: 24, fontWeight: 700 }}>{kpi.cr.toFixed(2)}%</span>
                    <span style={{ fontSize: 12, fontWeight: 600, padding: '2px 6px', borderRadius: 4, backgroundColor: kpi.crDelta.isPositive ? '#e3f1df' : '#fbeae5', color: kpi.crDelta.isPositive ? '#008060' : '#d72c0d' }}>{kpi.crDelta.text}</span>
                  </div>
                  <div style={{ marginTop: 12, fontSize: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid #f1f2f4', paddingBottom: 4 }}>
                      <span style={{ color: '#5c5f62' }}>已加入购物车</span>
                      <span style={{ fontWeight: 500 }}>{kpi.carts} 次 ({kpi.cartRate}%)</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid #f1f2f4', paddingBottom: 4 }}>
                      <span style={{ color: '#5c5f62' }}>到达结账页面</span>
                      <span style={{ fontWeight: 500 }}>{kpi.checkouts} 次 ({kpi.checkoutRate}%)</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: '#5c5f62' }}>完成支付下单</span>
                      <span style={{ fontWeight: 600, color: '#008060' }}>{kpi.orders} 单 ({kpi.cr.toFixed(2)}%)</span>
                    </div>
                  </div>
                </div>

                <div style={{ backgroundColor: '#fff', borderRadius: 12, padding: 20, boxShadow: '0 1px 2px rgba(0,0,0,0.05), 0 0 0 1px rgba(63,63,68,0.06)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, fontWeight: 600 }}>
                    <span style={{ borderBottom: '1px dashed #8c9196' }}>退款率 (Refund rate)</span>
                    <span style={{ fontSize: 12, fontWeight: 400, color: '#6d7175' }}>退款 {kpi.refunds} 笔 (${kpi.refundAmount.toFixed(2)})</span>
                  </div>
                  <div style={{ marginTop: 8, display: 'flex', alignItems: 'baseline', gap: 10 }}>
                    <span style={{ fontSize: 24, fontWeight: 700 }}>{kpi.refundRate.toFixed(2)}%</span>
                    <span style={{ fontSize: 12, fontWeight: 600, padding: '2px 6px', borderRadius: 4, backgroundColor: '#e4e5e7', color: '#44474a' }}>金额占比</span>
                  </div>
                  <Sparkline data={mergedChartData} dataKey="refundRate" showCompare={false} color="#d72c0d" />
                </div>

                <div style={{ backgroundColor: '#fff', borderRadius: 12, padding: 20, boxShadow: kpi.disputeRate > 0.75 ? '0 0 0 1.5px #d72c0d' : '0 1px 2px rgba(0,0,0,0.05), 0 0 0 1px rgba(63,63,68,0.06)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, fontWeight: 600 }}>
                    <span style={{ borderBottom: '1px dashed #8c9196' }}>拒付率 (Chargeback)</span>
                    <span style={{ fontSize: 12, fontWeight: 500, color: kpi.disputeRate > 0.75 ? '#d72c0d' : '#008060' }}>{kpi.disputeRate > 0.75 ? '超出红线!' : '风控健康 (< 0.75%)'}</span>
                  </div>
                  <div style={{ marginTop: 8, display: 'flex', alignItems: 'baseline', gap: 10 }}>
                    <span style={{ fontSize: 24, fontWeight: 700, color: kpi.disputeRate > 0.75 ? '#d72c0d' : '#202223' }}>{kpi.disputeRate.toFixed(2)}%</span>
                    <span style={{ fontSize: 12, fontWeight: 600, padding: '2px 6px', borderRadius: 4, backgroundColor: '#e4e5e7', color: '#44474a' }}>{kpi.disputes} 笔争议</span>
                  </div>
                  <div style={{ marginTop: 14, backgroundColor: '#f6f6f7', borderRadius: 8, padding: 12, fontSize: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: '#5c5f62' }}>Airwallex 信用卡争议</span>
                      <span style={{ fontWeight: 600 }}>{kpi.disputes} 笔</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ color: '#5c5f62' }}>PayPal 争议 / 退单</span>
                      <span style={{ fontWeight: 600, color: '#008060' }}>0 笔 (0.00%)</span>
                    </div>
                  </div>
                </div>
              </div>

              {/* 第二排：主趋势图 + 转化漏斗 */}
              <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 16 }}>
                <div style={{ backgroundColor: '#fff', borderRadius: 12, padding: 20, boxShadow: '0 1px 2px rgba(0,0,0,0.05), 0 0 0 1px rgba(63,63,68,0.06)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                    <div>
                      <h2 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>随时间变化的销售额与订单量</h2>
                      <p style={{ fontSize: 12, color: '#6d7175', marginTop: 4 }}>实线为当前所选周期 GMV，虚线为上一对比周期</p>
                    </div>
                    <div style={{ display: 'flex', gap: 16, fontSize: 12, color: '#5c5f62' }}>
                      <span>━ 本期 GMV ($)</span>
                      <span>┄ 上一周期 ($)</span>
                    </div>
                  </div>
                  <div style={{ height: 280 }}>
                    <ResponsiveContainer width="100%" height="100%">
                      <ComposedChart data={mergedChartData}>
                        <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f2f4" />
                        <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#6d7175' }} />
                        <YAxis tick={{ fontSize: 11, fill: '#6d7175' }} tickFormatter={(v) => `$${v}`} />
                        <Tooltip />
                        <Area type="monotone" dataKey="gmv" name="本期 GMV ($)" stroke="#007ace" strokeWidth={2.5} fill="rgba(0,122,206,0.08)" />
                        {showCompare && <Line type="monotone" dataKey="prevGmv" name="上一周期 ($)" stroke="#999fa4" strokeWidth={1.8} strokeDasharray="5 5" dot={false} />}
                      </ComposedChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div style={{ backgroundColor: '#fff', borderRadius: 12, padding: 20, boxShadow: '0 1px 2px rgba(0,0,0,0.05), 0 0 0 1px rgba(63,63,68,0.06)', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                  <div>
                    <h2 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>在线商店转化漏斗</h2>
                    <p style={{ fontSize: 12, color: '#6d7175', marginTop: 4 }}>全站独立访客从浏览到支付的流失诊断</p>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 14, margin: '16px 0' }}>
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
                        <span style={{ fontWeight: 500 }}>1. 访问会话 (Sessions)</span>
                        <span style={{ fontWeight: 600 }}>{kpi.uv} (100%)</span>
                      </div>
                      <div style={{ width: '100%', height: 22, backgroundColor: '#f1f2f4', borderRadius: 6, overflow: 'hidden' }}>
                        <div style={{ height: '100%', width: kpi.uv > 0 ? '100%' : '4%', backgroundColor: '#007ace', borderRadius: 6 }} />
                      </div>
                    </div>
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
                        <span style={{ fontWeight: 500 }}>2. 加入购物车 (Add to cart)</span>
                        <span style={{ fontWeight: 600 }}>{kpi.carts} ({kpi.cartRate}%)</span>
                      </div>
                      <div style={{ width: '100%', height: 22, backgroundColor: '#f1f2f4', borderRadius: 6, overflow: 'hidden' }}>
                        <div style={{ height: '100%', width: kpi.carts > 0 ? `${Math.max(8, Math.min(100, Number(kpi.cartRate) * 4))}%` : '4%', backgroundColor: '#2c97de', borderRadius: 6 }} />
                      </div>
                    </div>
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
                        <span style={{ fontWeight: 500 }}>3. 进入结账 (Begin checkout)</span>
                        <span style={{ fontWeight: 600 }}>{kpi.checkouts} ({kpi.checkoutRate}%)</span>
                      </div>
                      <div style={{ width: '100%', height: 22, backgroundColor: '#f1f2f4', borderRadius: 6, overflow: 'hidden' }}>
                        <div style={{ height: '100%', width: kpi.checkouts > 0 ? `${Math.max(6, Math.min(100, Number(kpi.checkoutRate) * 4))}%` : '4%', backgroundColor: '#5bb2eb', borderRadius: 6 }} />
                      </div>
                    </div>
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
                        <span style={{ fontWeight: 500 }}>4. 完成支付 (Order paid)</span>
                        <span style={{ fontWeight: 600, color: '#008060' }}>{kpi.orders} ({kpi.cr.toFixed(2)}%)</span>
                      </div>
                      <div style={{ width: '100%', height: 22, backgroundColor: '#f1f2f4', borderRadius: 6, overflow: 'hidden' }}>
                        <div style={{ height: '100%', width: kpi.orders > 0 ? `${Math.max(5, Math.min(100, kpi.cr * 4))}%` : '4%', backgroundColor: '#008060', borderRadius: 6 }} />
                      </div>
                    </div>
                  </div>
                  <div style={{ fontSize: 12, color: '#6d7175', borderTop: '1px solid #f1f2f4', paddingTop: 12, display: 'flex', justifyContent: 'space-between' }}>
                    <span>结账完成率 (Checkout → Paid)</span>
                    <strong style={{ color: '#202223' }}>{kpi.checkoutToPaidRate}%</strong>
                  </div>
                </div>
              </div>

              {/* 第三排：访客行为轨迹与订单明细表（跟随顶部时间范围同步过滤） */}
              <div style={{ backgroundColor: '#fff', borderRadius: 12, boxShadow: '0 1px 2px rgba(0,0,0,0.05), 0 0 0 1px rgba(63,63,68,0.06)', overflow: 'hidden' }}>
                <div style={{ padding: 20, borderBottom: '1px solid #e1e3e5', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <div>
                    <h2 style={{ fontSize: 15, fontWeight: 600, margin: 0 }}>实时访客行为轨迹与订单归因明细</h2>
                    <p style={{ fontSize: 12, color: '#6d7175', marginTop: 2 }}>已随上方时间范围同步过滤，点击「详情」查看实时购物车、成交/退款订单与访问路径</p>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <Select value={countryFilter} onValueChange={setCountryFilter}>
                      <SelectTrigger className="w-[145px] h-8 text-xs"><SelectValue placeholder="全部国家" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ALL">全部国家/地区</SelectItem>
                        {availableCountries.map((item) => (
                          <SelectItem key={item.country} value={item.country}>
                            {formatCountryLabel(item.country, item.cnt)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>

                    <Select value={userTypeFilter} onValueChange={setUserTypeFilter}>
                      <SelectTrigger className="w-[125px] h-8 text-xs"><SelectValue placeholder="用户身份" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ALL">全部身份</SelectItem>
                        <SelectItem value="registered">已注册邮箱</SelectItem>
                        <SelectItem value="guest">Guest 访客</SelectItem>
                      </SelectContent>
                    </Select>

                    <Select value={orderedFilter} onValueChange={setOrderedFilter}>
                      <SelectTrigger className="w-[120px] h-8 text-xs"><SelectValue placeholder="下单状态" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ALL">全部状态</SelectItem>
                        <SelectItem value="yes">已成交下单</SelectItem>
                        <SelectItem value="no">未下单访客</SelectItem>
                      </SelectContent>
                    </Select>

                    <Select value={paymentFilter} onValueChange={setPaymentFilter}>
                      <SelectTrigger className="w-[135px] h-8 text-xs"><SelectValue placeholder="支付方式" /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="ALL">全部支付方式</SelectItem>
                        <SelectItem value="airwallex_card">Airwallex Card</SelectItem>
                        <SelectItem value="paypal">PayPal</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', textAlign: 'left', borderCollapse: 'collapse', fontSize: 12 }}>
                    <thead>
                      <tr style={{ backgroundColor: '#fafbfb', borderBottom: '1px solid #e1e3e5', color: '#6d7175' }}>
                        <th style={{ padding: '12px 16px' }}>访客身份 / 指纹</th>
                        <th style={{ padding: '12px 16px' }}>流量来源渠道</th>
                        <th style={{ padding: '12px 16px' }}>国家 / 城市 / IP</th>
                        <th style={{ padding: '12px 16px' }}>行为漏斗</th>
                        <th style={{ padding: '12px 16px' }}>成交金额</th>
                        <th style={{ padding: '12px 16px' }}>支付方式</th>
                        <th style={{ padding: '12px 16px' }}>活跃时间 (UTC)</th>
                        <th style={{ padding: '12px 16px', textAlign: 'right' }}>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visitors.length === 0 ? (
                        <tr><td colSpan={8} style={{ padding: '32px 0', textAlign: 'center', color: '#6d7175' }}>该时间范围内暂无符合条件的记录</td></tr>
                      ) : (
                        visitors.map((v) => (
                          <tr key={v.visitor_id} style={{ borderBottom: '1px solid #f1f2f4' }}>
                            <td style={{ padding: '12px 16px' }}>
                              {v.user_id ? <div style={{ fontWeight: 500 }}>{v.user_id}</div> : <Badge variant="secondary">Guest</Badge>}
                              <div style={{ fontSize: 10, color: '#8c9196', fontFamily: 'monospace', marginTop: 2 }}>{v.visitor_id.slice(0, 14)}...</div>
                            </td>
                            <td style={{ padding: '12px 16px' }}>{renderSourceBadge(v.traffic_source)}</td>
                            <td style={{ padding: '12px 16px' }}>
                              <div style={{ fontWeight: 500 }}>{formatCountryLabel(v.country)} {v.city ? `· ${v.city}` : ''}</div>
                              <div style={{ fontSize: 10, color: '#6d7175', fontFamily: 'monospace' }}>{v.last_ip || '-'} · {v.device}</div>
                            </td>
                            <td style={{ padding: '12px 16px' }}>浏览 {v.total_views} → 加购 {v.total_carts}</td>
                            <td style={{ padding: '12px 16px' }}>
                              {v.total_orders > 0 ? (
                                <span style={{ fontWeight: 600, color: '#008060' }}>{v.total_orders} 单 · ${Number(v.total_spent).toFixed(2)}</span>
                              ) : (
                                <span style={{ color: '#8c9196' }}>未下单</span>
                              )}
                            </td>
                            <td style={{ padding: '12px 16px', textTransform: 'capitalize' }}>{v.last_payment_method || '-'}</td>
                            <td style={{ padding: '12px 16px', color: '#6d7175', fontFamily: 'monospace' }}>{v.last_seen_at}</td>
                            <td style={{ padding: '12px 16px', textAlign: 'right' }}>
                              <button
                                onClick={() => openVisitorDetail(v)}
                                style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '5px 10px', borderRadius: 6, backgroundColor: '#ffffff', border: '1px solid #c9cccf', color: '#202223', fontSize: 12, fontWeight: 500, cursor: 'pointer' }}
                              >
                                <Eye className="w-3.5 h-3.5" />
                                <span>详情</span>
                              </button>
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>

                {/* 分页控制栏 */}
                <div style={{ padding: '12px 20px', borderTop: '1px solid #e1e3e5', backgroundColor: '#fafbfb', display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12, color: '#5c5f62' }}>
                  <div>
                    共 <strong>{pagination.total}</strong> 条访客记录 · 第 <strong>{pagination.page}</strong> / {pagination.totalPages} 页
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      disabled={pagination.page <= 1 || loading}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      style={{
                        padding: '5px 12px',
                        borderRadius: 6,
                        border: '1px solid #c9cccf',
                        backgroundColor: pagination.page <= 1 ? '#f1f2f4' : '#ffffff',
                        color: pagination.page <= 1 ? '#8c9196' : '#202223',
                        cursor: pagination.page <= 1 ? 'not-allowed' : 'pointer',
                        fontWeight: 500,
                      }}
                    >
                      ← 上一页
                    </button>
                    <button
                      disabled={pagination.page >= pagination.totalPages || loading}
                      onClick={() => setPage((p) => Math.min(pagination.totalPages, p + 1))}
                      style={{
                        padding: '5px 12px',
                        borderRadius: 6,
                        border: '1px solid #c9cccf',
                        backgroundColor: pagination.page >= pagination.totalPages ? '#f1f2f4' : '#ffffff',
                        color: pagination.page >= pagination.totalPages ? '#8c9196' : '#202223',
                        cursor: pagination.page >= pagination.totalPages ? 'not-allowed' : 'pointer',
                        fontWeight: 500,
                      }}
                    >
                      下一页 →
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div style={{ width: '100%', height: 'calc(100vh - 56px)', minHeight: 680 }}>
              <ShopifyLiveGlobe visitors={liveVisitors} todaySummary={todaySummary} focusCoords={focusCoords} />
            </div>
          )}
        </main>
      </div>

      {/* 右侧滑出抽屉 */}
      {selectedVisitor && (
        <div
          onClick={() => setSelectedVisitor(null)}
          style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.4)', zIndex: 50, display: 'flex', justifyContent: 'flex-end' }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ width: '100%', maxWidth: 480, height: '100%', backgroundColor: '#ffffff', boxShadow: '-4px 0 24px rgba(0,0,0,0.12)', display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
          >
            <div style={{ padding: '16px 20px', borderBottom: '1px solid #e1e3e5', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div>
                <h3 style={{ fontSize: 16, fontWeight: 600, margin: 0 }}>访客完整行为与订单明细</h3>
                <p style={{ fontSize: 11, color: '#6d7175', fontFamily: 'monospace', marginTop: 2 }}>{selectedVisitor.visitor_id}</p>
              </div>
              <button
                onClick={() => setSelectedVisitor(null)}
                style={{ width: 32, height: 32, borderRadius: 8, border: '1px solid #e1e3e5', backgroundColor: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: 20, display: 'flex', flexDirection: 'column', gap: 20 }}>
              <div style={{ backgroundColor: '#f6f6f7', borderRadius: 10, padding: 14, fontSize: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ color: '#6d7175', display: 'inline-flex', alignItems: 'center', gap: 4 }}><Compass className="w-3.5 h-3.5" /> 流量来源：</span>
                  {renderSourceBadge(selectedVisitor.traffic_source)}
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#6d7175' }}>访客身份：</span>
                  <span style={{ fontWeight: 600 }}>{selectedVisitor.user_id || 'Guest 匿名访客'}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#6d7175' }}>地区与 IP：</span>
                  <span>{formatCountryLabel(selectedVisitor.country)} · {selectedVisitor.city || '-'} ({selectedVisitor.last_ip})</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#6d7175' }}>累计成交：</span>
                  <span style={{ fontWeight: 600, color: '#008060' }}>{selectedVisitor.total_orders} 单 · ${Number(selectedVisitor.total_spent || 0).toFixed(2)}</span>
                </div>
              </div>

              <div>
                <h4 style={{ fontSize: 13, fontWeight: 600, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <ShoppingBag className="w-4 h-4 text-[#008060]" />
                  <span>当前购物车商品 ({currentCartItems.length})</span>
                </h4>
                {detailLoading ? (
                  <p style={{ fontSize: 12, color: '#6d7175' }}>加载中...</p>
                ) : currentCartItems.length === 0 ? (
                  <p style={{ fontSize: 12, color: '#8c9196', backgroundColor: '#fafbfb', padding: 12, borderRadius: 8 }}>购物车当前为空</p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {currentCartItems.map((item, idx) => (
                      <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 10, borderRadius: 8, border: '1px solid #e1e3e5' }}>
                        {item.image ? (
                          <img src={item.image} alt={item.title} style={{ width: 48, height: 48, borderRadius: 6, objectFit: 'cover', backgroundColor: '#f1f2f4', flexShrink: 0 }} />
                        ) : (
                          <div style={{ width: 48, height: 48, borderRadius: 6, backgroundColor: '#f1f2f4', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, color: '#8c9196', flexShrink: 0 }}>无图</div>
                        )}
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontSize: 12.5, fontWeight: 600, color: '#202223', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.title}</div>
                          <div style={{ fontSize: 11, color: '#6d7175', marginTop: 2 }}>{item.subText}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <h4 style={{ fontSize: 13, fontWeight: 600, marginBottom: 10 }}>成交订单与退款明细 ({visitorOrders.length})</h4>
                {visitorOrders.length === 0 ? (
                  <p style={{ fontSize: 12, color: '#8c9196', backgroundColor: '#fafbfb', padding: 12, borderRadius: 8 }}>暂无成交或退款订单</p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {visitorOrders.map((ord) => {
                      const isRefund = ord.type === 'order_refunded';
                      return (
                        <div key={ord.id} style={{ padding: 12, borderRadius: 8, border: `1px solid ${isRefund ? '#fecaca' : '#bbf7d0'}`, backgroundColor: isRefund ? '#fef2f2' : '#f0fdf4', fontSize: 12 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                            <span style={{ fontWeight: 700, color: isRefund ? '#dc2626' : '#008060' }}>
                              {isRefund ? `退款订单 #${ord.orderId}` : `付款订单 #${ord.orderId}`}
                            </span>
                            <span style={{ fontWeight: 700, color: isRefund ? '#dc2626' : '#008060' }}>
                              {isRefund ? `-$${ord.amount.toFixed(2)}` : `$${ord.amount.toFixed(2)}`}
                            </span>
                          </div>
                          <div style={{ fontSize: 11, color: '#5c5f62', display: 'flex', justifyContent: 'space-between', marginBottom: ord.items.length > 0 ? 8 : 0 }}>
                            <span>渠道：{ord.paymentMethod}{ord.checkoutEmail ? ` · 收件: ${ord.checkoutEmail}` : ''}</span>
                            <span style={{ fontFamily: 'monospace' }}>{ord.time}</span>
                          </div>
                          {ord.items.length > 0 && (
                            <div style={{ borderTop: '1px dashed rgba(0,0,0,0.1)', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                              {ord.items.map((prod: any, pIdx: number) => (
                                <div key={pIdx} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                  {prod.image && <img src={prod.image} alt={prod.title} style={{ width: 34, height: 34, borderRadius: 4, objectFit: 'cover' }} />}
                                  <div style={{ flex: 1, minWidth: 0 }}>
                                    <div style={{ fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{prod.title || prod.name}</div>
                                    <div style={{ fontSize: 10, color: '#6d7175' }}>数量 ×{prod.qty || prod.quantity || 1} · ${Number(prod.price || 0).toFixed(2)}</div>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div>
                <h4 style={{ fontSize: 13, fontWeight: 600, marginBottom: 10 }}>完整页面浏览与行为轨迹 ({visitorEvents.length})</h4>
                {detailLoading ? (
                  <p style={{ fontSize: 12, color: '#6d7175' }}>加载轨迹中...</p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {visitorEvents.map((ev) => {
                      let meta: any = {};
                      try { meta = JSON.parse(ev.meta || '{}'); } catch {}
                      const labelMap: Record<string, { text: string; bg: string; color: string }> = {
                        page_view: { text: '浏览页面', bg: '#f1f2f4', color: '#44474a' },
                        view_item: { text: '查看商品', bg: '#e0f2fe', color: '#0369a1' },
                        add_to_cart: { text: '加入购物车', bg: '#eef2ff', color: '#4338ca' },
                        begin_checkout: { text: '进入结账', bg: '#fef3c7', color: '#b45309' },
                        order_paid: { text: `完成付款 $${Number(ev.amount || 0).toFixed(2)}`, bg: '#e3f1df', color: '#008060' },
                        order_refunded: { text: `已退款 -$${Number(ev.amount || 0).toFixed(2)}`, bg: '#fbeae5', color: '#d72c0d' },
                        order_disputed: { text: `发起拒付 $${Number(ev.amount || 0).toFixed(2)}`, bg: '#fbeae5', color: '#d72c0d' },
                      };
                      const badge = labelMap[ev.event_type] || { text: ev.event_type, bg: '#f1f2f4', color: '#44474a' };
                      return (
                        <div key={ev.id} style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid #f1f2f4', fontSize: 12 }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <span style={{ padding: '2px 7px', borderRadius: 4, fontSize: 11, fontWeight: 600, backgroundColor: badge.bg, color: badge.color }}>{badge.text}</span>
                            <span style={{ fontSize: 10, color: '#8c9196', fontFamily: 'monospace' }}>{ev.created_at}</span>
                          </div>
                          <div style={{ fontWeight: 500, marginTop: 4, color: '#202223', wordBreak: 'break-all' }}>
                            {meta.product_title || meta.page_title || ev.page_url || '/'}
                          </div>
                          {ev.page_url && <div style={{ fontSize: 11, color: '#6d7175', marginTop: 1 }}>{ev.page_url}</div>}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}