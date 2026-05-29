'use client';
// src/app/admin/seed/page.tsx — Hemaxxx16
// HIGH-01 FIX: Page now renders a hard block when NODE_ENV === 'production'
//   AND ALLOW_SEED is not explicitly 'true'. This prevents the admin email
//   from being visible and prevents accidental seeding of production databases.
// Browser-based seed runner for development / demo environments.
// Allows admins to populate the database with sample data without the CLI.
import { useState, useEffect } from 'react';
import useSWR from 'swr';
import { apiFetch } from '@/lib/fetchWithCsrf';
import toast from 'react-hot-toast';

type Mode = 'all' | 'products' | 'admin' | 'coupons';

interface SeedStatus {
  allowed:      boolean;
  env:          string;
  currentState: { products: number; admins: number; coupons: number };
  seedProducts: number;
  seedCoupons:  number;
}

interface SeedResult {
  allowed:  boolean;
  products: { created: number; skipped: number; slugs: string[] };
  admin:    { created: boolean; email: string; skipped: boolean; reason?: string };
  coupons:  { created: number; skipped: number; codes: string[] };
  warnings: string[];
}

const fetcher = (u: string) => fetch(u).then(r => r.json());

export default function AdminSeed() {
  // HIGH-01 FIX: Hard block in production unless ALLOW_SEED is explicitly set.
  // process.env.NEXT_PUBLIC_* variables are inlined at build time.
  // We check via a runtime API call to /api/v1/admin/seed (status endpoint)
  // which already enforces this — but we ALSO block the UI to avoid leaking
  // adminEmail and the seed form to unauthorized users.
  if (typeof window !== 'undefined' && process.env.NODE_ENV === 'production') {
    const allowSeed = (window as typeof window & { __ALLOW_SEED__?: boolean }).__ALLOW_SEED__;
    if (!allowSeed) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-gray-50 dark:bg-gray-900">
          <div className="text-center p-8 max-w-md">
            <div className="text-6xl mb-4">🔒</div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white mb-2">
              Seed Disabled
            </h1>
            <p className="text-gray-500 dark:text-gray-400">
              Database seeding is disabled in production.
              To enable it, set <code className="bg-gray-100 dark:bg-gray-800 px-1 rounded">ALLOW_SEED=true</code> in your environment and restart the server.
            </p>
          </div>
        </div>
      );
    }
  }
  const { data: statusData, mutate: refreshStatus } = useSWR<{ success: boolean; data: SeedStatus }>(
    '/api/v1/admin/seed', fetcher, { revalidateOnFocus: false }
  );

  const status = statusData?.data;

  const [mode,          setMode]          = useState<Mode>('all');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminEmail,    setAdminEmail]    = useState('admin@hemafurniture.com');
  const [adminName,     setAdminName]     = useState('Hema Admin');
  const [running,       setRunning]       = useState(false);
  const [result,        setResult]        = useState<SeedResult | null>(null);
  const [showPwd,       setShowPwd]       = useState(false);

  // Warn if connected to production
  const isProd = status?.env === 'production';

  const handleSeed = async () => {
    if (isProd && !status?.allowed) {
      toast.error('Seeding is disabled in production.');
      return;
    }
    if ((mode === 'all' || mode === 'admin') && !adminPassword) {
      toast.error('Enter an admin password to create the admin user.');
      return;
    }

    setRunning(true);
    setResult(null);

    try {
      const res  = await apiFetch('/api/v1/admin/seed', {
        method: 'POST',
        body:   JSON.stringify({
          mode,
          ...(adminPassword ? { adminPassword, adminEmail, adminName } : {}),
        }),
      });
      const json = await res.json();

      if (!json.success) {
        toast.error(json.error ?? 'Seed failed');
        return;
      }

      setResult(json.data);
      refreshStatus();

      const r = json.data as SeedResult;
      const created = r.products.created + r.coupons.created + (r.admin.created ? 1 : 0);
      toast.success(`Done! ${created} items created.`);
    } catch {
      toast.error('Network error — check console logs.');
    } finally {
      setRunning(false);
    }
  };

  const modeLabel: Record<Mode, string> = {
    all:      'Seed Everything',
    products: 'Products Only',
    admin:    'Admin User Only',
    coupons:  'Coupons Only',
  };

  const modeDesc: Record<Mode, string> = {
    all:      `Creates ${status?.seedProducts ?? 10} sample products, 1 admin user, and ${status?.seedCoupons ?? 3} discount coupons.`,
    products: `Creates ${status?.seedProducts ?? 10} sample products across all 5 categories. Skips existing slugs.`,
    admin:    'Creates a single admin user. Skips if email already exists.',
    coupons:  `Creates ${status?.seedCoupons ?? 3} discount coupons (WELCOME10, SUMMER25, FLAT500). Skips existing codes.`,
  };

  return (
    <div className="max-w-2xl">
      <h1 className="font-serif text-3xl text-[#1A1208] dark:text-[#F0EBE2] mb-1">Seed Database</h1>
      <p className="text-sm text-gray-400 mb-8">Populate the database with sample data for development or demo purposes.</p>

      {/* Production warning */}
      {isProd && !status?.allowed && (
        <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-xl p-4 mb-6">
          <p className="text-sm font-semibold text-red-700 dark:text-red-300 mb-1">🚫 Seeding Disabled</p>
          <p className="text-xs text-red-600 dark:text-red-400">
            This is a <strong>production</strong> environment. Set <code className="font-mono bg-red-100 dark:bg-red-900/50 px-1 rounded">ALLOW_SEED=true</code> in your environment to enable seeding.
          </p>
        </div>
      )}

      {isProd && status?.allowed && (
        <div className="bg-orange-50 dark:bg-orange-900/20 border border-orange-300 dark:border-orange-700 rounded-xl p-4 mb-6">
          <p className="text-sm font-semibold text-orange-700 dark:text-orange-300 mb-1">⚠️ Production Environment</p>
          <p className="text-xs text-orange-600 dark:text-orange-400">
            You are seeding a <strong>production</strong> database. ALLOW_SEED=true is set. Seeding is additive — existing data is never deleted.
          </p>
        </div>
      )}

      {!isProd && (
        <div className="bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded-xl p-4 mb-6">
          <p className="text-sm font-semibold text-blue-700 dark:text-blue-300 mb-1">ℹ️ Development Mode</p>
          <p className="text-xs text-blue-600 dark:text-blue-400">
            Seeding is <strong>additive</strong> — existing records (matched by slug/email/code) are skipped, never overwritten or deleted.
          </p>
        </div>
      )}

      {/* Current database state */}
      {status && (
        <div className="grid grid-cols-3 gap-4 mb-8">
          {[
            { label: 'Products',  value: status.currentState.products, icon: '📦' },
            { label: 'Admins',    value: status.currentState.admins,   icon: '👤' },
            { label: 'Coupons',   value: status.currentState.coupons,  icon: '🎟️' },
          ].map(s => (
            <div key={s.label} className="bg-white dark:bg-[#1A1208] border border-[#E8DDD0] dark:border-[#2A1F14] rounded-xl p-4 text-center">
              <div className="text-2xl mb-1">{s.icon}</div>
              <div className="font-serif text-2xl text-[#B8935A] font-bold">{s.value}</div>
              <div className="text-xs text-gray-400">{s.label} in DB</div>
            </div>
          ))}
        </div>
      )}

      {/* Seed form */}
      <div className="bg-white dark:bg-[#1A1208] border border-[#E8DDD0] dark:border-[#2A1F14] rounded-2xl p-6 mb-6">
        {/* Mode selector */}
        <div className="mb-5">
          <label className="block text-xs font-bold uppercase tracking-widest text-gray-400 mb-3">Seed Mode</label>
          <div className="grid grid-cols-2 gap-2">
            {(['all', 'products', 'admin', 'coupons'] as Mode[]).map(m => (
              <button
                key={m}
                onClick={() => setMode(m)}
                className={`px-4 py-3 rounded-xl text-sm font-semibold border transition-colors text-left ${
                  mode === m
                    ? 'bg-[#B8935A] border-[#B8935A] text-white'
                    : 'border-[#D0C4B4] dark:border-[#3A2D20] text-gray-600 dark:text-gray-300 hover:border-[#B8935A]'
                }`}
              >
                {modeLabel[m]}
              </button>
            ))}
          </div>
          <p className="text-xs text-gray-400 mt-2">{modeDesc[mode]}</p>
        </div>

        {/* Admin user fields */}
        {(mode === 'all' || mode === 'admin') && (
          <div className="border-t border-[#E8DDD0] dark:border-[#2A1F14] pt-5 space-y-4">
            <p className="text-xs font-bold uppercase tracking-widest text-gray-400">Admin User</p>

            <div>
              <label className="block text-xs font-semibold text-gray-500 mb-1">Email</label>
              <input
                type="email"
                value={adminEmail}
                onChange={e => setAdminEmail(e.target.value)}
                className="w-full rounded-lg border border-[#D0C4B4] dark:border-[#3A2D20] px-3 py-2 text-sm bg-white dark:bg-[#0E0904] focus:outline-none focus:border-[#B8935A]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-500 mb-1">Name</label>
              <input
                type="text"
                value={adminName}
                onChange={e => setAdminName(e.target.value)}
                className="w-full rounded-lg border border-[#D0C4B4] dark:border-[#3A2D20] px-3 py-2 text-sm bg-white dark:bg-[#0E0904] focus:outline-none focus:border-[#B8935A]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-500 mb-1">
                Password <span className="text-red-400">*</span>
                <span className="ml-1 text-gray-400 font-normal">(min 8 chars, store it safely)</span>
              </label>
              <div className="relative">
                <input
                  type={showPwd ? 'text' : 'password'}
                  value={adminPassword}
                  onChange={e => setAdminPassword(e.target.value)}
                  placeholder="e.g. Admin@1234"
                  className="w-full rounded-lg border border-[#D0C4B4] dark:border-[#3A2D20] px-3 py-2 pr-10 text-sm bg-white dark:bg-[#0E0904] focus:outline-none focus:border-[#B8935A]"
                />
                <button
                  type="button"
                  onClick={() => setShowPwd(p => !p)}
                  className="absolute right-3 top-2.5 text-gray-400 hover:text-gray-600 text-xs"
                >
                  {showPwd ? 'Hide' : 'Show'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Run button */}
        <div className="mt-5 flex gap-3">
          <button
            onClick={handleSeed}
            disabled={running || (isProd && !status?.allowed)}
            className="flex-1 bg-[#B8935A] hover:bg-[#D4B07A] text-white font-semibold py-3 rounded-xl text-sm transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
          >
            {running ? (
              <>
                <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                Seeding…
              </>
            ) : (
              `🌱 Run: ${modeLabel[mode]}`
            )}
          </button>
        </div>
      </div>

      {/* Results */}
      {result && (
        <div className="bg-white dark:bg-[#1A1208] border border-[#E8DDD0] dark:border-[#2A1F14] rounded-2xl p-6">
          <h2 className="font-serif text-xl text-[#1A1208] dark:text-[#F0EBE2] mb-4">✅ Seed Results</h2>

          <div className="space-y-4">
            {/* Products */}
            <div className="flex items-start gap-3">
              <span className="text-2xl">📦</span>
              <div className="flex-1">
                <p className="text-sm font-semibold text-[#1A1208] dark:text-[#F0EBE2]">
                  Products — {result.products.created} created, {result.products.skipped} skipped
                </p>
                {result.products.slugs.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-1">
                    {result.products.slugs.map(s => (
                      <span key={s} className="px-2 py-0.5 bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400 rounded text-xs font-mono">{s}</span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Admin */}
            <div className="flex items-start gap-3">
              <span className="text-2xl">👤</span>
              <div className="flex-1">
                <p className="text-sm font-semibold text-[#1A1208] dark:text-[#F0EBE2]">
                  Admin User — {result.admin.created ? 'created' : result.admin.skipped ? 'skipped' : 'not requested'}
                </p>
                {result.admin.created && (
                  <div className="mt-2 bg-[#FAF8F5] dark:bg-[#0E0904] border border-[#E8DDD0] dark:border-[#2A1F14] rounded-lg p-3">
                    <p className="text-xs text-gray-500 mb-1">Login credentials:</p>
                    <p className="text-sm font-mono text-[#B8935A]">Email: {result.admin.email}</p>
                    <p className="text-sm font-mono text-[#B8935A]">Password: (as entered above)</p>
                    <a href="/login" className="text-xs text-[#B8935A] hover:underline mt-1 inline-block">→ Go to Login</a>
                  </div>
                )}
                {result.admin.reason && (
                  <p className="text-xs text-gray-400 mt-1">{result.admin.reason}</p>
                )}
              </div>
            </div>

            {/* Coupons */}
            <div className="flex items-start gap-3">
              <span className="text-2xl">🎟️</span>
              <div className="flex-1">
                <p className="text-sm font-semibold text-[#1A1208] dark:text-[#F0EBE2]">
                  Coupons — {result.coupons.created} created, {result.coupons.skipped} skipped
                </p>
                {result.coupons.codes.length > 0 && (
                  <div className="flex flex-wrap gap-1 mt-1">
                    {result.coupons.codes.map(c => (
                      <span key={c} className="px-2 py-0.5 bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400 rounded text-xs font-mono">{c}</span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Warnings */}
            {result.warnings.length > 0 && (
              <div className="bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-700 rounded-lg p-3">
                <p className="text-xs font-semibold text-amber-700 dark:text-amber-300 mb-1">Warnings</p>
                {result.warnings.map((w, i) => (
                  <p key={i} className="text-xs text-amber-600 dark:text-amber-400">{w}</p>
                ))}
              </div>
            )}
          </div>

          {/* Next steps */}
          <div className="mt-5 pt-4 border-t border-[#E8DDD0] dark:border-[#2A1F14]">
            <p className="text-xs font-bold uppercase tracking-widest text-gray-400 mb-2">Next Steps</p>
            <div className="flex flex-wrap gap-2">
              <a href="/shop" className="px-3 py-1.5 rounded-lg text-xs bg-[#FAF8F5] dark:bg-[#0E0904] border border-[#E8DDD0] dark:border-[#2A1F14] text-[#B8935A] hover:border-[#B8935A] transition-colors">🛒 View Shop</a>
              <a href="/admin/products" className="px-3 py-1.5 rounded-lg text-xs bg-[#FAF8F5] dark:bg-[#0E0904] border border-[#E8DDD0] dark:border-[#2A1F14] text-[#B8935A] hover:border-[#B8935A] transition-colors">📦 View Products</a>
              <a href="/admin/coupons" className="px-3 py-1.5 rounded-lg text-xs bg-[#FAF8F5] dark:bg-[#0E0904] border border-[#E8DDD0] dark:border-[#2A1F14] text-[#B8935A] hover:border-[#B8935A] transition-colors">🎟️ View Coupons</a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
