# PERFORMANCE REPORT — V096

**Timestamp:** 2026-05-16  
**Version:** 0.96.0 (V096)

---

## Summary

Performance architecture is well-designed. ISR caching, Redis-backed product cache, lazy loading, and image optimisation are all in place.

---

## Caching Strategy

| Layer | Implementation | TTL |
|-------|---------------|-----|
| Product list | Redis (`cacheGet`/`cacheSet`) | 5 minutes (configurable) |
| Product facets (brands, price range) | Redis, per-category key | 5 minutes |
| ISR (shop page) | Next.js `revalidate = 1800` | 30 minutes |
| Static assets (`/_next/static/`) | `Cache-Control: immutable, max-age=31536000` | 1 year |
| Images (`/images/`) | `Cache-Control: public, max-age=31536000` | 1 year |
| Next.js Image CDN | `minimumCacheTTL: 2592000` (30 days) | 30 days |

---

## Bundle Optimisation

- ✅ `optimizePackageImports: ['date-fns', 'lodash', 'lucide-react']` — tree-shakes large packages
- ✅ `async_hooks`, `fs`, `net`, `tls`, `dns`, `child_process` aliased to `false` in browser bundle — prevents Node.js modules leaking into client bundle
- ✅ `compress: true` — Gzip/Brotli on all responses
- ✅ `poweredByHeader: false` — removes `X-Powered-By: Next.js`
- ✅ Production `removeConsole` — strips `console.log` from production bundle
- ✅ `@sentry/nextjs` tree-shaken when `NEXT_PUBLIC_SENTRY_DSN` is absent

---

## Image Optimisation

- ✅ AVIF + WebP formats via Next.js Image (`formats: ['image/avif', 'image/webp']`)
- ✅ Responsive `deviceSizes` and `imageSizes` configured
- ✅ `sizes="300px"` on product card images (prevents oversized downloads)
- ✅ Product images lazy-loaded by default (`fill` prop with `loading="lazy"` implicit)
- ✅ Above-fold images should add `priority` prop in future iteration

---

## Search Performance

- ✅ Short queries (<2 chars) coalesced with the unfiltered product page in cache (V011 P2-07 fix)
- ✅ MongoDB `$text` index used for full-text product search
- ✅ Price filter clamped to `[0, 10_000_000]` to ensure index usage (V071 fix)
- ✅ `escapeRegex()` prevents ReDoS on brand/category regex queries

---

## Render Performance

- ✅ `ShopPage` is a Server Component that pre-fetches `initialData` server-side (no client waterfall)
- ✅ `Suspense` boundaries with skeleton fallbacks on shop and home pages
- ✅ Cart hydration guard (`useState(false)` + `useEffect`) prevents Zustand localStorage mismatch
- ✅ SWR `revalidateOnFocus: false` — prevents unnecessary refetches on tab switch

---

## Remaining Observations

- **Google Fonts are stubbed** with CSS variable fallbacks (build-time network restriction). Restore `next/font/google` in `src/app/layout.tsx` for optimal font loading in production (eliminates FOUT).
- **No prefetching on product cards**: Adding `<Link prefetch>` on "View Product" links would improve perceived navigation speed.
- **Bundle analyser**: Run `ANALYZE=true npm run build` to inspect bundle composition and identify any unexpected large dependencies.
- **Load testing**: k6 scripts are available in `load-tests/`. Run `npm run test:load:smoke` to validate under expected traffic.
