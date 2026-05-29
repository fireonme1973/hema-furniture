'use client';
// src/components/admin/DBStatusWidget.tsx — XXXHema V096
// MongoDB connection status panel for the admin dashboard.
// Shows connection state, ping latency, DB name, and per-collection counts.
// Auto-refreshes every 30 s. Has a manual "Refresh" button.
import { useAdminStatus } from '@/hooks/useAdminStatus';

const DOT: Record<'green' | 'yellow' | 'red', string> = {
  green:  'bg-green-500',
  yellow: 'bg-amber-400',
  red:    'bg-red-500',
};

const LABEL_COLOR: Record<'green' | 'yellow' | 'red', string> = {
  green:  'text-green-600 dark:text-green-400',
  yellow: 'text-amber-600 dark:text-amber-400',
  red:    'text-red-600  dark:text-red-400',
};

const COLLECTION_ICONS: Record<string, string> = {
  products:   '📦',
  orders:     '🧾',
  users:      '👥',
  reviews:    '⭐',
  coupons:    '🎟️',
  auditLogs:  '📋',
  categories: '🗂️',
};

export default function DBStatusWidget({ ar = false }: { ar?: boolean }) {
  const { status, isLoading, refresh } = useAdminStatus(30_000);

  const conn   = status?.connection;
  const cols   = status?.collections;
  const color  = (conn?.color ?? 'red') as 'green' | 'yellow' | 'red';
  const total  = cols ? Object.values(cols).reduce((s, n) => s + n, 0) : 0;

  return (
    <div className="bg-white dark:bg-[#1A1208] border border-sand dark:border-sand/20 rounded-xl p-5">
      {/* Header */}
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2">
          <span className="text-lg">🗄️</span>
          <h3 className="font-serif text-lg text-espresso dark:text-cream">
            {ar ? 'قاعدة البيانات' : 'Database'}
          </h3>
        </div>
        <button
          onClick={() => refresh()}
          disabled={isLoading}
          className="text-xs text-gold hover:text-[#D4B07A] transition-colors disabled:opacity-50 flex items-center gap-1"
          title={ar ? 'تحديث' : 'Refresh'}
        >
          <svg
            className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`}
            fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}
          >
            <path strokeLinecap="round" strokeLinejoin="round"
              d="M4 4v5h5M20 20v-5h-5M4 9a9 9 0 0115-6.7M20 15a9 9 0 01-15 6.7" />
          </svg>
          {ar ? 'تحديث' : 'Refresh'}
        </button>
      </div>

      {/* Connection state */}
      <div className="flex items-center gap-3 mb-4 p-3 bg-[#FAF8F5] dark:bg-[#0E0904] rounded-lg">
        {isLoading && !status ? (
          <div className="w-2.5 h-2.5 rounded-full bg-gray-300 animate-pulse" />
        ) : (
          <span className={`relative flex h-2.5 w-2.5 flex-shrink-0`}>
            {color === 'green' && (
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75" />
            )}
            <span className={`relative inline-flex rounded-full h-2.5 w-2.5 ${DOT[color]}`} />
          </span>
        )}
        <div className="flex-1 min-w-0">
          <div className={`text-sm font-semibold capitalize ${isLoading && !status ? 'text-gray-400' : LABEL_COLOR[color]}`}>
            {isLoading && !status
              ? (ar ? 'جارٍ الفحص...' : 'Checking…')
              : (conn?.label ?? 'unknown')}
          </div>
          {conn?.dbName && conn.dbName !== '(not connected)' && (
            <div className="text-xs text-gray-400 truncate mt-0.5">
              {conn.dbHost} / <span className="font-mono">{conn.dbName}</span>
            </div>
          )}
        </div>
        {conn?.pingMs != null && (
          <div className="text-right flex-shrink-0">
            <div className={`text-sm font-mono font-bold ${
              conn.pingMs < 50  ? 'text-green-500' :
              conn.pingMs < 200 ? 'text-amber-500' : 'text-red-500'
            }`}>{conn.pingMs} ms</div>
            <div className="text-[10px] text-gray-400">{ar ? 'زمن الاستجابة' : 'ping'}</div>
          </div>
        )}
      </div>

      {/* No connection notice */}
      {!isLoading && conn && conn.state !== 1 && (
        <div className="text-xs text-red-500 dark:text-red-400 mb-3 bg-red-50 dark:bg-red-900/20 rounded-lg p-2">
          {ar
            ? '⚠️ غير متصل — تأكد من صحة MONGODB_URI في .env.local'
            : '⚠️ Not connected — check MONGODB_URI in .env.local'}
        </div>
      )}

      {/* Collection counts */}
      {cols && (
        <>
          <div className="text-[10px] font-bold uppercase tracking-widest text-gray-400 mb-2">
            {ar ? 'المجموعات' : 'Collections'} — {total.toLocaleString()} {ar ? 'وثيقة' : 'docs total'}
          </div>
          <div className="space-y-1.5">
            {(Object.entries(cols) as [string, number][]).map(([name, count]) => {
              const pct = total > 0 ? (count / total) * 100 : 0;
              return (
                <div key={name} className="flex items-center gap-2 text-xs">
                  <span className="w-4 text-center flex-shrink-0">{COLLECTION_ICONS[name] ?? '📄'}</span>
                  <span className="w-20 text-gray-500 dark:text-gray-400 capitalize flex-shrink-0">
                    {name.replace(/([A-Z])/g, ' $1').trim()}
                  </span>
                  <div className="flex-1 bg-sand/50 dark:bg-white/10 rounded-full h-1.5 overflow-hidden">
                    <div
                      className="h-full bg-gold/70 rounded-full transition-all duration-500"
                      style={{ width: `${Math.max(pct, count > 0 ? 3 : 0)}%` }}
                    />
                  </div>
                  <span className="w-10 text-right font-mono font-semibold text-espresso dark:text-cream flex-shrink-0">
                    {count.toLocaleString()}
                  </span>
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* Checked-at timestamp */}
      {status?.checkedAt && (
        <div className="text-[10px] text-gray-400 mt-3 text-right">
          {ar ? 'آخر فحص:' : 'Checked:'}{' '}
          {new Date(status.checkedAt).toLocaleTimeString()}
        </div>
      )}
    </div>
  );
}
