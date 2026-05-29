# CHANGELOG — V096

**Release Date:** 2026-05-16  
**Version:** 0.96.0

---

## [0.96.0] — 2026-05-16

### Fixed

#### CRITICAL: Shop Now Page — Infinite Redirect / 404 (`next.config.js`)
- **Problem:** Clicking "Shop Now" (navigating to `/shop`) triggered a permanent redirect to `/store/shop`, a URL that does not exist in the application.
- **Root cause:** `next.config.js` had two redirect rules using `/store/shop` as the destination. The `(store)` folder in `src/app/(store)/` is a Next.js App Router **route group** — parenthesised folders are invisible in URLs and do not add path segments. The shop page at `src/app/(store)/shop/page.tsx` resolves to `/shop`, not `/store/shop`.
- **Fix:** Removed the two incorrect redirect rules:
  - `{ source: '/shop', destination: '/store/shop', permanent: true }` — **deleted**
  - `{ source: '/shop/:path*', destination: '/store/shop/:path*', permanent: true }` — **deleted**

#### CRITICAL: Build Error — Duplicate Root Route (`src/app/(store)/page.tsx`)
- **Problem:** Next.js 15 throws a build-time error when two `page.tsx` files resolve to the same URL. Both `src/app/page.tsx` and `src/app/(store)/page.tsx` mapped to `/`.
- **Root cause:** Both files imported the same `HomePage` component. The `(store)` route group makes the path invisible, causing a collision.
- **Fix:** Deleted `src/app/(store)/page.tsx`. The canonical home page at `src/app/page.tsx` is retained.

#### HIGH: Customer Wishlist Sync Blocked by Middleware (`src/middleware.ts`)
- **Problem:** Authenticated customers could not sync their wishlist across devices. The `WishlistSync` component in `providers.tsx` calls `GET /api/v1/users/wishlist/sync`, but this request was rejected at the middleware layer with a 401/403.
- **Root cause:** `ADMIN_API = [..., '/api/v1/users']` caused the middleware to require admin role for **all** paths starting with `/api/v1/users`, including customer-accessible wishlist routes.
- **Fix:** Removed `'/api/v1/users'` from the `ADMIN_API` array. Route handlers still enforce correct permissions via `requirePermission()`.

### Changed

- **Version:** Unified to `0.96.0` / V096 across `package.json` and `VERSION`.
- **`next.config.js` header comment:** Updated from `V073` to `V096`.
- **`src/middleware.ts` comment:** Updated `ADMIN_API` documentation to reflect narrowed scope.

---

## Previous Releases (inherited)

- `0.94.0` (V094) — RSC-based shop page with ISR; Suspense skeleton; product facets
- `0.93.0` (V093) — See `HemaV093_Report.md`
- `0.92.0` (V092) — See `HemaV092_Report.md`
- `0.91.0` (V091) — See `HemaV091_Report.md`
- `0.90.0` (V090) — See `HemaV090_Report.md`
- `0.89.0` (V089) — See `HemaV089_Report.md`
- Earlier — See `FIXES_ALL_VERSIONS.md` and individual `HemaV0XX_Report.md` files
