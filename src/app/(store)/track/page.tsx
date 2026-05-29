'use client';
// /track — Public customer-facing order search page.
// Works for both guests (by guestEmail) and registered customers (by account email).
import { useState, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

const STEPS = [
  { key: 'pending',          icon: '⏳', label: 'Order Placed' },
  { key: 'confirmed',        icon: '✅', label: 'Confirmed' },
  { key: 'processing',       icon: '⚙️', label: 'Processing' },
  { key: 'shipped',          icon: '📦', label: 'Shipped' },
  { key: 'out_for_delivery', icon: '🚚', label: 'On its way' },
  { key: 'delivered',        icon: '🎉', label: 'Delivered' },
];

const STATUS_IDX: Record<string, number> = Object.fromEntries(STEPS.map((s, i) => [s.key, i]));

function timeAgo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const s = Math.floor(diff / 1000);
  if (s < 60)  return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60)  return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24)  return `${h}h ago`;
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

interface TrackResult {
  orderNumber:    string;
  status:         string;
  paymentStatus?: string;
  total:          number;
  createdAt:      string;
  statusHistory?: { status: string; note?: string; timestamp: string }[];
  estimatedDelivery?: string;
  trackingNumber?: string;
  trackingUrl?:   string;
}

export default function TrackOrderPage() {
  const router = useRouter();
  const [orderNumber, setOrderNumber] = useState('');
  const [email,       setEmail]       = useState('');
  const [loading,     setLoading]     = useState(false);
  const [result,      setResult]      = useState<TrackResult | null>(null);
  const [errorMsg,    setErrorMsg]    = useState('');
  const resultRef = useRef<HTMLDivElement>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setResult(null);
    setErrorMsg('');

    try {
      const res = await fetch('/api/v1/orders/track', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ orderNumber: orderNumber.trim().toUpperCase(), email: email.trim().toLowerCase() }),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        setErrorMsg(json.error?.message ?? 'No order found with that order number and email address.');
      } else {
        setResult(json.data.order);
        setTimeout(() => resultRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
      }
    } catch {
      setErrorMsg('Something went wrong. Please check your connection and try again.');
    } finally {
      setLoading(false);
    }
  };

  const idx        = result ? (STATUS_IDX[result.status] ?? -1) : -1;
  const isCancelled = result?.status === 'cancelled' || result?.status === 'refunded';

  return (
    <div className="min-h-screen bg-[#FAF8F5] dark:bg-[#0E0904]">
      {/* Hero */}
      <div className="bg-gradient-to-r from-[#190F07] to-[#3A2010] py-16 px-6">
        <div className="max-w-xl mx-auto text-center">
          <div className="text-4xl mb-3">📦</div>
          <h1 className="font-serif text-4xl text-[#FAF8F5] mb-2">Track Your Order</h1>
          <p className="text-[#C8B898] text-sm">Enter your order number and email to see real-time delivery status.</p>
        </div>
      </div>

      <div className="max-w-xl mx-auto px-6 py-10">
        {/* Search form */}
        <form
          onSubmit={handleSubmit}
          className="bg-white dark:bg-[#1A1208] border border-[#E8DDD0] dark:border-[#2A1F14] rounded-2xl p-6 mb-6 shadow-sm"
        >
          <div className="space-y-4">
            <div>
              <label className="block text-xs font-semibold text-[#5A4A3A] dark:text-[#8A7868] mb-1.5 uppercase tracking-wide">
                Order Number
              </label>
              <input
                type="text"
                value={orderNumber}
                onChange={e => setOrderNumber(e.target.value)}
                placeholder="HEM-2025-00042"
                required
                pattern="HEM-\d{4}-\d{5}"
                className="w-full px-4 py-3 rounded-xl border border-[#E8DDD0] dark:border-[#2A1F14] bg-[#FAF8F5] dark:bg-[#0E0904] text-[#1A1208] dark:text-[#F0EBE2] font-mono text-sm placeholder-gray-300 focus:outline-none focus:ring-2 focus:ring-[#B8935A]/40 focus:border-[#B8935A] transition-colors"
              />
              <p className="text-[10px] text-gray-400 mt-1">Found in your confirmation email (format: HEM-YYYY-NNNNN)</p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#5A4A3A] dark:text-[#8A7868] mb-1.5 uppercase tracking-wide">
                Email Address
              </label>
              <input
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                placeholder="you@example.com"
                required
                className="w-full px-4 py-3 rounded-xl border border-[#E8DDD0] dark:border-[#2A1F14] bg-[#FAF8F5] dark:bg-[#0E0904] text-[#1A1208] dark:text-[#F0EBE2] text-sm placeholder-gray-300 focus:outline-none focus:ring-2 focus:ring-[#B8935A]/40 focus:border-[#B8935A] transition-colors"
              />
              <p className="text-[10px] text-gray-400 mt-1">The email you used when placing the order</p>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3.5 rounded-xl bg-[#B8935A] hover:bg-[#A07848] disabled:opacity-60 text-white font-semibold text-sm transition-colors flex items-center justify-center gap-2"
            >
              {loading ? (
                <>
                  <span className="w-4 h-4 border-2 border-white/40 border-t-white rounded-full animate-spin" />
                  Searching…
                </>
              ) : (
                <>🔍 Track Order</>
              )}
            </button>
          </div>

          {errorMsg && (
            <div className="mt-4 p-3.5 rounded-xl bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 flex items-start gap-2">
              <span className="text-base flex-shrink-0">⚠️</span>
              <p className="text-sm text-red-700 dark:text-red-300">{errorMsg}</p>
            </div>
          )}
        </form>

        {/* Result */}
        {result && (
          <div ref={resultRef} className="space-y-4">
            {/* Order header */}
            <div className="bg-white dark:bg-[#1A1208] border border-[#E8DDD0] dark:border-[#2A1F14] rounded-2xl p-5 flex items-center justify-between flex-wrap gap-3">
              <div>
                <div className="text-xs text-gray-400 uppercase tracking-wide font-medium mb-0.5">Order Number</div>
                <div className="font-mono font-bold text-[#1A1208] dark:text-[#F0EBE2]">{result.orderNumber}</div>
                <div className="text-xs text-gray-400 mt-0.5">Placed {timeAgo(result.createdAt)}</div>
              </div>
              <div className="text-right">
                <div className="text-xs text-gray-400 uppercase tracking-wide font-medium mb-0.5">Total</div>
                <div className="font-serif text-xl font-bold text-[#B8935A]">EGP {result.total.toLocaleString()}</div>
                {result.paymentStatus && (
                  <div className={`text-[10px] font-semibold mt-0.5 uppercase tracking-wide ${
                    result.paymentStatus === 'paid' ? 'text-green-500' : 'text-amber-500'
                  }`}>
                    {result.paymentStatus}
                  </div>
                )}
              </div>
            </div>

            {/* Status */}
            {isCancelled ? (
              <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-2xl p-6 text-center">
                <div className="text-4xl mb-2">{result.status === 'refunded' ? '↩️' : '❌'}</div>
                <div className="font-serif text-xl text-red-700 dark:text-red-300 capitalize">
                  Order {result.status}
                </div>
                {result.statusHistory?.[result.statusHistory.length - 1]?.note && (
                  <p className="text-sm text-red-500/80 mt-1">
                    {result.statusHistory[result.statusHistory.length - 1].note}
                  </p>
                )}
              </div>
            ) : (
              <div className="bg-white dark:bg-[#1A1208] border border-[#E8DDD0] dark:border-[#2A1F14] rounded-2xl p-6">
                {/* Progress bar */}
                <div className="relative mb-8">
                  <div className="absolute top-5 left-0 right-0 h-1 bg-[#E8DDD0] dark:bg-[#2A1F14]">
                    <div
                      className="h-full bg-[#B8935A] transition-all duration-700 rounded-full"
                      style={{ width: idx >= 0 ? `${(idx / (STEPS.length - 1)) * 100}%` : '0%' }}
                    />
                  </div>
                  <div className="relative flex justify-between">
                    {STEPS.map((step, i) => {
                      const done    = i < idx;
                      const current = i === idx;
                      return (
                        <div key={step.key} className="flex flex-col items-center gap-1">
                          <div className={[
                            'w-10 h-10 rounded-full flex items-center justify-center text-sm border-2 z-10 transition-all bg-white dark:bg-[#1A1208]',
                            done    ? 'border-[#B8935A] bg-[#B8935A] text-white' : '',
                            current ? 'border-[#B8935A] text-[#B8935A]'         : '',
                            !done && !current ? 'border-[#E8DDD0] dark:border-[#2A1F14] text-gray-300' : '',
                          ].filter(Boolean).join(' ')}>
                            {done ? '✓' : step.icon}
                          </div>
                          <div className={[
                            'text-[9px] text-center max-w-[52px] leading-tight hidden sm:block font-medium',
                            current ? 'text-[#B8935A]' : done ? 'text-gray-400' : 'text-gray-300 dark:text-[#3A2A1A]',
                          ].join(' ')}>
                            {step.label}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Current status */}
                <div className="bg-[#F2EDE6] dark:bg-white/5 rounded-xl p-4 text-center">
                  <div className="text-2xl mb-1">{STEPS[idx]?.icon ?? '📦'}</div>
                  <div className="font-serif text-lg text-[#1A1208] dark:text-[#F0EBE2]">
                    {STEPS[idx]?.label ?? result.status.replace(/_/g, ' ')}
                  </div>
                  {result.estimatedDelivery && (
                    <div className="text-xs text-gray-400 mt-1">
                      Est. delivery: {new Date(result.estimatedDelivery).toLocaleDateString('en-GB', {
                        weekday: 'long', day: 'numeric', month: 'long',
                      })}
                    </div>
                  )}
                  {result.trackingNumber && (
                    <div className="mt-2 text-xs font-mono text-[#B8935A]">
                      Courier tracking:{' '}
                      {result.trackingUrl
                        ? <a href={result.trackingUrl} target="_blank" rel="noopener noreferrer" className="underline">{result.trackingNumber}</a>
                        : result.trackingNumber
                      }
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Status history timeline */}
            {Array.isArray(result.statusHistory) && result.statusHistory.length > 0 && (
              <div className="bg-white dark:bg-[#1A1208] border border-[#E8DDD0] dark:border-[#2A1F14] rounded-2xl p-5">
                <h3 className="font-serif text-lg text-[#1A1208] dark:text-[#F0EBE2] mb-4">Order Timeline</h3>
                <ol className="relative border-l-2 border-[#E8DDD0] dark:border-[#2A1F14] space-y-4 pl-5">
                  {[...result.statusHistory].reverse().map((h, i) => (
                    <li key={i} className="relative">
                      <span className="absolute -left-[23px] top-0.5 w-3 h-3 rounded-full border-2 border-[#B8935A] bg-white dark:bg-[#1A1208]" />
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <span className="text-sm font-semibold text-[#1A1208] dark:text-[#F0EBE2] capitalize">
                            {h.status?.replace(/_/g, ' ')}
                          </span>
                          {h.note && (
                            <p className="text-xs text-gray-400 mt-0.5">{h.note}</p>
                          )}
                        </div>
                        <span className="text-[10px] text-gray-400 flex-shrink-0 whitespace-nowrap">
                          {timeAgo(h.timestamp)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ol>
              </div>
            )}

            {/* Reset button */}
            <div className="text-center">
              <button
                onClick={() => { setResult(null); setOrderNumber(''); setEmail(''); setErrorMsg(''); }}
                className="text-sm text-[#B8935A] hover:underline"
              >
                ← Track another order
              </button>
            </div>
          </div>
        )}

        {/* Help section */}
        {!result && !loading && (
          <div className="text-center text-sm text-gray-400 space-y-1">
            <p>Your order number is in your confirmation email.</p>
            <p>
              Have an account?{' '}
              <Link href="/orders" className="text-[#B8935A] hover:underline font-medium">
                View all your orders
              </Link>
            </p>
            <p>
              Need help?{' '}
              <Link href="/contact" className="text-[#B8935A] hover:underline font-medium">
                Contact support
              </Link>
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
