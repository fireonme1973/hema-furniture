# HemaFinal — Merge Decisions (File-by-File)

Each file was analyzed independently. The best version was chosen (or both merged) based on correctness, security, and features.

## Files Only in Project 1 → Added as-is
| File | Why Kept |
|------|----------|
| `src/components/ui/*.tsx` (56 files) | Complete shadcn/ui library — P2 had only Skeleton.tsx |
| `src/hooks/use-mobile.tsx` | Missing in P2 |
| `src/hooks/use-toast.ts` | Missing in P2 |
| `src/App.tsx` / `src/main.tsx` / `src/index.css` | Vite/SPA entry points |
| `src/pages/not-found.tsx` | Missing in P2 |
| `dev-server.mjs` | Custom dev server for Replit/non-standard envs |
| `vite.config.ts` | Vite configuration |
| `index.html` | HTML entry point |
| `src/lib/empty-loader.cjs` | Required by jsdom CSS fix |
| `components.json` | shadcn/ui config |
| `PROJECT_SUMMARY.md` | Documentation |
| `public/favicon.svg`, `public/robots.txt` | Missing in P2 |

## Files Only in Project 2 → Added as-is
| File | Why Kept |
|------|----------|
| `package-lock.json` | Lockfile (P2 only) |

## Files in Both — Decision Per File

| File | Winner | Reason |
|------|--------|--------|
| `package.json` | **MERGED** | P2 base (all test/docker/backup scripts) + P1's `dev:server` (node dev-server.mjs) + P1's `start -p $PORT` (dynamic port) |
| `.env.local` | **MERGED** | P2's complete env vars (NEXTAUTH_URL, Redis, Cloudinary, SMTP, Paymob) + P1's descriptive comments |
| `next-env.d.ts` | **P1** | Has extra `navigation-types/compat` reference — more complete |
| `sentry.*.config.ts` | **P2** | Version 0.96.0 (newer, aligned) |
| `start.sh` | **P1** | Portable paths, handles missing mongod, .env guard, colored output — much more robust |
| `next.config.js` | **MERGED** | P2's `X-Frame-Options: DENY` (stricter) + P1's jsdom CSS fix (prevents dev 500 errors) |
| `src/middleware.ts` | **MERGED** | P2's security posture (DENY, COOP/COEP always on, upgrade-insecure always) + P1's dev/prod CSP split (prevents Next.js hot-reload breakage) |
| `src/lib/sanitize.ts` | **MERGED** | P1's server-safe approach (regex on server, no jsdom crash) + P2's security contract docs + operator stripping |
| `src/app/(store)/shop/page.tsx` | **P1** | Next.js 15 fix — `searchParams` typed as `Promise<>` and awaited correctly |
| `src/components/shop/ShopPage.tsx` | **P1** | SWR `fallbackData` from server-side `initialData` — eliminates client-side waterfall on first load |
| `src/app/admin/layout.tsx` | **P1** | Has Analytics link (`/admin/analytics`) in sidebar — P2 removed it |
| `src/app/admin/orders/page.tsx` | **P1** | Date range presets, debounced search with Highlight, period summary (revenue/count/avg) — P2 had basic status filter only |
| `src/app/admin/users/page.tsx` | **P1** | Avatar component, Highlight search, order status colors, two-tab layout with customer analytics — P2 had basic role management only |
| `src/app/api/v1/orders/route.ts` | **P1** | `emitNotification()` for real-time admin panel updates on new orders |
| `src/app/api/v1/orders/[id]/route.ts` | **P1** | `emitNotification()` on status changes and cancellations |
| `MERGE_REPORT.md` | **P2** | Version 0.96.0 (newer) |

## Summary of Security Decisions

| Setting | Choice | Reason |
|---------|--------|--------|
| `X-Frame-Options` | **DENY** (P2) | Prevents all third-party framing; `frame-ancestors 'self'` in CSP is modern equivalent |
| `script-src` in dev | **unsafe-inline/eval** (P1) | Next.js hot-reload breaks with `strict-dynamic` in dev |
| `script-src` in prod | **nonce + strict-dynamic** (P2) | Maximum security — no CDN trust |
| `COOP/COEP` | **Always** (P2) | Consistent security behavior across all environments |
| `upgrade-insecure-requests` | **Always** (P2) | No reason to skip this |
| `sanitize.ts` server | **Regex fallback** (P1) | No jsdom → no dev RSC 500 errors |
| `sanitize.ts` browser | **DOMPurify** (both) | Handles obfuscated XSS better than regex |
