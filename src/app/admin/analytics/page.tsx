'use client';
// src/app/admin/analytics/page.tsx — V098 — range-aware charts + category breakdown
import { useState } from 'react';
import useSWR from 'swr';
import { useAnalytics } from '@/hooks/useAnalytics';
import { useLocale } from 'next-intl';
import type { DashboardStats, OrderStatus } from '@/types';

// ── Range-aware charts hook ────────────────────────────────────────────────────
const chartFetcher = (u: string) => fetch(u).then(r => r.json());

interface CatPoint { category: string; revenue: number; orders: number }
interface ChartsData {
  dailyChart:      { date: string; revenue: number; orders: number }[];
  categoryRevenue: CatPoint[];
  topProducts:     { nameEn: string; nameAr: string; sold: number; revenue: number; image: string | null }[];
  ordersByStatus:  Record<string, number>;
  summary:         { revenue: number; revenueChange: number; orders: number; ordersChange: number; avgOrder: number };
}

const CAT_COLORS: Record<string, string> = {
  living: '#B8935A', bedroom: '#8A6A3A', dining: '#D4B07A',
  office: '#6A8A5A', outdoor: '#5A7A8A', other:  '#5A4A3A',
};

// ── Colour palette ────────────────────────────────────────────────────────────
const GOLD   = '#B8935A';
const GOLD_L = '#D4B07A';
const CREAM  = '#F0EBE2';
const ESPRESSO = '#1A1208';

const STATUS_COLOR: Record<string, string> = {
  pending:         '#F59E0B',
  confirmed:       '#3B82F6',
  processing:      '#8B5CF6',
  shipped:         '#6366F1',
  out_for_delivery:'#0EA5E9',
  delivered:       '#10B981',
  cancelled:       '#EF4444',
};

// ── Tiny helpers ──────────────────────────────────────────────────────────────
function fmt(n: number) { return n.toLocaleString(); }
function fmtEGP(n: number) { return `EGP ${n.toLocaleString()}`; }
function pct(n: number, total: number) { return total ? Math.round((n / total) * 100) : 0; }

