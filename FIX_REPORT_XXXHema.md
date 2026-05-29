# XXXHema Fix Report
**Version:** XXXHema-V096 (package version: 0.96.0)  
**Date:** 2026-05-16  
**Base:** CVHema-1.0.0 → XXXHema-V096  
**All prior fixes (V036–V096) carry forward unchanged.**

---

## Summary

XXXHema adds a public Categories API (`GET /api/v1/categories`), connects the
shop filter sidebar to it dynamically, and unifies the entire project to V096.

---

## New Features

### XXX-01 — Public Categories API

**Endpoint:** `GET /api/v1/categories`  
**File:** `src/app/api/v1/categories/route.ts` *(new)*

**Query parameters:**

| Param | Default | Description |
|-------|---------|-------------|
| `includeCount` | `false` | Attach per-category product count (one aggregation pipeline) |
| `activeOnly`   | `true`  | Filter to `isActive: true` categories only |

**Response shape:**
```json
{
  "success": true,
  "data": {
    "categories": [
      {
        "id":           "builtin:living",
        "slug":         "living",
        "nameEn":       "Living Room",
        "nameAr":       "غرفة المعيشة",
        "isActive":     true,
        "sortOrder":    0,
        "isBuiltin":    true,
        "productCount": 14
      }
    ]
  }
}
```

**Behaviour:**
- Always returns the 5 builtin categories (from `PRODUCT_CATEGORIES` constant).
- Merges in any admin-managed custom categories from the `Category` collection.
- Builtin slugs can be overridden by a DB row with the same slug (allows admin relabelling of display names / sort order).
- Results are sorted by `sortOrder ASC`, then `nameEn ASC`.
- Responses are cached for **5 minutes** (2 minutes when `includeCount=true`).
- Rate-limited at **60 req/60 s per IP**.
- No authentication required (public endpoint).

---

### XXX-02 — Dynamic Shop Filter Sidebar

**File:** `src/components/shop/ShopPage.tsx` *(rewritten)*

- Replaced the hardcoded `CATS` array with the new `useCategories()` SWR hook.
- Shows a skeleton loader while categories are fetching from the API.
- Falls back silently to `PRODUCT_CATEGORIES` constant if the API call fails.
- Mobile: renders horizontal pill buttons above the product grid.
- Desktop: radio list in the sticky sidebar (unchanged layout).
- Pagination improved with prev/next arrow buttons and smart ellipsis display.
- "Clear all filters" link appears when no products are found.

---

### XXX-03 — `useCategories` SWR Hook

**File:** `src/hooks/useProducts.ts` *(appended)*

```ts
useCategories({ includeCount?, activeOnly? }: Options & SWRConfiguration)
```

- `dedupingInterval: 300_000` — matches the server cache TTL; no redundant fetches.
- `revalidateOnFocus: false` — avoids unnecessary refetches on tab switch.
- `revalidateOnReconnect: true` — refreshes after a network interruption.

---

### XXX-04 — Smart Cache Invalidation

**File:** `src/services/product.service.ts` *(updated)*

- `invalidateProductCache()` now dynamically fetches custom category slugs from DB
  and appends them to the facet cache invalidation list. Previously only the 5
  hardcoded slugs were busted.
- Added `invalidateCategoriesCache()` — invalidates all 4 variants of the
  `categories:list|…` cache key.

**File:** `src/app/api/v1/admin/categories/route.ts` *(updated)*

- `POST`, `PATCH`, `DELETE` now call `invalidateCategoriesCache()` after each
  successful write so the public endpoint reflects changes within seconds.

---

### XXX-05 — Version Unification to V096

| File | Before | After |
|------|--------|-------|
| `package.json` | `name: cvhema, version: 1.0.0` | `name: xxxhema, version: 0.96.0` |
| `VERSION` | `CVHema-1.0.0` | `XXXHema-V096` |
| `src/instrumentation.ts` | fallback `'0.94.0'` (×2) | `'0.96.0'` (×2) |

---

## Files Changed

| File | Change |
|------|--------|
| `src/app/api/v1/categories/route.ts` | **NEW** — public categories endpoint |
| `src/hooks/useProducts.ts` | Added `useCategories` hook + `PublicCategory` import |
| `src/components/shop/ShopPage.tsx` | Rewritten — dynamic categories, mobile pills, improved pagination |
| `src/services/product.service.ts` | Dynamic invalidation + `invalidateCategoriesCache()` |
| `src/app/api/v1/admin/categories/route.ts` | Cache bust on POST/PATCH/DELETE |
| `src/instrumentation.ts` | Version 0.94.0 → 0.96.0 |
| `package.json` | name + version unified |
| `VERSION` | Updated |

---

## End-to-End Test Scenario

1. Start app: `npm run dev`
2. Visit `/shop` → sidebar shows the 5 builtin categories (loaded from API).
3. Select "Bedroom" → product grid filters to `category.main = bedroom`.
4. Open `/admin/categories` (admin login required).
5. Add a custom category: slug=`sale-items`, EN=`Sale Items`, AR=`عروض`.
6. Visit `/shop` → within ~5 s "Sale Items" appears in the sidebar
   (cache busted immediately by the PATCH handler; SWR revalidates on reconnect).
7. Use the search bar — pagination resets to page 1 on every keystroke.
8. Resize to mobile — horizontal pill buttons replace the sidebar.

---

## Backward Compatibility

- Existing URLs (`/shop?category=bedroom`) continue to work unchanged.
- The product creation API still validates against `CATEGORY_VALUES` enum;
  custom categories are for display grouping, not product categorisation.
- No DB migrations required — the `Category` collection is created on first write.
