'use client';
// src/app/admin/users/page.tsx
// Tab 1 – Registered Users (role management, block/delete)
// Tab 2 – Order Customers (aggregated spend analytics per email)

import { useState, useEffect, useRef, useCallback } from 'react';
import { apiFetch } from '@/lib/fetchWithCsrf';
import useSWR from 'swr';
import toast from 'react-hot-toast';

const GOLD = '#B8935A';
const fetcher = (u: string) => fetch(u).then(r => r.json());

// ─────────────────────────────────────────────────────────────────────────────
// Shared helpers
// ─────────────────────────────────────────────────────────────────────────────
function Avatar({ name, size = 32 }: { name: string; size?: number }) {
  const initials = name.split(' ').filter(Boolean).slice(0, 2).map(w => w[0]?.toUpperCase() ?? '').join('') || '?';
  const hue = [...name].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
  return (
    <div
      className="flex-shrink-0 flex items-center justify-center rounded-full font-bold text-white text-xs select-none"
      style={{ width: size, height: size, background: `hsl(${hue},45%,38%)` }}
    >
      {initials}
    </div>
  );
}

function Highlight({ text, query }: { text: string; query: string }) {
  if (!query || !text) return <>{text}</>;
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const parts = text.split(new RegExp(`(${escaped})`, 'gi'));
  return (
    <>
      {parts.map((part, i) =>
        part.toLowerCase() === query.toLowerCase()
          ? <mark key={i} className="rounded px-0.5" style={{ background: '#B8935A30', color: GOLD }}>{part}</mark>
          : part
      )}
    </>
  );
}

const STATUS_COLOR: Record<string, string> = {
  delivered:  'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400',
  shipped:    'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400',
  processing: 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400',
  confirmed:  'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400',
  pending:    'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400',
  cancelled:  'bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400',
  refunded:   'bg-orange-100 text-orange-600 dark:bg-orange-900/30 dark:text-orange-400',
};

const fmt     = (n: number) => `EGP ${Math.round(n).toLocaleString()}`;
const fmtDate = (d: string) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

// ─────────────────────────────────────────────────────────────────────────────
// Tab 1 — Registered Users
// ─────────────────────────────────────────────────────────────────────────────
interface User {
  _id: string; name: string; email: string; phone?: string;
  role: string; roles?: string[]; isActive: boolean; createdAt: string;
}

const V055_ROLES = ['admin', 'moderator', 'user'] as const;
type V055Role = (typeof V055_ROLES)[number];

const roleBadgeClass: Record<string, string> = {
  admin:     'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-300',
  moderator: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300',
  user:      'bg-gray-100 text-gray-600 dark:bg-white/10 dark:text-gray-300',
  staff:     'bg-blue-100 text-blue-700',
  manager:   'bg-indigo-100 text-indigo-700',
  support:   'bg-teal-100 text-teal-700',
  customer:  'bg-gray-100 text-gray-600 dark:bg-white/10 dark:text-gray-300',
};

