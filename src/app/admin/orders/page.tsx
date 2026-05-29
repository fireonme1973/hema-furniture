'use client';
// src/app/admin/orders/page.tsx
import { useState, useCallback, useEffect, useRef } from 'react';
import { apiFetch } from '@/lib/fetchWithCsrf';
import useSWR from 'swr';
import toast from 'react-hot-toast';
import type { IOrder, OrderStatus } from '@/types';

const GOLD      = '#B8935A';
const ESPRESSO  = '#1A1208';
const CREAM     = '#F0EBE2';

const fetcher = (u: string) => fetch(u).then(r => r.json());

const STATUS_OPTIONS: OrderStatus[] = [
  'pending','confirmed','processing','shipped','out_for_delivery','delivered','cancelled',
];
const STATUS_COLOR: Record<OrderStatus, string> = {
  pending:          'bg-amber-100 text-amber-800 dark:bg-amber-900/30 dark:text-amber-300',
  confirmed:        'bg-blue-100 text-blue-800 dark:bg-blue-900/30 dark:text-blue-300',
  processing:       'bg-purple-100 text-purple-800 dark:bg-purple-900/30 dark:text-purple-300',
  shipped:          'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/30 dark:text-indigo-300',
  out_for_delivery: 'bg-sky-100 text-sky-800 dark:bg-sky-900/30 dark:text-sky-300',
  delivered:        'bg-green-100 text-green-800 dark:bg-green-900/30 dark:text-green-300',
  cancelled:        'bg-red-100 text-red-800 dark:bg-red-900/30 dark:text-red-300',
};

