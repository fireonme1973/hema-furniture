# CVHema Fix Report
**Version:** CVHema-1.0.0  
**Date:** 2026-05-16  
**Base:** VHema V0.96.0 (XVHema export)

---

## Summary

CVHema is the production-ready rename and hardening of the VHema project.  
All V096 fixes carry forward. This report documents the **additional** CVHema changes.

---

## Fixes & Additions

### CVH-01 — Admin Categories Page (MISSING PAGE ADDED)

**Severity:** High — `/admin/categories` returned a 404  
**Root cause:** Admin nav in `layout.tsx` linked to `/admin/categories` was never built.  
**Fix:**
- Created `src/app/admin/categories/page.tsx` — full CRUD UI: add/edit/delete custom categories with English + Arabic names, slugs, and active/sort-order fields.
- Created `src/app/api/v1/admin/categories/route.ts` — REST CRUD (`GET`, `POST`, `PATCH`, `DELETE`) protected by the existing `requirePermission` guard.
- Added `Category` Mongoose model to `src/lib/mongodb.ts` with unique `slug` index and TTL-indexed active/sort fields.

**Scope of change:**
```
src/app/admin/categories/page.tsx            (NEW)
src/app/api/v1/admin/categories/route.ts     (NEW)
src/lib/mongodb.ts                           (appended CategorySchema + export)
src/app/admin/layout.tsx                     (Categories added to NAV array)
```

---

### CVH-02 — Admin Nav Completeness

**Severity:** Low — Categories item was silently absent  
**Fix:** Added `{ href: '/admin/categories', icon: '🗂️', label: 'Categories' }` between Products and Orders in the `NAV` array in `src/app/admin/layout.tsx`.

---

### CVH-03 — Project Rename & Version Bump

**File:** `package.json`, `VERSION`  
**Change:** `name` → `cvhema`, `version` → `1.0.0`, `description` updated.  
**VERSION file:** `CVHema-1.0.0`

---

## Carried-Forward Fixes (V096 / XVHema)

| ID | Issue | File |
|----|-------|------|
| V096-01 | Removed wrong `/shop` → `/store/shop` redirects | `next.config.js` |
| V096-02 | Deleted routing conflict `src/app/(store)/page.tsx` | deleted |
| V096-03 | Narrowed `ADMIN_API` in middleware (removed `/api/v1/users`) | `src/middleware.ts` |
| V096-04 | Unified version constant to `0.96.0` everywhere | multiple |

---

## Environment Configuration

`.env.local` template ships with all required variables:

| Variable | Notes |
|----------|-------|
| `MONGODB_URI` | MongoDB Atlas connection string |
| `NEXTAUTH_SECRET` | 32-byte random hex |
| `NEXTAUTH_URL` | App origin |
| `MFA_ENCRYPTION_KEY` | 64-char hex (256-bit AES) |
| `AUDIT_HMAC_SECRET` | 32-byte hex for audit log signing |
| `SESSION_SECRET` | Express/cookie secret |
| `REDIS_URL` | Optional — in-memory fallback used if absent |
| `PAYMOB_*` | Payment gateway credentials |

---

## Testing Notes

**Admin categories flow:**
1. Sign in as `admin` or `manager` role.
2. Navigate to `/admin/categories`.
3. Add a custom category (e.g. slug=`bedrooms`, EN=`Bedrooms`, AR=`غرف نوم`).
4. Verify it appears in the table.
5. Edit the sort order → save → table reflects new order.
6. Delete → confirmation prompt → row removed.

**Built-in categories** (living, bedroom, dining, office, outdoor) are displayed as read-only reference because they are hardcoded in the product validation enum in `next.config.js`-adjacent schema constants.

---

## File Count

| Scope | Count |
|-------|-------|
| Files added | 2 |
| Files modified | 3 |
| Files deleted | 0 |
| Total project files | ~340 |