// ── Export button ─────────────────────────────────────────────────────────────
function ExportButton({
  type, days, label, ar,
}: { type: 'revenue' | 'orders' | 'products'; days: number; label: string; ar: boolean }) {
  const [busy, setBusy] = useState(false);

  async function handleDownload() {
    setBusy(true);
    try {
      const url = `/api/v1/analytics/export?type=${type}&days=${days}`;
      const res = await fetch(url);
      if (!res.ok) throw new Error('Export failed');
      const blob = await res.blob();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      const cd = res.headers.get('content-disposition') ?? '';
      const match = cd.match(/filename="([^"]+)"/);
      a.download = match?.[1] ?? `hema-${type}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(a.href);
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      onClick={handleDownload}
      disabled={busy}
      className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
      style={{
        borderColor: GOLD + '60',
        color: GOLD,
        background: 'transparent',
      }}
      onMouseOver={e => { if (!busy) (e.currentTarget as HTMLButtonElement).style.background = GOLD + '14'; }}
      onMouseOut={e => { (e.currentTarget as HTMLButtonElement).style.background = 'transparent'; }}
    >
      {busy
        ? <span className="w-3 h-3 border-2 rounded-full animate-spin inline-block" style={{ borderColor: GOLD, borderTopColor: 'transparent' }} />
        : <span>⬇</span>}
      {ar ? `تنزيل ${label}` : `Export ${label}`}
    </button>
  );
}

// ── SVG Line/Area chart ───────────────────────────────────────────────────────
function AreaChart({
  data, color = GOLD, height = 120, showGrid = true,
}: {
  data: { label: string; value: number }[];
  color?: string;
  height?: number;
  showGrid?: boolean;
}) {
  if (!data.length) return <div style={{ height }} className="flex items-center justify-center text-gray-400 text-sm">No data</div>;
  const max = Math.max(...data.map(d => d.value));
  const min = 0;
  const range = max - min || 1;
  const W = 800; const H = height;
  const padL = 0; const padR = 0; const padT = 10; const padB = 20;
  const chartW = W - padL - padR;
  const chartH = H - padT - padB;
  const stepX = chartW / Math.max(data.length - 1, 1);

  const pts = data.map((d, i) => ({
    x: padL + i * stepX,
    y: padT + chartH - ((d.value - min) / range) * chartH,
    ...d,
  }));

  const linePath = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' ');
  const areaPath = `${linePath} L${pts[pts.length - 1].x},${padT + chartH} L${pts[0].x},${padT + chartH} Z`;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ height }}>
      <defs>
        <linearGradient id={`g-${color.replace('#', '')}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.3" />
          <stop offset="100%" stopColor={color} stopOpacity="0.02" />
        </linearGradient>
      </defs>
      {showGrid && [0.25, 0.5, 0.75, 1].map(f => (
        <line key={f}
          x1={padL} y1={padT + chartH * (1 - f)}
          x2={padL + chartW} y2={padT + chartH * (1 - f)}
          stroke="currentColor" strokeOpacity="0.06" strokeWidth="1" className="text-gray-500"
        />
      ))}
      <path d={areaPath} fill={`url(#g-${color.replace('#', '')})`} />
      <path d={linePath} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
      {pts.map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y} r="3" fill={color}
          className="opacity-0 hover:opacity-100 transition-opacity cursor-pointer">
          <title>{p.label}: {fmtEGP(p.value)}</title>
        </circle>
      ))}
      {/* X-axis labels — show every ~5th */}
      {pts.filter((_, i) => data.length <= 10 || i % Math.ceil(data.length / 10) === 0).map((p, i) => (
        <text key={i} x={p.x} y={H - 2} textAnchor="middle"
          fontSize="9" fill="currentColor" className="text-gray-400 opacity-60">
          {p.label.slice(5)} {/* show MM-DD */}
        </text>
      ))}
    </svg>
  );
}

