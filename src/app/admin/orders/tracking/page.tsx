'use client';
// src/app/admin/orders/tracking/page.tsx
// Real-time order status tracking dashboard for admins.
import { useState, useEffect, useRef, useCallback } from 'react';
import Link from 'next/link';
import { useOrderEvents } from '@/hooks/useOrderEvents';
import type { AdminNotification } from '@/lib/notificationEmitter';
import type { OrderStatus } from '@/types';

const STATUS_META: Record<string, { label: string; color: string; bg: string; icon: string }> = {
  pending:          { label: 'Pending',          color: '#D97706', bg: '#FEF3C7', icon: '⏳' },
  confirmed:        { label: 'Confirmed',         color: '#2563EB', bg: '#DBEAFE', icon: '✅' },
  processing:       { label: 'Processing',        color: '#7C3AED', bg: '#EDE9FE', icon: '⚙️' },
  shipped:          { label: 'Shipped',           color: '#4F46E5', bg: '#E0E7FF', icon: '📦' },
  out_for_delivery: { label: 'Out for Delivery',  color: '#0284C7', bg: '#E0F2FE', icon: '🚚' },
  delivered:        { label: 'Delivered',         color: '#16A34A', bg: '#DCFCE7', icon: '🎉' },
  cancelled:        { label: 'Cancelled',         color: '#DC2626', bg: '#FEE2E2', icon: '✗'  },
  refunded:         { label: 'Refunded',          color: '#9D174D', bg: '#FCE7F3', icon: '↩️' },
  new_order:        { label: 'New Order',         color: '#B8935A', bg: '#FEF3C7', icon: '🛒' },
};

