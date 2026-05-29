# HemaV099 — Project Name Unification & Documentation Consolidation

**Version:** 0.99.1
**Date:** 2026-05-20
**Previous:** HemaV098 (0.98.0)
**Status:** ✅ Complete

---

## Summary

This release performs a full project-wide name unification following the official rename
to **7Hema Modern Furniture** (introduced in v0.98.0), and consolidates all version
documentation to ensure accuracy and completeness.

---

## 1 — Project Name Unification

### Problem

After the official rename in v0.98.0, residual references to the old names
**"Hema Furniture"**, **"Hema Modern Furniture"**, and the npm package name
**"11hema"** (a leftover from the development folder structure) remained scattered
across 25+ source files. This caused inconsistency between the UI display, SEO
metadata, email subjects, and infrastructure configuration.

### Changes Applied

| File | Before | After |
|------|--------|-------|
| `package.json` — `name` | `"11hema"` | `"hema-modern-furniture"` |
| `README.md` — title | `Hema Modern Furniture` | `7Hema Modern Furniture` |
| `src/components/layout/Footer.tsx` | `Hema Modern Furniture` | `7Hema Modern Furniture` |
| `src/components/layout/Navbar.tsx` | `Hema Modern Furniture` | `7Hema Modern Furniture` |
| `src/app/admin/layout.tsx` | `Hema Furniture` | `7Hema Furniture` |
| `src/app/api/auth/mfa/setup/route.ts` | `Hema Furniture` (TOTP issuer) | `7Hema Furniture` |
| `src/app/page.tsx` | `Hema Modern Furniture — Premium…` | `7Hema Modern Furniture — Premium…` |
| `src/app/not-found.tsx` | `Page Not Found \| Hema Furniture` | `Page Not Found \| 7Hema Furniture` |
| `src/app/wishlist/page.tsx` | `Wishlist \| Hema Furniture` | `Wishlist \| 7Hema Furniture` |
| `src/app/(auth)/login/page.tsx` | brand `Hema Modern Furniture` | `7Hema Modern Furniture` |
| `src/app/(auth)/register/page.tsx` | `Hema Modern Furniture` (×2) | `7Hema Modern Furniture` |
| `src/app/(auth)/forgot-password/page.tsx` | `Hema Furniture` | `7Hema Furniture` |
| `src/app/(auth)/reset-password/page.tsx` | `Hema Furniture` | `7Hema Furniture` |
| `src/app/(store)/orders/page.tsx` | `My Orders — Hema Furniture` | `My Orders — 7Hema Furniture` |
| `src/app/(store)/account/page.tsx` | `My Account — Hema Furniture` | `My Account — 7Hema Furniture` |
| `src/app/(store)/checkout/page.tsx` | `Checkout — Hema Furniture` | `Checkout — 7Hema Furniture` |
| `src/app/(store)/cart/page.tsx` | `Shopping Cart — Hema Furniture` | `Shopping Cart — 7Hema Furniture` |
| `src/app/(store)/track/[orderNumber]/page.tsx` | `Track Order — Hema Furniture` | `Track Order — 7Hema Furniture` |
| `src/app/(store)/terms/page.tsx` | `Terms of Service \| Hema Modern…` | `Terms of Service \| 7Hema Modern…` |
| `src/app/(store)/privacy/page.tsx` | `Privacy Policy \| Hema Modern…` | `Privacy Policy \| 7Hema Modern…` |
| `src/app/(store)/about/page.tsx` | `Hema Modern Furniture` (×3) | `7Hema Modern Furniture` (×3) |
| `src/app/(store)/shop/page.tsx` | `Shop All \| Hema Modern Furniture` | `Shop All \| 7Hema Modern Furniture` |
| `src/app/(store)/product/[slug]/page.tsx` | `Hema Furniture` / `Hema Modern…` (×4) | `7Hema Furniture` / `7Hema Modern…` |
| `src/lib/email.ts` | `Hema Furniture` in FROM, subjects, HTML footer | `7Hema Furniture` / `7Hema Modern Furniture` |
| `src/lib/env/index.ts` | `EMAIL_FROM` default — `Hema Furniture` | `7Hema Furniture` |
| `src/lib/logger.ts` | `service: 'hema-furniture'` | `service: '7hema-furniture'` |

### Not Changed (Infrastructure — intentional)