// ── SVG Bar chart ─────────────────────────────────────────────────────────────
function BarChart({ data, color = GOLD }: { data: { label: string; value: number }[]; color?: string }) {
  const max = Math.max(...data.map(d => d.value), 1);
  return (
    <div className="flex items-end gap-1 h-24 w-full">
      {data.map((d, i) => (
        <div key={i} className="flex-1 flex flex-col items-center gap-0.5 group relative">
          <div
            className="w-full rounded-t transition-all duration-300 cursor-pointer"
            style={{ height: `${Math.max(4, (d.value / max) * 100)}%`, background: color }}
          >
            <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1 hidden group-hover:block
                            bg-espresso text-cream text-[10px] rounded px-2 py-1 whitespace-nowrap z-10 pointer-events-none"
              style={{ background: ESPRESSO, color: CREAM }}>
              {d.label}: {fmt(d.value)}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

// ── Donut chart ───────────────────────────────────────────────────────────────
function DonutChart({ segments }: { segments: { label: string; value: number; color: string }[] }) {
  const total = segments.reduce((s, d) => s + d.value, 0) || 1;
  let cumulative = 0;
  const R = 60; const r = 38; const C = 80;

  const arcs = segments.map(seg => {
    const start = (cumulative / total) * 360;
    const sweep = (seg.value / total) * 360;
    cumulative += seg.value;
    const toRad = (deg: number) => (deg - 90) * (Math.PI / 180);
    const x1 = C + R * Math.cos(toRad(start));
    const y1 = C + R * Math.sin(toRad(start));
    const x2 = C + R * Math.cos(toRad(start + sweep));
    const y2 = C + R * Math.sin(toRad(start + sweep));
    const large = sweep > 180 ? 1 : 0;
    const ix1 = C + r * Math.cos(toRad(start));
    const iy1 = C + r * Math.sin(toRad(start));
    const ix2 = C + r * Math.cos(toRad(start + sweep));
    const iy2 = C + r * Math.sin(toRad(start + sweep));
    return { ...seg, path: `M${x1},${y1} A${R},${R} 0 ${large} 1 ${x2},${y2} L${ix2},${iy2} A${r},${r} 0 ${large} 0 ${ix1},${iy1} Z`, pct: pct(seg.value, total) };
  });

  return (
    <div className="flex items-center gap-6">
      <svg viewBox={`0 0 ${C * 2} ${C * 2}`} className="w-36 h-36 flex-shrink-0">
        {arcs.map((a, i) => (
          <path key={i} d={a.path} fill={a.color} opacity="0.9" className="hover:opacity-100 transition-opacity cursor-pointer">
            <title>{a.label}: {a.value} ({a.pct}%)</title>
          </path>
        ))}
        <text x={C} y={C - 6} textAnchor="middle" fontSize="18" fontWeight="bold" fill={GOLD}>{fmt(total)}</text>
        <text x={C} y={C + 12} textAnchor="middle" fontSize="10" fill="currentColor" opacity="0.5">orders</text>
      </svg>
      <div className="flex-1 space-y-2">
        {arcs.map((a, i) => (
          <div key={i} className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-2.5 h-2.5 rounded-sm flex-shrink-0" style={{ background: a.color }} />
              <span className="text-xs text-gray-500 dark:text-gray-400 capitalize">{a.label.replace('_', ' ')}</span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-espresso dark:text-cream">{a.value}</span>
              <span className="text-[10px] text-gray-400">{a.pct}%</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Stat card ─────────────────────────────────────────────────────────────────
function StatCard({ label, value, change, sub }: { label: string; value: string | number; change?: number; sub?: string }) {
  return (
    <div className="bg-white dark:bg-[#1A1208] border border-sand dark:border-sand/20 rounded-xl p-5">
      <div className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">{label}</div>
      <div className="text-3xl font-serif font-medium text-espresso dark:text-cream mb-1">{value}</div>
      {change !== undefined && change !== 0 && (
        <div className={`text-xs font-medium ${change > 0 ? 'text-emerald-500' : 'text-red-400'}`}>
          {change > 0 ? '↑' : '↓'} {Math.abs(change)}% vs last month
        </div>
      )}
      {sub && <div className="text-xs text-gray-400 mt-1">{sub}</div>}
    </div>
  );
}

// ── Day range options ─────────────────────────────────────────────────────────
const DAY_OPTIONS = [
  { value: '7d',  labelEn: '7 days',  labelAr: '٧ أيام' },
  { value: '30d', labelEn: '30 days', labelAr: '٣٠ يوم' },
  { value: '90d', labelEn: '90 days', labelAr: '٩٠ يوم' },
];

// ── Category breakdown component ──────────────────────────────────────────────
function CategoryBreakdown({ data, ar }: { data: CatPoint[]; ar: boolean }) {
  const maxRev = Math.max(...data.map(c => c.revenue), 1);
  if (!data.length) return (
    <p className="text-xs text-gray-400 text-center py-8">
      {ar ? 'لا توجد مبيعات في هذه الفترة' : 'No sales in this period'}
    </p>
  );
  return (
    <div className="space-y-3">
      {data.map(c => (
        <div key={c.category}>
          <div className="flex items-center justify-between mb-1">
            <span className="text-sm text-gray-600 dark:text-gray-300 capitalize">{c.category}</span>
            <div className="flex items-center gap-3">
              <span className="text-xs text-gray-400">{fmt(c.orders)} orders</span>
              <span className="text-sm font-semibold" style={{ color: GOLD }}>{fmtEGP(c.revenue)}</span>
            </div>
          </div>
          <div className="h-2 bg-sand dark:bg-white/10 rounded-full overflow-hidden">
            <div
              className="h-full rounded-full transition-all duration-700"
              style={{ width: `${(c.revenue / maxRev) * 100}%`, background: CAT_COLORS[c.category] ?? GOLD }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

// ── Main page ─────────────────────────────────────────────────────────────────
export default function AnalyticsPage() {
  // INTL-MIGRATED: locale from next-intl replaces UIStore.lang
  const locale = useLocale();
  const lang   = locale;
  const ar = lang === 'ar';
  const [range, setRange] = useState<'7d' | '30d' | '90d'>('30d');

  // Static KPI cards (current month)
  const { data, isLoading, mutate } = useAnalytics({ refreshInterval: 60_000 });
  const stats = (data?.data ?? null) as DashboardStats | null;

  // Range-aware chart data
  const { data: chartRaw, isLoading: chartLoading } = useSWR<{ success: boolean; data: ChartsData }>(
    `/api/v1/admin/analytics-charts?range=${range}`,
    chartFetcher,
    { revalidateOnFocus: false, keepPreviousData: true }
  );
  const cd = chartRaw?.data ?? null;

  if (isLoading && !stats) {
    return (
      <div className="flex items-center justify-center min-h-[60vh]">
        <div className="text-center">
          <div className="w-12 h-12 border-4 border-gold border-t-transparent rounded-full animate-spin mx-auto mb-4" style={{ borderColor: GOLD, borderTopColor: 'transparent' }} />
          <p className="text-gray-400 text-sm">{ar ? 'جاري تحميل التحليلات...' : 'Loading analytics…'}</p>
        </div>
      </div>
    );
  }

  // Build chart data from range-aware endpoint
  const revChartData = (cd?.dailyChart ?? stats?.revenueChart ?? []).map(d => ({ label: d.date, value: d.revenue }));
  const ordChartData = (cd?.dailyChart ?? stats?.revenueChart ?? []).map(d => ({ label: d.date, value: d.orders }));

  const rawStatus = cd?.ordersByStatus ?? stats?.ordersByStatus ?? {};
  const statusSegments = Object.entries(rawStatus).map(([k, v]) => ({
    label: k,
    value: v as number,
    color: STATUS_COLOR[k] ?? '#6B7280',
  })).sort((a, b) => b.value - a.value);

  const totalOrders = statusSegments.reduce((s, d) => s + d.value, 0);
  const delivered   = (rawStatus as Record<string, number>)['delivered'] ?? 0;
  const fulfilRate  = pct(delivered, totalOrders);

  const summaryRevenue = cd?.summary.revenue ?? stats?.revenue.total ?? 0;
  const summaryOrders  = cd?.summary.orders  ?? stats?.orders.total  ?? 0;
  const avgOrderValue  = summaryOrders > 0 ? Math.round(summaryRevenue / summaryOrders) : 0;

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex items-start justify-between flex-wrap gap-4">
        <div>
          <h1 className="text-4xl font-serif text-espresso dark:text-cream">
            {ar ? 'التحليلات' : 'Analytics'}
          </h1>
          <p className="text-sm text-gray-400 mt-1">
            {ar ? 'نظرة شاملة على أداء المتجر' : 'Store performance overview'}
          </p>
        </div>

        {/* Controls row */}
        <div className="flex items-center gap-2 flex-wrap">
          {/* Range pills — now wired to the new analytics-charts API */}
          <div className="flex items-center bg-sand-light/60 dark:bg-white/5 rounded-lg p-0.5 border border-sand dark:border-sand/20">
            {DAY_OPTIONS.map(opt => (
              <button
                key={opt.value}
                onClick={() => setRange(opt.value as '7d' | '30d' | '90d')}
                className="px-3 py-1.5 text-xs font-semibold rounded-md transition-all"
                style={range === opt.value ? {
                  background: GOLD,
                  color: '#fff',
                  boxShadow: '0 1px 3px rgba(0,0,0,0.15)',
                } : { color: '#888' }}
              >
                {ar ? opt.labelAr : opt.labelEn}
              </button>
            ))}
          </div>

          {/* Chart loading spinner */}
          {chartLoading && (
            <span className="w-4 h-4 border-2 rounded-full animate-spin inline-block" style={{ borderColor: GOLD, borderTopColor: 'transparent' }} />
          )}

          {/* Export buttons */}
          <ExportButton type="revenue"  days={range === '7d' ? 7 : range === '90d' ? 90 : 30} label={ar ? 'الإيرادات' : 'Revenue'}  ar={ar} />
          <ExportButton type="orders"   days={range === '7d' ? 7 : range === '90d' ? 90 : 30} label={ar ? 'الطلبات'   : 'Orders'}    ar={ar} />
          <ExportButton type="products" days={range === '7d' ? 7 : range === '90d' ? 90 : 30} label={ar ? 'المنتجات'  : 'Products'}  ar={ar} />

          {/* Refresh */}
          <button
            onClick={() => mutate()}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs border border-sand-dark dark:border-sand/30 rounded-lg hover:bg-sand-light dark:hover:bg-white/5 transition-colors text-gray-500 dark:text-gray-400"
            title={ar ? 'تحديث' : 'Refresh'}
          >
            <span>↻</span>
          </button>
        </div>
      </div>

      {/* KPI row — range-aware */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          label={ar ? `الإيرادات (${range})` : `Revenue (${range})`}
          value={fmtEGP(summaryRevenue)}
          change={cd?.summary.revenueChange ?? stats?.revenue.change}
        />
        <StatCard
          label={ar ? `الطلبات (${range})` : `Orders (${range})`}
          value={fmt(summaryOrders)}
          change={cd?.summary.ordersChange ?? stats?.orders.change}
        />
        <StatCard
          label={ar ? 'متوسط قيمة الطلب' : 'Avg. order value'}
          value={fmtEGP(avgOrderValue)}
          sub={ar ? `خلال ${range}` : `over ${range}`}
        />
        <StatCard
          label={ar ? 'معدل التسليم' : 'Fulfillment rate'}
          value={`${fulfilRate}%`}
          sub={`${fmt(delivered)} ${ar ? 'طلب مُسلَّم' : 'orders delivered'}`}
        />
      </div>

      {/* Revenue area chart */}
      <div className="bg-white dark:bg-[#1A1208] border border-sand dark:border-sand/20 rounded-xl p-6">
        <div className="flex items-center justify-between mb-5">
          <div>
            <h2 className="font-serif text-xl text-espresso dark:text-cream">
              {ar ? 'الإيرادات اليومية' : 'Daily Revenue'}
            </h2>
            <p className="text-xs text-gray-400 mt-0.5">
              {ar ? `آخر ${range}` : `Last ${range}`}
            </p>
          </div>
          <div className="text-2xl font-serif font-semibold" style={{ color: GOLD }}>
            {fmtEGP(summaryRevenue)}
          </div>
        </div>
        <AreaChart data={revChartData} color={GOLD} height={140} />
      </div>

      {/* Orders chart + Donut side by side */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Daily orders */}
        <div className="bg-white dark:bg-[#1A1208] border border-sand dark:border-sand/20 rounded-xl p-6">
          <div className="flex items-center justify-between mb-5">
            <div>
              <h2 className="font-serif text-xl text-espresso dark:text-cream">
                {ar ? 'الطلبات اليومية' : 'Daily Orders'}
              </h2>
              <p className="text-xs text-gray-400 mt-0.5">{ar ? 'عدد الطلبات لكل يوم' : 'Order count per day'}</p>
            </div>
            <span className="text-lg font-semibold text-gray-500 dark:text-gray-400">{fmt(totalOrders)}</span>
          </div>
          <BarChart data={ordChartData} color={GOLD_L} />
        </div>

        {/* Orders by status donut */}
        <div className="bg-white dark:bg-[#1A1208] border border-sand dark:border-sand/20 rounded-xl p-6">
          <h2 className="font-serif text-xl text-espresso dark:text-cream mb-5">
            {ar ? 'توزيع حالات الطلبات' : 'Orders by Status'}
          </h2>
          <DonutChart segments={statusSegments} />
        </div>
      </div>

      {/* Category revenue breakdown — range-aware */}
      {cd?.categoryRevenue && cd.categoryRevenue.length > 0 && (
        <div className="bg-white dark:bg-[#1A1208] border border-sand dark:border-sand/20 rounded-xl p-6">
          <div className="flex items-center justify-between mb-5">
            <h2 className="font-serif text-xl text-espresso dark:text-cream">
              {ar ? 'الإيرادات حسب التصنيف' : 'Revenue by Category'}
            </h2>
            <span className="text-xs text-gray-400">{ar ? `خلال ${range}` : `Last ${range}`}</span>
          </div>
          <CategoryBreakdown data={cd.categoryRevenue} ar={ar} />
        </div>
      )}

      {/* Top products table — range-aware if available */}
      <div className="bg-white dark:bg-[#1A1208] border border-sand dark:border-sand/20 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-sand dark:border-sand/20">
          <h2 className="font-serif text-xl text-espresso dark:text-cream">
            {ar ? 'أفضل المنتجات مبيعاً' : 'Top Selling Products'}
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="bg-sand-light/50 dark:bg-white/5">
                {['#', ar ? 'المنتج' : 'Product', ar ? 'المبيع' : 'Units Sold', ar ? 'الإيرادات' : 'Revenue', ar ? 'الحصة' : 'Share'].map(h => (
                  <th key={h} className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {/* Use range-aware top products when available, fall back to dashboard stats */}
              {(cd?.topProducts?.length
                ? cd.topProducts.map(p => ({ product: { nameEn: p.nameEn, nameAr: p.nameAr, images: p.image ? [p.image] : [] }, sold: p.sold, revenue: p.revenue }))
                : stats?.topProducts ?? []
              ).map((tp, i) => {
                const allProds = cd?.topProducts?.length
                  ? cd.topProducts.map(p => ({ revenue: p.revenue }))
                  : stats?.topProducts ?? [];
                const totalRev = allProds.reduce((s, p) => s + p.revenue, 0) || 1;
                const share = pct(tp.revenue, totalRev);
                return (
                  <tr key={i} className="border-t border-sand/50 dark:border-sand/10 hover:bg-sand-light/20 dark:hover:bg-white/3 transition-colors">
                    <td className="px-4 py-3 text-sm font-bold text-gray-400">#{i + 1}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-lg overflow-hidden bg-sand-light flex-shrink-0">
                          {tp.product?.images?.[0]
                            ? <img src={tp.product.images[0]} alt="" className="w-full h-full object-cover" />
                            : <div className="w-full h-full flex items-center justify-center text-lg">📦</div>}
                        </div>
                        <div>
                          <div className="text-sm font-semibold text-espresso dark:text-cream">
                            {lang === 'ar' ? tp.product?.nameAr : tp.product?.nameEn}
                          </div>
                          <div className="text-xs text-gray-400">
                            {lang === 'ar' ? tp.product?.nameEn : tp.product?.nameAr}
                          </div>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-sm font-medium text-gray-600 dark:text-gray-300">{fmt(tp.sold)}</td>
                    <td className="px-4 py-3 text-sm font-bold" style={{ color: GOLD }}>{fmtEGP(tp.revenue)}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2">
                        <div className="flex-1 h-1.5 bg-sand dark:bg-white/10 rounded-full overflow-hidden" style={{ minWidth: 60 }}>
                          <div className="h-full rounded-full" style={{ width: `${share}%`, background: GOLD }} />
                        </div>
                        <span className="text-xs text-gray-400 w-8 text-right">{share}%</span>
                      </div>
                    </td>
                  </tr>
                );
              })}
              {!(stats?.topProducts?.length) && (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-gray-400 text-sm">
                    {ar ? 'لا توجد بيانات بعد' : 'No sales data yet'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Status breakdown bars */}
      <div className="bg-white dark:bg-[#1A1208] border border-sand dark:border-sand/20 rounded-xl p-6">
        <h2 className="font-serif text-xl text-espresso dark:text-cream mb-5">
          {ar ? 'تفاصيل حالات الطلبات' : 'Order Status Breakdown'}
        </h2>
        <div className="space-y-3">
          {statusSegments.map((seg) => (
            <div key={seg.label}>
              <div className="flex items-center justify-between mb-1">
                <span className="text-sm capitalize text-gray-600 dark:text-gray-300">{seg.label.replace('_', ' ')}</span>
                <div className="flex items-center gap-3">
                  <span className="text-sm font-semibold text-espresso dark:text-cream">{fmt(seg.value)}</span>
                  <span className="text-xs text-gray-400 w-10 text-right">{pct(seg.value, totalOrders)}%</span>
                </div>
              </div>
              <div className="h-2 bg-sand dark:bg-white/10 rounded-full overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-700"
                  style={{ width: `${pct(seg.value, totalOrders)}%`, background: seg.color }}
                />
              </div>
            </div>
          ))}
        </div>
        <div className="mt-4 pt-4 border-t border-sand dark:border-sand/20 flex items-center justify-between">
          <span className="text-sm text-gray-400">{ar ? 'إجمالي الطلبات' : 'Total orders'}</span>
          <span className="text-lg font-serif font-semibold text-espresso dark:text-cream">{fmt(totalOrders)}</span>
        </div>
      </div>

      {/* Recent orders mini table */}
      <div className="bg-white dark:bg-[#1A1208] border border-sand dark:border-sand/20 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-sand dark:border-sand/20 flex justify-between items-center">
          <h2 className="font-serif text-xl text-espresso dark:text-cream">
            {ar ? 'أحدث الطلبات' : 'Recent Orders'}
          </h2>
          <a href="/admin/orders" className="text-sm hover:underline" style={{ color: GOLD }}>
            {ar ? 'عرض الكل ←' : 'View all →'}
          </a>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="bg-sand-light/50 dark:bg-white/5">
                {[ar?'رقم الطلب':'Order', ar?'العميل':'Customer', ar?'الإجمالي':'Total', ar?'الحالة':'Status', ar?'التاريخ':'Date'].map(h => (
                  <th key={h} className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {(stats?.recentOrders ?? []).slice(0, 8).map(o => (
                <tr key={o._id} className="border-t border-sand/50 dark:border-sand/10 hover:bg-sand-light/20 dark:hover:bg-white/3 transition-colors">
                  <td className="px-4 py-3 font-semibold text-sm" style={{ color: GOLD }}>{o.orderNumber}</td>
                  <td className="px-4 py-3 text-sm text-gray-600 dark:text-gray-300">
                    {o.customer?.firstName} {o.customer?.lastName}
                  </td>
                  <td className="px-4 py-3 text-sm font-semibold text-espresso dark:text-cream">
                    {fmtEGP(o.total ?? 0)}
                  </td>
                  <td className="px-4 py-3">
                    <span className="px-2 py-0.5 rounded-full text-xs font-semibold"
                      style={{
                        background: (STATUS_COLOR[o.status] ?? '#6B7280') + '22',
                        color: STATUS_COLOR[o.status] ?? '#6B7280',
                      }}>
                      {o.status?.replace('_', ' ')}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-xs text-gray-400">
                    {new Date(o.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                  </td>
                </tr>
              ))}
              {!(stats?.recentOrders?.length) && (
                <tr>
                  <td colSpan={5} className="px-4 py-10 text-center text-gray-400 text-sm">
                    {ar ? 'لا توجد طلبات بعد' : 'No orders yet'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <p className="text-xs text-gray-400 text-center pb-4">
        {ar ? 'تتحدث البيانات تلقائياً كل دقيقة' : 'Data auto-refreshes every minute'} · {ar ? 'آخر تحديث' : 'Last refreshed'}: {new Date().toLocaleTimeString()}
      </p>
    </div>
  );
}