// ── Quick date range presets ──────────────────────────────────────────────────
function toISO(d: Date) { return d.toISOString().slice(0, 10); }
const today = () => toISO(new Date());
const PRESETS = [
  {
    label: 'Today',
    from: () => today(),
    to:   () => today(),
  },
  {
    label: 'This week',
    from: () => { const d = new Date(); d.setDate(d.getDate() - d.getDay()); return toISO(d); },
    to:   () => today(),
  },
  {
    label: 'This month',
    from: () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-01`; },
    to:   () => today(),
  },
  {
    label: 'Last 30 days',
    from: () => toISO(new Date(Date.now() - 30*24*3600_000)),
    to:   () => today(),
  },
  {
    label: 'Last 90 days',
    from: () => toISO(new Date(Date.now() - 90*24*3600_000)),
    to:   () => today(),
  },
];

// ── Highlight matched text ────────────────────────────────────────────────────
function Highlight({ text, query }: { text: string; query: string }) {
  if (!query || !text) return <>{text}</>;
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = text.split(new RegExp(`(${escaped})`, 'gi'));
  return (
    <>
      {parts.map((part, i) =>
        part.toLowerCase() === query.toLowerCase()
          ? <mark key={i} className="rounded px-0.5" style={{ background: '#B8935A30', color: '#B8935A' }}>{part}</mark>
          : part
      )}
    </>
  );
}

export default function AdminOrders() {
  const [page,           setPage]           = useState(1);
  const [statusF,        setStatusF]        = useState('all');
  const [dateFrom,       setDateFrom]       = useState('');
  const [dateTo,         setDateTo]         = useState('');
  const [search,         setSearch]         = useState('');
  const [debouncedQ,     setDebouncedQ]     = useState('');
  const [detail,         setDetail]         = useState<IOrder | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Debounce search input — 350 ms
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setDebouncedQ(search.trim());
      setPage(1);
    }, 350);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [search]);

  // Build the query URL
  const buildUrl = useCallback(() => {
    const params = new URLSearchParams();
    params.set('page',  String(page));
    params.set('limit', '20');
    if (statusF !== 'all') params.set('status', statusF);
    if (dateFrom)           params.set('dateFrom', dateFrom);
    if (dateTo)             params.set('dateTo',   dateTo);
    if (debouncedQ)         params.set('q',        debouncedQ);
    return `/api/v1/orders?${params.toString()}`;
  }, [page, statusF, dateFrom, dateTo, debouncedQ]);

  const { data, mutate } = useSWR<{
    success: boolean;
    data: {
      orders:        IOrder[];
      pagination:    { total: number; pages: number };
      periodRevenue: number | null;
      periodCount:   number | null;
    };
  }>(buildUrl(), fetcher);

  const orders        = data?.data?.orders        ?? [];
  const pagination    = data?.data?.pagination;
  const periodRevenue = data?.data?.periodRevenue ?? null;
  const periodCount   = data?.data?.periodCount   ?? null;
  const hasPeriod     = Boolean(dateFrom || dateTo);

  const applyPreset = (p: typeof PRESETS[0]) => {
    setDateFrom(p.from());
    setDateTo(p.to());
    setPage(1);
  };

  const clearDates = () => { setDateFrom(''); setDateTo(''); setPage(1); };

  const updateStatus = async (orderId: string, status: OrderStatus) => {
    const res  = await apiFetch(`/api/v1/orders/${orderId}`, { method: 'PUT', body: JSON.stringify({ status }) });
    const json = await res.json();
    if (json.success) {
      toast.success(`Status updated to ${status}`);
      mutate();
      if (detail?._id === orderId) setDetail({ ...detail, status });
    } else {
      toast.error(json.error || 'Update failed');
    }
  };

  const refundOrder = async (orderId: string) => {
    const res  = await apiFetch(`/api/v1/orders/${orderId}/refund`, { method: 'POST' });
    const json = await res.json();
    if (json.success) {
      toast.success('Order marked as refunded');
      mutate();
      if (detail?._id === orderId) setDetail({ ...detail, paymentStatus: 'refunded' });
    } else {
      toast.error(json.error || 'Refund failed');
    }
  };

  return (
    <div>
      {/* ── Header + Search bar ────────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-4 mb-6">
        <h1 className="text-4xl font-serif text-[#1A1208] dark:text-[#F0EBE2] flex-shrink-0">Orders</h1>

        <div className="flex-1 relative max-w-md">
          <div className="absolute inset-y-0 left-3 flex items-center pointer-events-none">
            <svg className="w-4 h-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
          </div>
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search by order #, name, email, phone…"
            className="w-full pl-9 pr-9 py-2.5 text-sm rounded-xl border border-[#E8DDD0] dark:border-[#2A1F14] bg-white dark:bg-[#1A1208] text-[#1A1208] dark:text-[#F0EBE2] placeholder-gray-400 focus:outline-none focus:ring-2 transition-shadow"
            style={{ '--tw-ring-color': GOLD } as React.CSSProperties}
          />
          {search && (
            <button
              onClick={() => { setSearch(''); setDebouncedQ(''); setPage(1); }}
              className="absolute inset-y-0 right-3 flex items-center text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors"
            >
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          )}
        </div>

        {/* Search result count */}
        {debouncedQ && (
          <div className="text-sm text-gray-500 flex-shrink-0">
            <span style={{ color: GOLD }}>{pagination?.total ?? 0}</span> result{pagination?.total !== 1 ? 's' : ''} for
            <span className="font-semibold text-[#1A1208] dark:text-[#F0EBE2] ml-1">"{debouncedQ}"</span>
          </div>
        )}
      </div>

      {/* ── Date range picker ─────────────────────────────────────────────── */}
      <div className="bg-white dark:bg-[#1A1208] border border-[#E8DDD0] dark:border-[#2A1F14] rounded-xl p-4 mb-4 space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          {/* From */}
          <div className="flex flex-col gap-1">
            <label className="text-xs font-semibold text-gray-400 uppercase tracking-wide">From</label>
            <input
              type="date"
              value={dateFrom}
              max={dateTo || today()}
              onChange={e => { setDateFrom(e.target.value); setPage(1); }}
              className="text-sm px-3 py-2 rounded-lg border border-[#E8DDD0] dark:border-[#2A1F14] bg-[#F9F6F2] dark:bg-[#2A1F14] text-[#1A1208] dark:text-[#F0EBE2] focus:outline-none focus:ring-2"
              style={{ '--tw-ring-color': GOLD } as React.CSSProperties}
            />
          </div>

          {/* To */}
          <div className="flex flex-col gap-1">
            <label className="text-xs font-semibold text-gray-400 uppercase tracking-wide">To</label>
            <input
              type="date"
              value={dateTo}
              min={dateFrom || undefined}
              max={today()}
              onChange={e => { setDateTo(e.target.value); setPage(1); }}
              className="text-sm px-3 py-2 rounded-lg border border-[#E8DDD0] dark:border-[#2A1F14] bg-[#F9F6F2] dark:bg-[#2A1F14] text-[#1A1208] dark:text-[#F0EBE2] focus:outline-none focus:ring-2"
              style={{ '--tw-ring-color': GOLD } as React.CSSProperties}
            />
          </div>

          {/* Divider */}
          <div className="h-8 w-px bg-[#E8DDD0] dark:bg-[#2A1F14] self-end mb-0.5 hidden sm:block" />

          {/* Preset pills */}
          <div className="flex flex-wrap gap-1.5 pb-0.5">
            {PRESETS.map(p => (
              <button
                key={p.label}
                onClick={() => applyPreset(p)}
                className="px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors"
                style={
                  dateFrom === p.from() && dateTo === p.to()
                    ? { background: GOLD, color: '#fff', border: `1px solid ${GOLD}` }
                    : { border: '1px solid #E8DDD0', color: '#888', background: 'transparent' }
                }
              >
                {p.label}
              </button>
            ))}
          </div>

          {/* Clear */}
          {hasPeriod && (
            <button
              onClick={clearDates}
              className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-red-200 dark:border-red-800 text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors pb-0.5"
            >
              ✕ Clear
            </button>
          )}
        </div>

        {/* ── Period summary bar ──────────────────────────────────────────── */}
        {hasPeriod && (periodRevenue !== null || periodCount !== null) && (
          <div
            className="flex flex-wrap items-center gap-6 px-5 py-3 rounded-xl border"
            style={{ background: GOLD + '10', borderColor: GOLD + '40' }}
          >
            <div className="flex items-center gap-3">
              <div className="w-2 h-8 rounded-full" style={{ background: GOLD }} />
              <div>
                <div className="text-xs text-gray-400 font-medium">
                  {dateFrom && dateTo
                    ? `${new Date(dateFrom).toLocaleDateString('en-GB', { day:'numeric', month:'short', year:'numeric' })} — ${new Date(dateTo).toLocaleDateString('en-GB', { day:'numeric', month:'short', year:'numeric' })}`
                    : dateFrom ? `From ${dateFrom}` : `Up to ${dateTo}`}
                </div>
                <div className="text-xs text-gray-400 mt-0.5">Selected period summary</div>
              </div>
            </div>

            <div className="flex flex-wrap gap-8 ml-2">
              {periodCount !== null && (
                <div>
                  <div className="text-2xl font-serif font-semibold" style={{ color: ESPRESSO }}>
                    <span className="dark:text-[#F0EBE2]">{periodCount.toLocaleString()}</span>
                  </div>
                  <div className="text-xs text-gray-400">orders in period</div>
                </div>
              )}
              {periodRevenue !== null && (
                <div>
                  <div className="text-2xl font-serif font-semibold" style={{ color: GOLD }}>
                    EGP {periodRevenue.toLocaleString()}
                  </div>
                  <div className="text-xs text-gray-400">revenue (excl. cancelled)</div>
                </div>
              )}
              {periodCount !== null && periodRevenue !== null && periodCount > 0 && (
                <div>
                  <div className="text-2xl font-serif font-semibold text-[#1A1208] dark:text-[#F0EBE2]">
                    EGP {Math.round(periodRevenue / periodCount).toLocaleString()}
                  </div>
                  <div className="text-xs text-gray-400">avg. order value</div>
                </div>
              )}
            </div>

            <div className="ml-auto text-xs text-gray-400 hidden lg:block">
              {pagination?.total ?? 0} orders shown
            </div>
          </div>
        )}
      </div>

      {/* ── Status filters ─────────────────────────────────────────────────── */}
      <div className="flex gap-2 mb-5 flex-wrap">
        {['all', ...STATUS_OPTIONS].map(s => (
          <button key={s} onClick={() => { setStatusF(s); setPage(1); }}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold capitalize transition-colors ${
              statusF === s
                ? 'bg-[#B8935A] text-white'
                : 'bg-white dark:bg-[#1A1208] border border-[#E8DDD0] dark:border-[#2A1F14] text-gray-500 hover:border-[#B8935A]'
            }`}>
            {s.replace('_', ' ')}
          </button>
        ))}
        {!hasPeriod && (
          <span className="ml-auto text-sm text-gray-400 self-center">
            {pagination?.total ?? 0} total orders
          </span>
        )}
      </div>

      {/* ── Orders table ───────────────────────────────────────────────────── */}
      <div className="bg-white dark:bg-[#1A1208] border border-[#E8DDD0] dark:border-[#2A1F14] rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="bg-[#F2EDE6]/60 dark:bg-white/5">
                {['Order','Customer','Items','Total','Payment','Status','Date','Action'].map(h => (
                  <th key={h} className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {orders.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-16 text-center">
                    <div className="text-3xl mb-2">
                      {debouncedQ ? '🔍' : hasPeriod ? '📅' : '🧾'}
                    </div>
                    <p className="text-gray-400 text-sm">
                      {debouncedQ
                        ? <>No orders matching <span className="font-semibold" style={{ color: GOLD }}>"{debouncedQ}"</span></>
                        : hasPeriod ? 'No orders in this date range'
                        : 'No orders found'}
                    </p>
                    {debouncedQ && (
                      <button
                        onClick={() => { setSearch(''); setDebouncedQ(''); }}
                        className="mt-3 text-xs underline text-gray-400 hover:text-gray-600 transition-colors"
                      >
                        Clear search
                      </button>
                    )}
                  </td>
                </tr>
              )}
              {orders.map(o => (
                <tr key={o._id} className="border-t border-[#E8DDD0]/50 dark:border-[#2A1F14] hover:bg-[#F2EDE6]/30 dark:hover:bg-white/3 transition-colors">
                  <td className="px-4 py-3">
                    <button onClick={() => setDetail(o)} className="font-bold text-sm text-[#B8935A] hover:underline">
                      <Highlight text={o.orderNumber ?? ''} query={debouncedQ} />
                    </button>
                  </td>
                  <td className="px-4 py-3">
                    <div className="text-sm font-medium text-[#1A1208] dark:text-[#F0EBE2]">
                      <Highlight text={`${o.customer?.firstName ?? ''} ${o.customer?.lastName ?? ''}`.trim()} query={debouncedQ} />
                    </div>
                    <div className="text-xs text-gray-400 truncate max-w-[140px]">
                      <Highlight text={o.customer?.email ?? ''} query={debouncedQ} />
                    </div>
                  </td>
                  <td className="px-4 py-3 text-sm text-gray-500">{o.items?.length} item(s)</td>
                  <td className="px-4 py-3 font-bold text-sm text-[#B8935A]">EGP {o.total?.toLocaleString()}</td>
                  <td className="px-4 py-3">
                    <span className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                      o.paymentStatus === 'paid' ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600'
                    }`}>
                      {o.paymentMethod?.toUpperCase()} · {o.paymentStatus}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <select
                      value={o.status}
                      onChange={e => updateStatus(o._id, e.target.value as OrderStatus)}
                      className={`text-xs px-2 py-1 rounded-full font-semibold border-0 cursor-pointer ${STATUS_COLOR[o.status]}`}
                      style={{ background: 'transparent' }}
                    >
                      {STATUS_OPTIONS.map(s => (
                        <option key={s} value={s} className="bg-white dark:bg-gray-800 text-gray-800 dark:text-gray-200">
                          {s.replace('_', ' ')}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-4 py-3 text-xs text-gray-400 whitespace-nowrap">
                    {new Date(o.createdAt).toLocaleDateString('en-GB', { day:'numeric', month:'short', year:'numeric' })}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      onClick={() => setDetail(o)}
                      className="text-xs px-3 py-1 bg-[#F2EDE6] dark:bg-white/10 rounded-lg hover:bg-[#E8DDD0] transition-colors"
                    >
                      View
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        {pagination && (pagination.pages ?? 1) > 1 && (
          <div className="px-4 py-3 border-t border-[#E8DDD0] dark:border-[#2A1F14] flex items-center justify-between">
            <button
              onClick={() => setPage(p => Math.max(1, p - 1))}
              disabled={page === 1}
              className="px-3 py-1 text-sm border rounded-lg disabled:opacity-40 hover:bg-[#F2EDE6] transition-colors"
            >
              ← Prev
            </button>
            <span className="text-sm text-gray-500">Page {page} of {pagination.pages}</span>
            <button
              onClick={() => setPage(p => Math.min(pagination.pages, p + 1))}
              disabled={page === pagination.pages}
              className="px-3 py-1 text-sm border rounded-lg disabled:opacity-40 hover:bg-[#F2EDE6] transition-colors"
            >
              Next →
            </button>
          </div>
        )}
      </div>

      {/* ── Order detail modal ──────────────────────────────────────────────── */}
      {detail && (
        <div
          className="fixed inset-0 bg-black/60 z-50 flex items-center justify-center p-4"
          onClick={() => setDetail(null)}
        >
          <div
            className="bg-white dark:bg-[#1A1208] rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="p-6 border-b border-[#E8DDD0] dark:border-[#2A1F14] flex justify-between items-center">
              <h2 className="font-serif text-2xl text-[#1A1208] dark:text-[#F0EBE2]">{detail.orderNumber}</h2>
              <button onClick={() => setDetail(null)} className="text-2xl text-gray-400 hover:text-gray-600">✕</button>
            </div>

            <div className="p-6 space-y-5">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <div className="text-xs font-semibold text-gray-400 uppercase mb-1">Customer</div>
                  <div className="text-sm font-medium text-[#1A1208] dark:text-[#F0EBE2]">
                    {detail.customer?.firstName} {detail.customer?.lastName}
                  </div>
                  <div className="text-xs text-gray-400">{detail.customer?.email}</div>
                  <div className="text-xs text-gray-400">{detail.customer?.phone}</div>
                </div>
                <div>
                  <div className="text-xs font-semibold text-gray-400 uppercase mb-1">Shipping Address</div>
                  <div className="text-sm text-[#1A1208] dark:text-[#F0EBE2]">{detail.shippingAddress?.street}</div>
                  <div className="text-xs text-gray-400">
                    {detail.shippingAddress?.city}, {detail.shippingAddress?.governorate}
                  </div>
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold text-gray-400 uppercase mb-2">Items</div>
                {detail.items?.map((item, i) => (
                  <div key={i} className="flex justify-between items-center py-2 border-b border-[#E8DDD0]/50 dark:border-[#2A1F14] last:border-0">
                    <div className="text-sm text-[#1A1208] dark:text-[#F0EBE2]">
                      {item.nameEn} <span className="text-gray-400">×{item.quantity}</span>
                    </div>
                    <div className="text-sm font-semibold text-[#B8935A]">
                      EGP {(item.price * item.quantity).toLocaleString()}
                    </div>
                  </div>
                ))}
              </div>

              <div className="bg-[#F2EDE6] dark:bg-white/5 rounded-xl p-4">
                <div className="flex justify-between text-sm mb-1">
                  <span className="text-gray-500">Subtotal</span>
                  <span>EGP {detail.subtotal?.toLocaleString()}</span>
                </div>
                {(detail.discount ?? 0) > 0 && (
                  <div className="flex justify-between text-sm mb-1">
                    <span className="text-green-600">Discount</span>
                    <span className="text-green-600">-EGP {detail.discount?.toLocaleString()}</span>
                  </div>
                )}
                <div className="flex justify-between text-sm mb-1">
                  <span className="text-gray-500">Shipping</span>
                  <span>{detail.shipping === 0 ? 'Free' : `EGP ${detail.shipping}`}</span>
                </div>
                <div className="flex justify-between font-bold text-base border-t border-[#E8DDD0] dark:border-[#2A1F14] pt-2 mt-2">
                  <span>Total</span>
                  <span className="text-[#B8935A]">EGP {detail.total?.toLocaleString()}</span>
                </div>
              </div>

              <div>
                <div className="text-xs font-semibold text-gray-400 uppercase mb-2">Update Status</div>
                <div className="flex gap-2 flex-wrap">
                  {STATUS_OPTIONS.map(s => (
                    <button key={s} onClick={() => updateStatus(detail._id, s)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize transition-colors ${
                        detail.status === s
                          ? 'bg-[#B8935A] text-white'
                          : 'bg-[#F2EDE6] dark:bg-white/10 text-gray-600 dark:text-gray-300 hover:bg-[#E8DDD0]'
                      }`}>
                      {s.replace('_', ' ')}
                    </button>
                  ))}
                </div>
                {detail.paymentStatus === 'paid' && (
                  <button
                    onClick={() => refundOrder(detail._id)}
                    className="mt-3 px-4 py-2 rounded-lg text-xs font-semibold bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 border border-red-200 dark:border-red-800 hover:bg-red-100 transition-colors"
                  >
                    Mark as Refunded
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
