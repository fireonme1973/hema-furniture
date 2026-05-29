'use client';
// src/app/admin/layout.tsx — ZYHema: ZHema base + YHema Analytics nav link
import { useSession } from 'next-auth/react';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import Link from 'next/link';
import { signOut } from 'next-auth/react';
import { ADMIN_ROLES } from '@/lib/constants';
import NotificationBell from '@/components/admin/NotificationBell';
import SaveProjectButton from '@/components/admin/SaveProjectButton';

const NAV = [
  { href: '/admin',                       icon: '📊', label: 'Dashboard'     },
  { href: '/admin/analytics',             icon: '📈', label: 'Analytics'     },
  { href: '/admin/products',              icon: '📦', label: 'Products'      },
  { href: '/admin/products/import',       icon: '📥', label: 'Import Products' },
  { href: '/admin/categories',            icon: '🗂️', label: 'Categories'    },
  { href: '/admin/orders',                icon: '🧾', label: 'Orders'        },
  { href: '/admin/orders/tracking',       icon: '📡', label: 'Live Tracking' },
  { href: '/admin/users',                 icon: '👥', label: 'Customers'     },
  { href: '/admin/coupons',               icon: '🎟️', label: 'Coupons'       },
  { href: '/admin/reviews',               icon: '⭐', label: 'Reviews'       },
  { href: '/admin/feature-flags',         icon: '🚩', label: 'Feature Flags' },
  { href: '/admin/seed',                  icon: '🌱', label: 'Seed Data'     },
];

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const { data: session, status } = useSession();
  const pathname = usePathname();
  const router   = useRouter();

  // Client-side guard (middleware is primary protection)
  useEffect(() => {
    if (status === 'unauthenticated') router.replace('/login?callbackUrl=/admin');
    if (status === 'authenticated' && !ADMIN_ROLES.has(session.user.role as string)) {
      router.replace('/');
    }
  }, [status, session, router]);

  if (status === 'loading') {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F2EDE6] dark:bg-[#0A0604]">
        <div className="text-center">
          <div className="w-12 h-12 border-4 border-[#B8935A] border-t-transparent rounded-full animate-spin mx-auto mb-3" />
          <p className="text-sm text-gray-500">Loading admin panel...</p>
        </div>
      </div>
    );
  }

  if (status === 'unauthenticated' || !ADMIN_ROLES.has(session?.user.role as string)) {
    return null; // middleware handles redirect; this prevents flash
  }

  return (
    <div className="flex min-h-screen bg-[#F2EDE6] dark:bg-[#0A0604]" dir="ltr">
      {/* Sidebar */}
      <aside className="w-[230px] bg-gradient-to-b from-[#1A0F08] to-[#0E0904] flex flex-col flex-shrink-0 sticky top-0 h-screen overflow-y-auto">
        <div className="px-5 py-6 border-b border-white/8">
          <div className="font-serif text-[17px] text-[#FAF8F5] mb-1">7Hema Furniture</div>
          <div className="inline-flex px-2 py-0.5 rounded bg-[#B8935A]/20 text-[#D4B07A] text-[10px] font-bold uppercase tracking-wide capitalize">
            {session?.user.role}
          </div>
        </div>

        <nav className="flex-1 py-2">
          {NAV.map(item => {
            const active = item.href === '/admin'
              ? pathname === '/admin'
              : pathname.startsWith(item.href);
            return (
              <Link key={item.href} href={item.href}
                className={`flex items-center gap-3 px-5 py-3 text-sm transition-all border-l-2 ${active
                  ? 'text-[#D4B07A] bg-white/6 border-l-[#B8935A]'
                  : 'text-[#8A7868] border-l-transparent hover:text-[#FAF8F5] hover:bg-white/4'}`}>
                <span className="text-base">{item.icon}</span>
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-white/8 p-4 space-y-1">
          <div className="text-xs text-[#5A4A3A] truncate mb-2">{session?.user.name} · {session?.user.email}</div>
          <Link href="/" target="_blank" className="flex items-center gap-2 text-sm text-[#7A6858] hover:text-[#FAF8F5] transition-colors py-1.5 px-2 rounded hover:bg-white/5">
            🌐 View Store
          </Link>
          <button onClick={() => signOut({ callbackUrl: '/login' })}
            className="flex items-center gap-2 text-sm text-red-400 hover:text-red-300 transition-colors py-1.5 px-2 rounded hover:bg-red-500/10 w-full text-left">
            🚪 Sign Out
          </button>
        </div>
      </aside>

      {/* Main column */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        {/* Top header bar */}
        <header className="flex items-center justify-between px-8 py-3 bg-white/60 dark:bg-[#0E0904]/60 backdrop-blur border-b border-[#E8DDD0] dark:border-[#2A1F14] sticky top-0 z-30">
          {/* Current page breadcrumb */}
          <div className="text-sm text-gray-500 dark:text-[#5A4A3A] font-medium capitalize">
            {pathname === '/admin'
              ? 'Dashboard'
              : pathname.replace('/admin/', '').replace(/-/g, ' ')}
          </div>

          {/* Right controls */}
          <div className="flex items-center gap-2">
            <SaveProjectButton />
            <NotificationBell />
            <a
              href="/"
              target="_blank"
              className="hidden sm:flex items-center gap-1.5 text-xs text-[#8A7868] hover:text-[#FAF8F5] bg-white/0 hover:bg-white/8 transition-colors px-3 py-2 rounded-lg"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" />
              </svg>
              Store
            </a>
          </div>
        </header>

        <main className="flex-1 p-8 overflow-y-auto">{children}</main>
      </div>
    </div>
  );
}