function RegisteredUsersTab() {
  const [page, setPage]   = useState(1);
  const [q, setQ]         = useState('');
  const [roleF, setRoleF] = useState('');

  const queryStr = new URLSearchParams({
    page: String(page), limit: '20',
    ...(q     ? { q }         : {}),
    ...(roleF ? { role: roleF } : {}),
  }).toString();

  const { data, mutate } = useSWR<{
    success: boolean;
    data: { users: User[]; pagination: { total: number; pages: number } };
  }>(`/api/v1/users?${queryStr}`, fetcher);

  const users      = data?.data?.users ?? [];
  const pagination = data?.data?.pagination;

  const toggleBlock = async (user: User) => {
    const action = user.isActive ? 'block' : 'unblock';
    const res    = await apiFetch(`/api/v1/users/${user._id}`, { method: 'PATCH', body: JSON.stringify({ action }) });
    const json   = await res.json();
    if (json.success) { toast.success(`User ${action}ed`); mutate(); }
    else              toast.error(json.error || 'Action failed');
  };

  const deleteUser = async (user: User) => {
    if (!confirm(`Delete user ${user.name}? This cannot be undone.`)) return;
    const res  = await apiFetch(`/api/v1/users/${user._id}`, { method: 'DELETE' });
    const json = await res.json();
    if (json.success) { toast.success('User deleted'); mutate(); }
    else              toast.error(json.error || 'Delete failed');
  };

  const grantRole = async (user: User, role: V055Role) => {
    const res  = await apiFetch(`/api/v1/admin/users/${user._id}/roles`, { method: 'POST', body: JSON.stringify({ role }) });
    const json = await res.json();
    if (json.success) { toast.success(`Role "${role}" granted`); mutate(); }
    else              toast.error(json.error || 'Grant role failed');
  };

  const revokeRole = async (user: User, role: string) => {
    const res  = await apiFetch(`/api/v1/admin/users/${user._id}/roles/${role}`, { method: 'DELETE' });
    const json = await res.json();
    if (json.success) { toast.success(`Role "${role}" revoked`); mutate(); }
    else              toast.error(json.error || 'Revoke role failed');
  };

  const getEffectiveRoles = (user: User): string[] =>
    user.roles ?? ['customer'];

  return (
    <div>
      {/* Filters */}
      <div className="flex gap-3 mb-5 flex-wrap">
        <input
          type="text" placeholder="Search name or email..." value={q}
          onChange={e => { setQ(e.target.value); setPage(1); }}
          className="flex-1 min-w-[200px] rounded-xl border border-[#D0C4B4] dark:border-[#3A2D20] px-3 py-2.5 text-sm bg-white dark:bg-[#1A1208] focus:outline-none focus:border-[#B8935A] transition-colors"
        />
        <select value={roleF} onChange={e => { setRoleF(e.target.value); setPage(1); }}
          className="rounded-xl border border-[#D0C4B4] dark:border-[#3A2D20] px-3 py-2.5 text-sm bg-white dark:bg-[#1A1208] focus:outline-none focus:border-[#B8935A]">
          <option value="">All Roles</option>
          <option value="customer">Customer</option>
          <option value="admin">Admin</option>
          <option value="staff">Staff</option>
        </select>
        <span className="self-center text-sm text-gray-400">{pagination?.total ?? 0} total</span>
      </div>

      <div className="bg-white dark:bg-[#1A1208] border border-[#E8DDD0] dark:border-[#2A1F14] rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="bg-[#F2EDE6]/60 dark:bg-white/5">
                {['User', 'Email', 'Phone', 'Roles', 'Status', 'Joined', 'Actions'].map(h => (
                  <th key={h} className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {users.length === 0 && (
                <tr><td colSpan={7} className="px-4 py-12 text-center text-gray-400">No users found</td></tr>
              )}
              {users.map(u => {
                const effectiveRoles = getEffectiveRoles(u);
                return (
                  <tr key={u._id} className="border-t border-[#E8DDD0]/50 dark:border-[#2A1F14] hover:bg-[#F2EDE6]/30 dark:hover:bg-white/3 transition-colors">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <Avatar name={u.name} />
                        <div className="font-medium text-sm text-[#1A1208] dark:text-[#F0EBE2]">{u.name}</div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-sm text-gray-500 max-w-[180px] truncate">{u.email}</td>
                    <td className="px-4 py-3 text-sm text-gray-500">{u.phone || '—'}</td>
                    <td className="px-4 py-3">
                      <div className="flex flex-wrap gap-1">
                        {effectiveRoles.map(role => (
                          <span key={role} className={`px-2 py-0.5 rounded-full text-xs font-semibold ${roleBadgeClass[role] ?? 'bg-gray-100 text-gray-600'}`}>
                            {role}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="px-4 py-3">
                      <span className={`px-2 py-0.5 rounded-full text-xs font-semibold ${u.isActive ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-300' : 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-300'}`}>
                        {u.isActive ? 'Active' : 'Blocked'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-gray-400 whitespace-nowrap">
                      {new Date(u.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex flex-col gap-2">
                        <div className="flex gap-2">
                          <button onClick={() => toggleBlock(u)}
                            className={`px-2 py-1 rounded text-xs font-medium transition-colors ${u.isActive ? 'bg-amber-50 border border-amber-200 text-amber-700 hover:bg-amber-100' : 'bg-green-50 border border-green-200 text-green-700 hover:bg-green-100'}`}>
                            {u.isActive ? 'Block' : 'Unblock'}
                          </button>
                          {!effectiveRoles.includes('admin') && (
                            <button onClick={() => deleteUser(u)} className="px-2 py-1 bg-red-50 border border-red-200 rounded text-xs font-medium text-red-600 hover:bg-red-100 transition-colors">Delete</button>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {V055_ROLES.map(role => {
                            const hasRole = effectiveRoles.includes(role);
                            return (
                              <button key={role}
                                onClick={() => hasRole ? revokeRole(u, role) : grantRole(u, role)}
                                title={hasRole ? `Revoke "${role}" role` : `Grant "${role}" role`}
                                className={`px-2 py-0.5 rounded text-xs font-medium border transition-colors ${
                                  hasRole
                                    ? 'bg-purple-50 border-purple-200 text-purple-700 hover:bg-red-50 hover:border-red-200 hover:text-red-700'
                                    : 'bg-gray-50 border-gray-200 text-gray-500 hover:bg-purple-50 hover:border-purple-200 hover:text-purple-700'
                                }`}>
                                {hasRole ? `− ${role}` : `+ ${role}`}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {pagination && pagination.pages > 1 && (
          <div className="px-4 py-3 border-t border-[#E8DDD0] dark:border-[#2A1F14] flex items-center justify-between">
            <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1} className="px-3 py-1 text-sm border rounded-lg disabled:opacity-40 hover:bg-[#F2EDE6] transition-colors">← Prev</button>
            <span className="text-sm text-gray-500">Page {page} of {pagination.pages}</span>
            <button onClick={() => setPage(p => Math.min(pagination.pages, p + 1))} disabled={page === pagination.pages} className="px-3 py-1 text-sm border rounded-lg disabled:opacity-40 hover:bg-[#F2EDE6] transition-colors">Next →</button>
          </div>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Tab 2 — Order Customers (aggregated from orders)
// ─────────────────────────────────────────────────────────────────────────────
type OrderCustomer = {
  _id:           string;
  email:         string;
  firstName:     string;
  lastName:      string;
  fullName:      string;
  phone:         string;
  orderCount:    number;
  totalSpend:    number;
  avgOrderValue: number;
  lastOrderDate: string;
  lastStatus:    string;
  governorate:   string;
  city:          string;
};

type SortField = 'lastOrderDate' | 'totalSpend' | 'orderCount' | 'avgOrderValue';

function OrderCustomersTab() {
  const [page,       setPage]       = useState(1);
  const [search,     setSearch]     = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  const [sortBy,     setSortBy]     = useState<SortField>('lastOrderDate');
  const [sortDir,    setSortDir]    = useState<'asc' | 'desc'>('desc');
  const [selected,   setSelected]   = useState<OrderCustomer | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const detailRef   = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => { setDebouncedQ(search.trim()); setPage(1); }, 350);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [search]);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (detailRef.current && !detailRef.current.contains(e.target as Node)) setSelected(null);
    };
    if (selected) document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [selected]);

  const buildUrl = useCallback(() => {
    const p = new URLSearchParams();
    p.set('page', String(page));
    p.set('limit', '30');
    p.set('sortBy', sortBy);
    p.set('sortDir', sortDir);
    if (debouncedQ) p.set('q', debouncedQ);
    return `/api/v1/admin/customers?${p.toString()}`;
  }, [page, sortBy, sortDir, debouncedQ]);

  const { data, isLoading } = useSWR<{
    success: boolean;
    data: { data: OrderCustomer[]; pagination: { page: number; total: number; pages: number } };
  }>(buildUrl(), fetcher, { keepPreviousData: true });

  const customers  = data?.data?.data ?? [];
  const pagination = data?.data?.pagination;

  const toggleSort = (field: SortField) => {
    if (sortBy === field) setSortDir(d => d === 'desc' ? 'asc' : 'desc');
    else { setSortBy(field); setSortDir('desc'); }
    setPage(1);
  };

  const SortIcon = ({ field }: { field: SortField }) =>
    sortBy === field
      ? <span className="ml-1 text-[10px]" style={{ color: GOLD }}>{sortDir === 'desc' ? '▼' : '▲'}</span>
      : <span className="ml-1 text-[10px] text-gray-300 dark:text-gray-600">⇅</span>;

  const totalRevenue    = customers.reduce((a, c) => a + c.totalSpend, 0);
  const totalOrdersSum  = customers.reduce((a, c) => a + c.orderCount, 0);

  return (
    <div>
      {/* Search bar */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-4 mb-5">
        <div className="flex-1 relative max-w-md">
          <div className="absolute inset-y-0 left-3 flex items-center pointer-events-none">
            <svg className="w-4 h-4 text-gray-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
          </div>
          <input
            type="text" value={search} onChange={e => setSearch(e.target.value)}
            placeholder="Search by name, email, phone…"
            className="w-full pl-9 pr-9 py-2.5 text-sm rounded-xl border border-[#E8DDD0] dark:border-[#2A1F14] bg-white dark:bg-[#1A1208] text-[#1A1208] dark:text-[#F0EBE2] placeholder-gray-400 focus:outline-none focus:ring-2 transition-shadow"
            style={{ '--tw-ring-color': GOLD } as React.CSSProperties}
          />
          {search && (
            <button onClick={() => { setSearch(''); setDebouncedQ(''); setPage(1); }}
              className="absolute inset-y-0 right-3 flex items-center text-gray-400 hover:text-gray-600 transition-colors">
              <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          )}
        </div>
        {debouncedQ && pagination && (
          <p className="text-sm text-gray-500 flex-shrink-0">
            <span style={{ color: GOLD }}>{pagination.total}</span> result{pagination.total !== 1 ? 's' : ''} for
            <span className="font-semibold text-[#1A1208] dark:text-[#F0EBE2] ml-1">"{debouncedQ}"</span>
          </p>
        )}
      </div>

      {/* KPI cards */}
      {!isLoading && customers.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-5">
          {[
            { label: 'Unique Customers',    value: pagination?.total?.toLocaleString() ?? '—', icon: '👥' },
            { label: 'Revenue (this page)', value: fmt(totalRevenue),                           icon: '💰' },
            { label: 'Avg. Spend',          value: customers.length ? fmt(totalRevenue / customers.length) : '—', icon: '📊' },
            { label: 'Total Orders',        value: totalOrdersSum.toLocaleString(),             icon: '🧾' },
          ].map(k => (
            <div key={k.label} className="bg-white dark:bg-[#1A1208] border border-[#E8DDD0] dark:border-[#2A1F14] rounded-xl p-4">
              <div className="text-2xl mb-1">{k.icon}</div>
              <div className="text-lg font-serif font-semibold text-[#1A1208] dark:text-[#F0EBE2]">{k.value}</div>
              <div className="text-xs text-gray-400">{k.label}</div>
            </div>
          ))}
        </div>
      )}

      {/* Table */}
      <div className="bg-white dark:bg-[#1A1208] border border-[#E8DDD0] dark:border-[#2A1F14] rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="bg-[#F2EDE6]/60 dark:bg-white/5">
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Customer</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide">Location</th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide cursor-pointer hover:text-gray-700 whitespace-nowrap select-none"
                  onClick={() => toggleSort('orderCount')}>
                  Orders <SortIcon field="orderCount" />
                </th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide cursor-pointer hover:text-gray-700 whitespace-nowrap select-none"
                  onClick={() => toggleSort('totalSpend')}>
                  Total Spend <SortIcon field="totalSpend" />
                </th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide cursor-pointer hover:text-gray-700 whitespace-nowrap select-none"
                  onClick={() => toggleSort('avgOrderValue')}>
                  Avg. Order <SortIcon field="avgOrderValue" />
                </th>
                <th className="text-left px-4 py-3 text-xs font-semibold text-gray-500 uppercase tracking-wide cursor-pointer hover:text-gray-700 whitespace-nowrap select-none"
                  onClick={() => toggleSort('lastOrderDate')}>
                  Last Order <SortIcon field="lastOrderDate" />
                </th>
              </tr>
            </thead>
            <tbody>
              {isLoading && customers.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-16 text-center">
                    <div className="w-8 h-8 border-4 border-[#B8935A] border-t-transparent rounded-full animate-spin mx-auto" />
                  </td>
                </tr>
              )}
              {!isLoading && customers.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-16 text-center">
                    <div className="text-3xl mb-2">{debouncedQ ? '🔍' : '👥'}</div>
                    <p className="text-gray-400 text-sm">
                      {debouncedQ
                        ? <>No customers matching <span className="font-semibold" style={{ color: GOLD }}>"{debouncedQ}"</span></>
                        : 'No order customers yet'}
                    </p>
                    {debouncedQ && (
                      <button onClick={() => { setSearch(''); setDebouncedQ(''); }}
                        className="mt-3 text-xs underline text-gray-400 hover:text-gray-600 transition-colors">
                        Clear search
                      </button>
                    )}
                  </td>
                </tr>
              )}
              {customers.map(c => (
                <tr key={c._id}
                  onClick={() => setSelected(c)}
                  className="border-t border-[#E8DDD0]/50 dark:border-[#2A1F14] hover:bg-[#F2EDE6]/40 dark:hover:bg-white/3 transition-colors cursor-pointer">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <Avatar name={c.fullName} />
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[#1A1208] dark:text-[#F0EBE2] truncate">
                          <Highlight text={c.fullName} query={debouncedQ} />
                        </div>
                        <div className="text-xs text-gray-400 truncate max-w-[180px]">
                          <Highlight text={c.email} query={debouncedQ} />
                        </div>
                        {c.phone && (
                          <div className="text-xs text-gray-400">
                            <Highlight text={c.phone} query={debouncedQ} />
                          </div>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-sm text-gray-500">
                    {c.city && c.governorate ? `${c.city}, ${c.governorate}` : c.governorate || c.city || '—'}
                  </td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center justify-center min-w-[28px] h-7 px-2 rounded-full text-xs font-bold text-white" style={{ background: GOLD }}>
                      {c.orderCount}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-bold text-sm" style={{ color: GOLD }}>{fmt(c.totalSpend)}</td>
                  <td className="px-4 py-3 text-sm text-gray-500">{fmt(c.avgOrderValue)}</td>
                  <td className="px-4 py-3">
                    <div className="text-xs text-gray-500 whitespace-nowrap">{fmtDate(c.lastOrderDate)}</div>
                    {c.lastStatus && (
                      <span className={`mt-1 inline-block text-[10px] px-1.5 py-0.5 rounded-full font-medium capitalize ${STATUS_COLOR[c.lastStatus] ?? 'bg-gray-100 text-gray-600'}`}>
                        {c.lastStatus.replace('_', ' ')}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {pagination && pagination.pages > 1 && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-[#E8DDD0]/50 dark:border-[#2A1F14]">
            <span className="text-xs text-gray-400">Page {pagination.page} of {pagination.pages} · {pagination.total} customers</span>
            <div className="flex gap-2">
              <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page <= 1}
                className="px-3 py-1.5 text-xs rounded-lg border border-[#E8DDD0] dark:border-[#2A1F14] disabled:opacity-40 hover:border-[#B8935A] transition-colors text-[#1A1208] dark:text-[#F0EBE2]">
                ← Prev
              </button>
              <button onClick={() => setPage(p => Math.min(pagination.pages, p + 1))} disabled={page >= pagination.pages}
                className="px-3 py-1.5 text-xs rounded-lg border border-[#E8DDD0] dark:border-[#2A1F14] disabled:opacity-40 hover:border-[#B8935A] transition-colors text-[#1A1208] dark:text-[#F0EBE2]">
                Next →
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Detail drawer */}
      {selected && (
        <div className="fixed inset-0 z-50 flex justify-end" style={{ background: 'rgba(0,0,0,0.35)' }}>
          <div ref={detailRef}
            className="w-full max-w-sm bg-white dark:bg-[#1A1208] h-full shadow-2xl overflow-y-auto p-6 flex flex-col gap-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-serif font-semibold text-[#1A1208] dark:text-[#F0EBE2]">Customer Profile</h2>
              <button onClick={() => setSelected(null)}
                className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition-colors p-1 rounded-lg hover:bg-gray-100 dark:hover:bg-white/10">
                <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="flex flex-col items-center gap-3 py-4 border-b border-[#E8DDD0] dark:border-[#2A1F14]">
              <Avatar name={selected.fullName} size={64} />
              <div className="text-center">
                <div className="text-xl font-serif font-semibold text-[#1A1208] dark:text-[#F0EBE2]">{selected.fullName}</div>
                <div className="text-sm text-gray-400 mt-0.5">{selected.email}</div>
                {selected.phone && <div className="text-sm text-gray-400">{selected.phone}</div>}
              </div>
            </div>

            {(selected.city || selected.governorate) && (
              <div className="flex items-center gap-2 text-sm text-gray-500">
                <span>📍</span>
                <span>{[selected.city, selected.governorate].filter(Boolean).join(', ')}</span>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              {[
                { label: 'Total Orders', value: selected.orderCount.toLocaleString(),  icon: '🧾' },
                { label: 'Total Spend',  value: fmt(selected.totalSpend),               icon: '💰' },
                { label: 'Avg. Order',   value: fmt(selected.avgOrderValue),            icon: '📊' },
                { label: 'Last Order',   value: fmtDate(selected.lastOrderDate),        icon: '📅' },
              ].map(s => (
                <div key={s.label} className="bg-[#F9F6F2] dark:bg-[#2A1F14] rounded-xl p-3">
                  <div className="text-xl mb-1">{s.icon}</div>
                  <div className="text-sm font-semibold text-[#1A1208] dark:text-[#F0EBE2]">{s.value}</div>
                  <div className="text-[10px] text-gray-400">{s.label}</div>
                </div>
              ))}
            </div>

            {selected.lastStatus && (
              <div className="flex items-center gap-2">
                <span className="text-xs text-gray-400">Last order status:</span>
                <span className={`text-xs px-2 py-0.5 rounded-full font-medium capitalize ${STATUS_COLOR[selected.lastStatus] ?? 'bg-gray-100 text-gray-600'}`}>
                  {selected.lastStatus.replace('_', ' ')}
                </span>
              </div>
            )}

            <div className="mt-auto pt-4 border-t border-[#E8DDD0] dark:border-[#2A1F14]">
              <a
                href={`/admin/orders?q=${encodeURIComponent(selected.email)}`}
                className="flex items-center justify-center gap-2 w-full py-2.5 rounded-xl text-sm font-semibold text-white transition-opacity hover:opacity-90"
                style={{ background: GOLD }}
              >
                🧾 View Orders
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Root page — tab switcher
// ─────────────────────────────────────────────────────────────────────────────
const TABS = [
  { id: 'order-customers', label: '📦 Order Customers', desc: 'Aggregated from orders' },
  { id: 'registered-users', label: '👤 Registered Users', desc: 'Accounts & role management' },
];

export default function AdminCustomersPage() {
  const [tab, setTab] = useState<'order-customers' | 'registered-users'>('order-customers');

  return (
    <div>
      {/* Header */}
      <div className="mb-6">
        <h1 className="text-4xl font-serif text-[#1A1208] dark:text-[#F0EBE2]">Customers</h1>
        <p className="text-sm text-gray-400 mt-1">Manage customers and order analytics</p>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 mb-6 p-1 bg-[#F2EDE6] dark:bg-[#1A1208] rounded-xl border border-[#E8DDD0] dark:border-[#2A1F14] w-fit">
        {TABS.map(t => (
          <button
            key={t.id}
            onClick={() => setTab(t.id as typeof tab)}
            className={`px-4 py-2 rounded-lg text-sm font-semibold transition-all ${
              tab === t.id
                ? 'bg-white dark:bg-[#2A1F14] text-[#1A1208] dark:text-[#F0EBE2] shadow-sm'
                : 'text-gray-500 hover:text-gray-700 dark:hover:text-gray-300'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {/* Content */}
      {tab === 'order-customers'  && <OrderCustomersTab />}
      {tab === 'registered-users' && <RegisteredUsersTab />}
    </div>
  );
}
