# FIX REPORT — V096

**Timestamp:** 2026-05-16  
**Version:** 0.96.0 (V096)  
**Engineer:** Senior Full-Stack Engineer (Automated Audit)

---

## Summary

4 bugs were identified and fixed during the V096 audit. 2 were critical (page-breaking), 1 was a functional regression, and 1 was a routing architecture conflict.

---

## Bugs Found & Fixed

### BUG-01 — CRITICAL: Shop Now Page Returns 404 / Redirect Loop

**File:** `next.config.js`  
**Severity:** Critical — Shop Now page completely inaccessible for all users

**Root Cause:**  
`next.config.js` contained the following redirects:
```js
{ source: '/shop', destination: '/store/shop', permanent: true },
{ source: '/shop/:path*', destination: '/store/shop/:path*', permanent: true },
```
The `(store)` directory in `src/app/(store)/` is a **Next.js App Router route group**. Route groups (parenthesised folders) are organisational only — they do **not** appear in the URL. The shop page at `src/app/(store)/shop/page.tsx` resolves to the URL `/shop`, not `/store/shop`.

The redirect sent every user clicking "Shop Now" from `/shop` → `/store/shop`, a route that does not exist, resulting in a 404 or infinite redirect loop depending on browser cache state.

**Fix Applied:**  
Removed both `/shop` and `/shop/:path*` redirect rules from `next.config.js`.

**Files Modified:** `next.config.js`

---

### BUG-02 — CRITICAL: Root Page Routing Conflict (Build Error in Next.js 15)

**File:** `src/app/(store)/page.tsx`  
**Severity:** Critical — causes Next.js 15 build failure ("parallel pages resolving to the same path")

**Root Cause:**  
Both `src/app/page.tsx` and `src/app/(store)/page.tsx` existed simultaneously. Since `(store)` is an invisible route group, both pages mapped to the URL `/`. Next.js 15 raises a build error when two `page.tsx` files resolve to the same path.

**Fix Applied:**  
Deleted `src/app/(store)/page.tsx`. The canonical home page at `src/app/page.tsx` (which imports the same `HomePage` component) is retained.

**Files Modified (deleted):** `src/app/(store)/page.tsx`

---

### BUG-03 — HIGH: Wishlist Sync API Blocked for Authenticated Customers

**File:** `src/middleware.ts`  
**Severity:** High — logged-in customers could not sync their wishlist across devices

**Root Cause:**  
The middleware constant `ADMIN_API` included `'/api/v1/users'`:
```ts
const ADMIN_API = ['/api/v1/analytics', '/api/v1/upload', '/api/v1/admin', '/api/v1/users'];
```
The middleware's admin check blocks any non-admin user from reaching paths that start with any `ADMIN_API` entry. Since `/api/v1/users/wishlist/sync` and `/api/v1/users/wishlist` both start with `/api/v1/users`, authenticated customers (role: `customer`) were rejected at middleware before their requests reached the route handler.

The route handlers at `/api/v1/users/wishlist/*` already use `requirePermission('manage:wishlist:own')` which correctly allows customers. The middleware-layer block was overly broad and incorrect.

**Fix Applied:**  
Removed `'/api/v1/users'` from the `ADMIN_API` array. Admin-only user management routes (e.g. `GET /api/v1/users`, `PATCH /api/v1/users/[id]`) are still protected by `requirePermission('manage:users')` at the handler level.

**Files Modified:** `src/middleware.ts`

---

### BUG-04 — LOW: Version Inconsistency (0.94.0 in package.json / VERSION)

**Files:** `package.json`, `VERSION`  
**Severity:** Low — inconsistent version labelling

**Root Cause:**  
`package.json` declared version `0.94.0` and the `VERSION` file contained `0.94.0`, while the codebase was already at V094/V095 patch level and needed to be unified to V096.

**Fix Applied:**  
Updated `package.json` `"version"` field to `"0.96.0"`. Updated `VERSION` file to `0.96.0`.

**Files Modified:** `package.json`, `VERSION`

---

## Files Modified

| File | Change |
|------|--------|
| `next.config.js` | Removed wrong `/shop` and `/shop/:path*` redirects; updated header comment to V096 |
| `src/middleware.ts` | Removed `'/api/v1/users'` from `ADMIN_API`; added explanatory comment |
| `src/app/(store)/page.tsx` | **Deleted** — routing conflict with `src/app/page.tsx` |
| `package.json` | Updated `version` from `0.94.0` to `0.96.0` |
| `VERSION` | Updated from `0.94.0` to `0.96.0` |

---

## Remaining Risks

- **Redis / MongoDB not configured in production:** The `.env.local` points to `mongodb://localhost:27017/hema_build_test`. A real `MONGODB_URI` and `REDIS_URL` are required before deploying.
- **Paymob credentials absent:** Payment flow requires `PAYMOB_API_KEY`, `PAYMOB_INTEGRATION_ID`, and `PAYMOB_HMAC_SECRET` in the production environment.
- **Google Fonts stubbed out:** Font loading falls back to CSS variables without a real font import. For production, restore `next/font/google` imports in `src/app/layout.tsx`.
- **Sentry DSN not set:** Error tracking is disabled until `NEXT_PUBLIC_SENTRY_DSN` is configured.