function timeAgo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const s = Math.floor(diff / 1000);
  if (s < 10)  return 'just now';
  if (s < 60)  return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60)  return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24)  return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function ConnectionDot({ state }: { state: string }) {
  const colors: Record<string, string> = {
    connected:    'bg-green-500',
    connecting:   'bg-amber-400',
    disconnected: 'bg-gray-400',
    error:        'bg-red-500',
  };
  const labels: Record<string, string> = {
    connected:    'Live',
    connecting:   'Connecting…',
    disconnected: 'Disconnected',
    error:        'Reconnecting…',
  };
  return (
    <span className="flex items-center gap-1.5">
      <span className={`relative flex h-2.5 w-2.5`}>
        {state === 'connected' && (
          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-60" />
        )}
        <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${colors[state] ?? 'bg-gray-400'}`} />
      </span>
      <span className="text-xs font-medium" style={{ color: state === 'connected' ? '#16A34A' : '#9CA3AF' }}>
        {labels[state] ?? state}
      </span>
    </span>
  );
}

interface NotifCardProps {
  n: AdminNotification;
  isNew: boolean;
}

function NotifCard({ n, isNew }: NotifCardProps) {
  const meta = STATUS_META[n.type === 'new_order' ? 'new_order' : (n.status ?? 'pending')];
  const prevMeta = n.prevStatus ? STATUS_META[n.prevStatus] : null;

  return (
    <div
      className={`flex items-start gap-4 p-4 rounded-xl border transition-all duration-500 ${
        isNew
          ? 'border-[#B8935A]/40 bg-[#B8935A]/6 shadow-md'
          : 'border-[#E8DDD0] dark:border-[#2A1F14] bg-white dark:bg-[#1A1208]/60'
      }`}
    >
      {/* Icon */}
      <div
        className="w-10 h-10 rounded-full flex items-center justify-center text-lg flex-shrink-0 font-bold"
        style={{ background: meta.bg, color: meta.color }}
      >
        {meta.icon}
      </div>

      {/* Content */}
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-bold text-[#1A1208] dark:text-[#F0EBE2] font-mono">
              {n.orderNumber}
            </span>
            {n.type === 'status_change' && prevMeta ? (
              <span className="flex items-center gap-1 text-xs">
                <span
                  className="px-2 py-0.5 rounded-full font-semibold"
                  style={{ background: prevMeta.bg, color: prevMeta.color }}
                >
                  {prevMeta.label}
                </span>
                <span className="text-gray-400">→</span>
                <span
                  className="px-2 py-0.5 rounded-full font-semibold"
                  style={{ background: meta.bg, color: meta.color }}
                >
                  {meta.label}
                </span>
              </span>
            ) : (
              <span
                className="px-2 py-0.5 rounded-full text-xs font-semibold"
                style={{ background: meta.bg, color: meta.color }}
              >
                {n.type === 'new_order' ? 'New Order' : meta.label}
              </span>
            )}
          </div>
          <span className="text-xs text-gray-400 flex-shrink-0">{timeAgo(n.timestamp)}</span>
        </div>

        <div className="mt-1 flex items-center gap-3 flex-wrap">
          <span className="text-sm text-gray-500 dark:text-[#8A7868] truncate">
            {n.customerName || 'Guest'}
          </span>
          {n.total != null && (
            <span className="text-sm font-semibold" style={{ color: '#B8935A' }}>
              EGP {n.total.toLocaleString()}
            </span>
          )}
        </div>
      </div>

      {/* Action */}
      <Link
        href={`/admin/orders?highlight=${n.orderId}`}
        className="flex-shrink-0 text-xs px-3 py-1.5 rounded-lg border border-[#E8DDD0] dark:border-[#2A1F14] text-[#B8935A] hover:bg-[#B8935A] hover:text-white transition-colors font-medium"
      >
        View
      </Link>
    </div>
  );
}

function StatusCounter({ status, count, icon }: { status: string; count: number; icon: string }) {
  const meta = STATUS_META[status] ?? { label: status, color: '#666', bg: '#f3f3f3' };
  return (
    <div className="flex flex-col items-center justify-center p-3 rounded-xl border border-[#E8DDD0] dark:border-[#2A1F14] bg-white dark:bg-[#1A1208]/60 min-w-[90px]">
      <span className="text-2xl mb-1">{icon}</span>
      <span className="text-xl font-bold font-serif" style={{ color: meta.color }}>{count}</span>
      <span className="text-[10px] text-gray-400 text-center font-medium mt-0.5 uppercase tracking-wide">{meta.label}</span>
    </div>
  );
}

export default function OrderTrackingPage() {
  const [newIds, setNewIds] = useState<Set<string>>(new Set());
  const [statusCounts, setStatusCounts] = useState<Partial<Record<string, number>>>({});
  const feedRef  = useRef<HTMLDivElement>(null);
  const audioRef = useRef<AudioContext | null>(null);

  const playChime = useCallback(() => {
    try {
      if (!audioRef.current) {
        audioRef.current = new AudioContext();
      }
      const ctx = audioRef.current;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(660, ctx.currentTime + 0.3);
      gain.gain.setValueAtTime(0.15, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.5);
    } catch { /* ignore audio errors */ }
  }, []);

  const handleNotification = useCallback((n: AdminNotification) => {
    // Mark as new for 4 seconds
    setNewIds(prev => new Set(prev).add(n.id));
    setTimeout(() => setNewIds(prev => { const s = new Set(prev); s.delete(n.id); return s; }), 4000);

    // Update status counters
    if (n.type === 'status_change' && n.status) {
      setStatusCounts(prev => ({
        ...prev,
        [n.status!]: (prev[n.status!] ?? 0) + 1,
      }));
    } else if (n.type === 'new_order') {
      setStatusCounts(prev => ({ ...prev, new_order: (prev.new_order ?? 0) + 1 }));
    }

    // Play chime
    playChime();

    // Scroll feed to top
    feedRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [playChime]);

  const { connectionState, notifications, clearNotifications } = useOrderEvents({
    onNotification: handleNotification,
    maxHistory: 100,
  });

  // Browser notification permission
  useEffect(() => {
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission();
    }
  }, []);

  const totalEvents = notifications.length;
  const newOrdersCount   = notifications.filter(n => n.type === 'new_order').length;
  const statusChangesCount = notifications.filter(n => n.type === 'status_change').length;

  return (
    <div className="max-w-4xl mx-auto">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <div>
          <div className="flex items-center gap-3 mb-1">
            <h1 className="text-4xl font-serif text-[#1A1208] dark:text-[#F0EBE2]">Live Order Tracking</h1>
            <ConnectionDot state={connectionState} />
          </div>
          <p className="text-sm text-gray-500 dark:text-[#8A7868]">
            Real-time feed of order status changes — updates instantly when any order moves.
          </p>
        </div>
        <Link
          href="/admin/orders"
          className="text-sm px-4 py-2 rounded-lg border border-[#E8DDD0] dark:border-[#2A1F14] text-[#B8935A] hover:bg-[#B8935A] hover:text-white transition-colors font-medium"
        >
          ← All Orders
        </Link>
      </div>

      {/* Stats bar */}
      <div className="flex flex-wrap gap-3 mb-6">
        <div className="flex flex-col items-center justify-center p-3 rounded-xl border border-[#B8935A]/30 bg-[#B8935A]/8 min-w-[90px]">
          <span className="text-2xl mb-1">📡</span>
          <span className="text-xl font-bold font-serif text-[#B8935A]">{totalEvents}</span>
          <span className="text-[10px] text-[#B8935A]/70 text-center font-medium mt-0.5 uppercase tracking-wide">Total Events</span>
        </div>
        <StatusCounter status="new_order"  count={newOrdersCount}     icon="🛒" />
        <StatusCounter status="processing" count={statusChangesCount} icon="🔄" />
        {Object.entries(statusCounts)
          .filter(([s]) => s !== 'new_order')
          .sort((a, b) => b[1] - a[1])
          .slice(0, 4)
          .map(([s, c]) => (
            <StatusCounter key={s} status={s} count={c} icon={STATUS_META[s]?.icon ?? '📋'} />
          ))
        }
      </div>

      {/* Feed */}
      <div className="bg-white/60 dark:bg-[#0A0604]/60 backdrop-blur rounded-2xl border border-[#E8DDD0] dark:border-[#2A1F14] overflow-hidden">
        {/* Feed header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[#E8DDD0] dark:border-[#2A1F14] bg-white/40 dark:bg-[#1A1208]/40">
          <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-[#1A1208] dark:text-[#F0EBE2]">Activity Feed</span>
            {notifications.length > 0 && (
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#B8935A]/15 text-[#B8935A]">
                {notifications.length}
              </span>
            )}
          </div>
          {notifications.length > 0 && (
            <button
              onClick={clearNotifications}
              className="text-xs text-gray-400 hover:text-red-500 transition-colors font-medium"
            >
              Clear all
            </button>
          )}
        </div>

        {/* Events list */}
        <div
          ref={feedRef}
          className="divide-y divide-[#F0EBE2] dark:divide-[#2A1F14] max-h-[560px] overflow-y-auto"
        >
          {notifications.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-20 text-center px-8">
              <div className="text-5xl mb-4">📡</div>
              <h3 className="text-base font-semibold text-[#1A1208] dark:text-[#F0EBE2] mb-2">
                Listening for order events…
              </h3>
              <p className="text-sm text-gray-400 max-w-xs">
                This page will update instantly when any order is placed or its status changes.
              </p>
              {connectionState !== 'connected' && (
                <p className="text-xs text-amber-500 mt-3 font-medium">
                  ⚠ Waiting for connection — events will appear once connected.
                </p>
              )}
            </div>
          ) : (
            <div className="p-4 space-y-3">
              {notifications.map(n => (
                <NotifCard key={n.id} n={n} isNew={newIds.has(n.id)} />
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Guide */}
      <div className="mt-4 p-4 rounded-xl border border-[#E8DDD0] dark:border-[#2A1F14] bg-white/40 dark:bg-[#1A1208]/40">
        <h4 className="text-xs font-semibold text-gray-500 dark:text-[#5A4A3A] mb-2 uppercase tracking-wide">Status Flow</h4>
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-gray-400">
          {['pending','confirmed','processing','shipped','out_for_delivery','delivered'].map((s, i, arr) => {
            const m = STATUS_META[s];
            return (
              <span key={s} className="flex items-center gap-1.5">
                <span className="px-2 py-0.5 rounded-full font-semibold" style={{ background: m.bg, color: m.color }}>
                  {m.icon} {m.label}
                </span>
                {i < arr.length - 1 && <span className="text-gray-300">→</span>}
              </span>
            );
          })}
          <span className="text-gray-300 mx-1">|</span>
          {['cancelled','refunded'].map(s => {
            const m = STATUS_META[s];
            return (
              <span key={s} className="px-2 py-0.5 rounded-full font-semibold" style={{ background: m.bg, color: m.color }}>
                {m.icon} {m.label}
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
}