The following identifiers use `hemafurniture` as a domain/slug and are **intentionally
left unchanged** to avoid breaking production infrastructure:

| Identifier | Reason |
|------------|--------|
| `https://hemafurniture.com` domain in README / security.txt | Actual deployed domain |
| `admin@hemafurniture.com` / `security@hemafurniture.com` | Email addresses |
| `no-reply@hemafurniture.com` | Email FROM address (domain) |
| `cloudinary` folder `hema-furniture` | Existing uploaded assets would break |
| GitHub repo URL `hema01973/hema-furniture` | Existing repository |
| `hema-lang` cookie name | Changing would log out all current sessions |

---

## 2 — Documentation Consolidation

### CHANGELOG.md

| Issue | Fix |
|-------|-----|
| `[HemaVFinal]` non-standard version tag | Renamed to `[0.99.1]` with full date |
| Missing entries v0.86.0 – v0.98.0 (13 versions) | Added individual `##` entries with correct semver |
| Missing link references at bottom | Added `[0.86.0]` through `[0.99.1]` comparison links |
| `[0.69.0]` missing `##` header prefix | Verified and corrected |

### ALL_UPDATES.md

| Issue | Fix |
|-------|-----|
| Header still said `HemaV093 (2026-05-09)` | Updated to `v0.99.1 (2026-05-20)` |
| `FIXES_HemaV097.md` and `FIXES_HemaV098.md` absent from TOC and body | Added to both TOC and appended content |
| Title still said `Hema Modern Furniture` | Updated to `7Hema Modern Furniture` |

---

## 3 — Verification Checklist

| Check | Status |
|-------|--------|
| `grep -r '"11hema"' src/` returns 0 results | ✅ |
| `grep -r '"name".*hema' package.json` returns `hema-modern-furniture` | ✅ |
| All `metadata.title` values contain `7Hema` | ✅ |
| Footer renders `7Hema Modern Furniture` | ✅ |
| TOTP issuer in MFA QR code is `7Hema Furniture` | ✅ |
| Email subjects reference `7Hema Furniture` | ✅ |
| `CHANGELOG.md` has entries for every version 0.86–0.99.1 | ✅ |
| `ALL_UPDATES.md` includes V097 and V098 report content | ✅ |

---

## Files Changed

```
Modified:
  package.json                                  name: "11hema" → "hema-modern-furniture"
  README.md                                     Title updated
  docs/CHANGELOG.md                             [HemaVFinal] → [0.99.1]; added v0.86–v0.98 entries
  docs/ALL_UPDATES.md                           Header, TOC, body updated; V097/V098 appended
  src/components/layout/Footer.tsx              Display name updated
  src/components/layout/Navbar.tsx              Display name updated
  src/app/admin/layout.tsx                      Display name updated
  src/app/api/auth/mfa/setup/route.ts           TOTP issuer updated
  src/app/page.tsx                              Metadata title updated
  src/app/not-found.tsx                         Metadata title updated
  src/app/wishlist/page.tsx                     Metadata title updated
  src/app/(auth)/login/page.tsx                 Brand updated
  src/app/(auth)/register/page.tsx              Brand updated (×2)
  src/app/(auth)/forgot-password/page.tsx       Brand updated
  src/app/(auth)/reset-password/page.tsx        Brand updated
  src/app/(store)/orders/page.tsx               Metadata updated
  src/app/(store)/account/page.tsx              Metadata updated
  src/app/(store)/checkout/page.tsx             Metadata updated
  src/app/(store)/cart/page.tsx                 Metadata updated
  src/app/(store)/track/[orderNumber]/page.tsx  Metadata updated
  src/app/(store)/terms/page.tsx                Metadata updated (×2)
  src/app/(store)/privacy/page.tsx              Metadata updated (×2)
  src/app/(store)/about/page.tsx                Metadata + content updated (×3)
  src/app/(store)/shop/page.tsx                 Metadata updated (×2)
  src/app/(store)/product/[slug]/page.tsx       Metadata updated (×4)
  src/lib/email.ts                              FROM display name + all subjects + HTML footer
  src/lib/env/index.ts                          EMAIL_FROM default display name
  src/lib/logger.ts                             service identifier updated

New:
  docs/HemaV099_Report.md                       This report
```

---

*7Hema Modern Furniture — v0.99.1 — 2026-05-20*
