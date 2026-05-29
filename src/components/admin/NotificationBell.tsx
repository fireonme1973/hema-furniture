'use client';
// src/components/admin/NotificationBell.tsx
// Admin bell: three tabs — Pending Orders, Live Status Changes, Low Stock alerts.
import { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useOrderNotifications } from '@/hooks/useOrderNotifications';
import { useOrderEvents }         from '@/hooks/useOrderEvents';
import type { AdminNotification } from '@/lib/notificationEmitter';

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const s = Math.floor(diff / 1000);
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function StockBar({ stock, threshold }: { stock: number; threshold: number }) {
  const pct   = threshold > 0 ? Math.min(100, Math.round((stock / threshold) * 100)) : 0;
  const color = stock === 0 ? 'bg-red-500' : stock <= 2 ? 'bg-orange-500' : 'bg-yellow-500';
  return (
    <div className="mt-1 h-1 w-full bg-white/10 rounded-full overflow-hidden">
      <div className={`h-full rounded-full transition-all ${color}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

const STATUS_META: Record<string, { label: string; color: string; bg: string; icon: string }> = {
  pending:          { label: 'Pending',         color: '#D97706', bg: '#FEF3C720', icon: '⏳' },
  confirmed:        { label: 'Confirmed',        color: '#2563EB', bg: '#DBEAFE20', icon: '✅' },
  processing:       { label: 'Processing',       color: '#7C3AED', bg: '#EDE9FE20', icon: '⚙️' },
  shipped:          { label: 'Shipped',          color: '#4F46E5', bg: '#E0E7FF20', icon: '📦' },
  out_for_delivery: { label: 'Out for Delivery', color: '#0284C7', bg: '#E0F2FE20', icon: '🚚' },
  delivered:        { label: 'Delivered',        color: '#16A34A', bg: '#DCFCE720', icon: '🎉' },
  cancelled:        { label: 'Cancelled',        color: '#DC2626', bg: '#FEE2E220', icon: '✗'  },
  refunded:         { label: 'Refunded',         color: '#9D174D', bg: '#FCE7F320', icon: '↩️' },
};

const LS_KEY     = 'hema_notif_seen_orders';
const LS_STK_KEY = 'hema_notif_seen_stock';

export default function NotificationBell() {
  const { data, isLoading, refresh } = useOrderNotifications(30_000);

  const [open,       setOpen]       = useState(false);
  const [tab,        setTab]        = useState<'orders' | 'changes' | 'stock'>('orders');
  const [unseenOrds, setUnseenOrds] = useState(0);
  const [unseenStk,  setUnseenStk]  = useState(0);
  const [unseenChg,  setUnseenChg]  = useState(0);
  const panelRef  = useRef<HTMLDivElement>(null);
  const prevOrds  = useRef<number>(0);

  // SSE hook for real-time status changes
  const handleSSENotification = useCallback((n: AdminNotification) => {
    if (open && tab === 'changes') return; // already visible
    setUnseenChg(prev => prev + 1);

    // Bell wiggle
    const bell = document.getElementById('admin-bell-icon');
    bell?.classList.add('animate-wiggle');
    setTimeout(() => bell?.classList.remove('animate-wiggle'), 700);

    // Browser notification
    if ('Notification' in window && Notification.permission === 'granted') {
      const title = n.type === 'new_order'
        ? `🛒 New Order: ${n.orderNumber}`
        : `🔄 ${n.orderNumber}: ${n.prevStatus} → ${n.status}`;
      new Notification(title, {
        body: `${n.customerName || 'Guest'}${n.total ? ` · EGP ${n.total.toLocaleString()}` : ''}`,
        icon: '/favicon.ico',
      });
    }
  }, [open, tab]);

  const { connectionState, notifications: sseNotifs, clearNotifications } = useOrderEvents({
    onNotification: handleSSENotification,
    maxHistory: 30,
  });

  // Polling-based unseen count logic
  useEffect(() => {
    if (!data) return;
    const seenOrds = parseInt(localStorage.getItem(LS_KEY) ?? '0', 10);
    setUnseenOrds(Math.max(0, data.pendingCount - seenOrds));

    const seenStk = parseInt(localStorage.getItem(LS_STK_KEY) ?? '0', 10);
    setUnseenStk(Math.max(0, (data.stockAlerts?.count ?? 0) - seenStk));

    // Bell wiggle on new pending order (polling fallback)
    if (data.pendingCount > prevOrds.current && prevOrds.current > 0) {
      const bell = document.getElementById('admin-bell-icon');
      bell?.classList.add('animate-wiggle');
      setTimeout(() => bell?.classList.remove('animate-wiggle'), 700);
    }
    prevOrds.current = data.pendingCount;
  }, [data]);

  // Request browser notification permission once
  useEffect(() => {
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission();
    }
  }, []);

  // Close on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const markSeen = useCallback((activeTab: 'orders' | 'changes' | 'stock') => {
    if (!data) return;
    if (activeTab === 'orders') {
      localStorage.setItem(LS_KEY, String(data.pendingCount));
      setUnseenOrds(0);
    } else if (activeTab === 'stock') {
      localStorage.setItem(LS_STK_KEY, String(data.stockAlerts?.count ?? 0));
      setUnseenStk(0);
    } else {
      setUnseenChg(0);
    }
  }, [data]);

  const handleOpen = () => {
    const next = !open;
    setOpen(next);
    if (next) setTimeout(() => markSeen(tab), 300);
  };

  const handleTabChange = (t: 'orders' | 'changes' | 'stock') => {
    setTab(t);
    setTimeout(() => markSeen(t), 100);
  };

  const totalUnseen = unseenOrds + unseenStk + unseenChg;
  const ordCount  = data?.pendingCount ?? 0;
  const stkCount  = data?.stockAlerts?.count ?? 0;
  const threshold = data?.stockAlerts?.threshold ?? 5;

  const isLive = connectionState === 'connected';

  return (
    <div className="relative" ref={panelRef}>
      {/* Bell button */}
      <button
        onClick={handleOpen}
        className="relative p-2 rounded-lg text-[#8A7868] hover:text-[#FAF8F5] hover:bg-white/8 transition-colors"
        title={`${ordCount} pending · ${sseNotifs.length} live changes · ${stkCount} low stock`}
      >
        <svg
          id="admin-bell-icon"
          className="w-5 h-5"
          fill="none" viewBox="0 0 24 24"
          stroke="currentColor" strokeWidth={1.8}
        >
          <path strokeLinecap="round" strokeLinejoin="round"
            d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
        </svg>

        {/* Live dot */}
        {isLive && (
          <span className="absolute -bottom-0.5 -right-0.5 flex h-2 w-2">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-60" />
            <span className="relative inline-flex rounded-full h-2 w-2 bg-green-500" />
          </span>
        )}

        {/* Pulsing badge — unseen */}
        {totalUnseen > 0 && (
          <span className="absolute -top-0.5 -right-0.5 flex h-4 w-4 items-center justify-center">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-60" />
            <span className="relative inline-flex rounded-full h-4 w-4 bg-red-500 text-white text-[9px] font-bold items-center justify-center">
              {totalUnseen > 9 ? '9+' : totalUnseen}
            </span>
          </span>
        )}
        {/* Static badge */}
        {totalUnseen === 0 && (ordCount + stkCount + sseNotifs.length) > 0 && (
          <span className="absolute -top-0.5 -right-0.5 inline-flex h-3.5 w-3.5 items-center justify-center rounded-full bg-[#B8935A] text-white text-[8px] font-bold">
            {(ordCount + stkCount + sseNotifs.length) > 9 ? '9+' : (ordCount + stkCount + sseNotifs.length)}
          </span>
        )}
      </button>

      {/* Dropdown panel */}
      {open && (
        <div className="absolute right-0 top-full mt-2 w-80 bg-[#1A1208] border border-[#2A1F14] rounded-xl shadow-2xl z-50 overflow-hidden">

          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-[#2A1F14]">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-[#FAF8F5]">Notifications</span>
              <span className={`flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded-full ${
                isLive ? 'bg-green-500/20 text-green-400' : 'bg-gray-500/20 text-gray-400'
              }`}>
                <span className={`inline-block w-1.5 h-1.5 rounded-full ${isLive ? 'bg-green-400' : 'bg-gray-500'}`} />
                {isLive ? 'Live' : connectionState}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {isLoading && (
                <span className="inline-block w-3 h-3 border border-[#B8935A] border-t-transparent rounded-full animate-spin" />
              )}
              <button
                onClick={() => refresh()}
                className="text-[#5A4A3A] hover:text-[#B8935A] transition-colors"
                title="Refresh"
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h5M20 20v-5h-5M4 9a9 9 0 0115-6.7M20 15a9 9 0 01-15 6.7" />
                </svg>
              </button>
            </div>
          </div>

          {/* Tabs */}
          <div className="flex border-b border-[#2A1F14]">
            {/* Orders tab */}
            <button
              onClick={() => handleTabChange('orders')}
              className={`flex-1 flex items-center justify-center gap-1 py-2.5 text-xs font-medium transition-colors border-b-2 ${
                tab === 'orders'
                  ? 'text-[#D4B07A] border-[#B8935A]'
                  : 'text-[#5A4A3A] border-transparent hover:text-[#8A7868]'
              }`}
            >
              🧾
              {ordCount > 0 && (
                <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                  unseenOrds > 0 ? 'bg-red-500 text-white' : 'bg-[#2A1F14] text-[#B8935A]'
                }`}>{ordCount}</span>
              )}
            </button>

            {/* Status Changes tab */}
            <button
              onClick={() => handleTabChange('changes')}
              className={`flex-1 flex items-center justify-center gap-1 py-2.5 text-xs font-medium transition-colors border-b-2 ${
                tab === 'changes'
                  ? 'text-[#D4B07A] border-[#B8935A]'
                  : 'text-[#5A4A3A] border-transparent hover:text-[#8A7868]'
              }`}
            >
              📡
              {sseNotifs.length > 0 && (
                <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                  unseenChg > 0 ? 'bg-green-500 text-white' : 'bg-[#2A1F14] text-[#B8935A]'
                }`}>{sseNotifs.length > 9 ? '9+' : sseNotifs.length}</span>
              )}
            </button>

            {/* Stock tab */}
            <button
              onClick={() => handleTabChange('stock')}
              className={`flex-1 flex items-center justify-center gap-1 py-2.5 text-xs font-medium transition-colors border-b-2 ${
                tab === 'stock'
                  ? 'text-[#D4B07A] border-[#B8935A]'
                  : 'text-[#5A4A3A] border-transparent hover:text-[#8A7868]'
              }`}
            >
              ⚠️
              {stkCount > 0 && (
                <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                  unseenStk > 0 ? 'bg-orange-500 text-white' : 'bg-[#2A1F14] text-[#B8935A]'
                }`}>{stkCount}</span>
              )}
            </button>
          </div>

          {/* Tab content */}
          <div className="max-h-72 overflow-y-auto">

            {/* ── Orders tab ── */}
            {tab === 'orders' && (
              <>
                {!data && isLoading && (
                  <div className="py-8 text-center text-xs text-[#5A4A3A]">Loading…</div>
                )}
                {data && data.latestOrders.length === 0 && (
                  <div className="py-8 text-center">
                    <div className="text-2xl mb-2">✅</div>
                    <p className="text-xs text-[#5A4A3A]">No pending orders</p>
                  </div>
                )}
                {data?.latestOrders.map(o => (
                  <Link
                    key={o._id}
                    href={`/admin/orders?highlight=${o._id}`}
                    onClick={() => setOpen(false)}
                    className="flex items-start gap-3 px-4 py-3 border-b border-[#1F1408] hover:bg-white/4 transition-colors"
                  >
                    <span className="mt-0.5 text-base flex-shrink-0">🧾</span>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-[#D4B07A] font-mono">{o.orderNumber}</span>
                        <span className="text-[10px] text-[#5A4A3A] flex-shrink-0">{timeAgo(o.createdAt)}</span>
                      </div>
                      <div className="text-xs text-[#8A7868] truncate mt-0.5">{o.customer || 'Guest'}</div>
                      <div className="text-xs font-semibold text-[#B8935A] mt-0.5">EGP {o.total.toLocaleString()}</div>
                    </div>
                  </Link>
                ))}
              </>
            )}

            {/* ── Status Changes tab (SSE) ── */}
            {tab === 'changes' && (
              <>
                {sseNotifs.length === 0 ? (
                  <div className="py-8 text-center">
                    <div className="text-2xl mb-2">📡</div>
                    <p className="text-xs text-[#5A4A3A]">
                      {isLive ? 'Listening for changes…' : 'Connecting…'}
                    </p>
                    <p className="text-[10px] text-[#3A2A1A] mt-1">Updates appear instantly</p>
                  </div>
                ) : (
                  sseNotifs.map(n => {
                    const prevMeta = n.prevStatus ? STATUS_META[n.prevStatus] : null;
                    const nextMeta = n.status ? STATUS_META[n.status] : null;
                    return (
                      <Link
                        key={n.id}
                        href={`/admin/orders?highlight=${n.orderId}`}
                        onClick={() => setOpen(false)}
                        className="flex items-start gap-3 px-4 py-3 border-b border-[#1F1408] hover:bg-white/4 transition-colors"
                      >
                        <span className="mt-0.5 text-base flex-shrink-0">
                          {n.type === 'new_order' ? '🛒' : (nextMeta?.icon ?? '🔄')}
                        </span>
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold text-[#D4B07A] font-mono">{n.orderNumber}</span>
                            <span className="text-[10px] text-[#5A4A3A] flex-shrink-0">{timeAgo(n.timestamp)}</span>
                          </div>
                          {n.type === 'status_change' && prevMeta && nextMeta ? (
                            <div className="flex items-center gap-1 mt-0.5 flex-wrap">
                              <span className="text-[10px] font-semibold" style={{ color: prevMeta.color }}>{prevMeta.label}</span>
                              <span className="text-[#5A4A3A] text-[10px]">→</span>
                              <span className="text-[10px] font-semibold" style={{ color: nextMeta.color }}>{nextMeta.label}</span>
                            </div>
                          ) : (
                            <div className="text-[10px] text-green-400 mt-0.5 font-semibold">New Order</div>
                          )}
                          <div className="text-xs text-[#8A7868] truncate mt-0.5">{n.customerName || 'Guest'}</div>
                        </div>
                      </Link>
                    );
                  })
                )}
              </>
            )}

            {/* ── Stock alerts tab ── */}
            {tab === 'stock' && (
              <>
                {!data && isLoading && (
                  <div className="py-8 text-center text-xs text-[#5A4A3A]">Loading…</div>
                )}
                {data && data.stockAlerts.products.length === 0 && (
                  <div className="py-8 text-center">
                    <div className="text-2xl mb-2">✅</div>
                    <p className="text-xs text-[#5A4A3A]">All products well-stocked</p>
                    <p className="text-[10px] text-[#3A2A1A] mt-1">Threshold: ≤ {threshold} units</p>
                  </div>
                )}
                {data?.stockAlerts.products.map(p => (
                  <Link
                    key={p.id}
                    href={`/admin/products?search=${encodeURIComponent(p.nameEn)}`}
                    onClick={() => setOpen(false)}
                    className="flex items-center gap-3 px-4 py-3 border-b border-[#1F1408] hover:bg-white/4 transition-colors"
                  >
                    <div className="w-9 h-9 rounded-md overflow-hidden bg-[#120D06] flex-shrink-0 border border-[#2A1F14]">
                      {p.image ? (
                        <Image src={p.image} alt={p.nameEn} width={36} height={36} className="w-full h-full object-cover" />
                      ) : (
                        <div className="w-full h-full flex items-center justify-center text-[#3A2A1A] text-base">📦</div>
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[#FAF8F5] truncate">{p.nameEn}</span>
                        <span className={`text-[10px] font-bold flex-shrink-0 ${
                          p.stock === 0 ? 'text-red-400' : p.stock <= 2 ? 'text-orange-400' : 'text-yellow-400'
                        }`}>
                          {p.stock === 0 ? 'OUT' : `${p.stock} left`}
                        </span>
                      </div>
                      <StockBar stock={p.stock} threshold={threshold} />
                    </div>
                  </Link>
                ))}
              </>
            )}
          </div>

          {/* Footer */}
          <div className="px-4 py-2.5 border-t border-[#2A1F14] flex items-center justify-between">
            {tab === 'orders' ? (
              <>
                <Link href="/admin/orders" onClick={() => setOpen(false)}
                  className="text-xs text-[#B8935A] hover:text-[#D4B07A] transition-colors font-medium">
                  View all orders →
                </Link>
                {data && data.newTodayCount > 0 && (
                  <span className="text-[10px] text-[#5A4A3A]">{data.newTodayCount} new today</span>
                )}
              </>
            ) : tab === 'changes' ? (
              <>
                <Link href="/admin/orders/tracking" onClick={() => setOpen(false)}
                  className="text-xs text-[#B8935A] hover:text-[#D4B07A] transition-colors font-medium">
                  Open Live Tracking →
                </Link>
                {sseNotifs.length > 0 && (
                  <button onClick={clearNotifications}
                    className="text-[10px] text-[#5A4A3A] hover:text-red-400 transition-colors">
                    Clear
                  </button>
                )}
              </>
            ) : (
              <>
                <Link href="/admin/products" onClick={() => setOpen(false)}
                  className="text-xs text-[#B8935A] hover:text-[#D4B07A] transition-colors font-medium">
                  Manage products →
                </Link>
                <span className="text-[10px] text-[#5A4A3A]">threshold: ≤{threshold} units</span>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
