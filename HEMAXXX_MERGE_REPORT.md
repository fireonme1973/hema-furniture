# Hemaxxx — Merge Report

**Merged from:** HemaK (security branch) + HemaV100 (feature branch)  
**Version:** 1.0.1-hemaxxx  
**Date:** 2026-05-25

---

## Merge Strategy

**Base project:** HemaK (chosen because it contains newer security fixes: LOW-11, LOW-12, LOW-13, MED-4, MED-6, MED-8, MED-9, HIGH-1, HIGH-3)

All 626 shared files were preserved from HemaK. Only the 7 differing files were merged manually. 5 files exclusive to HemaK were retained.

---

## Files Merged

### 1. `next.config.js` ✅ FULLY MERGED
| Fix | Source | Description |
|-----|--------|-------------|
| FIX LOW-13 | HemaK | Wildcard Replit origins gated to dev-only — production trusts no Replit wildcard unless `REPLIT_DEV_DOMAIN` is set |
| V096 FIX-CRIT-01/02 | HemaV100 | Removed broken `/shop → /store/shop` redirects that caused infinite redirect loops |
| ESM transpile comment | HemaV100 | `next-auth v5 + @auth/core` transpile documentation |
| Inline comments | HemaV100 | Better explanatory comments on allowed origins |

### 2. `src/lib/email.ts` ✅ FULLY MERGED
| Fix | Source | Description |
|-----|--------|-------------|
| `SafeHtml` branded type | HemaK | Compile-time XSS enforcement — raw strings cannot be interpolated without `s()` |
| Promise-mutex for SMTP | HemaK | FIX MED-4: prevents race condition creating duplicate transports |
| Credential rotation | HemaK | `clearTransporterCache()` resets both singleton and in-flight promise |
| `sendPasswordResetEmail(name)` | HemaK | Includes recipient name + security warning |
| `sendWelcomeEmail()` | HemaV100 | ✨ NEW — welcome email with WELCOME10 coupon |
| `sendPaymentFailedEmail()` | HemaV100 | ✨ NEW — payment failure notification to customer |
| `sendRefundEmail()` | HemaV100 | ✨ NEW — refund confirmation with amount |
| `sendAdminPaymentAlert()` | HemaV100 | ✨ NEW — admin alert on payment failure |

> All 4 new functions use HemaK's `s()` SafeHtml wrapper for XSS safety (improvement over V100).

### 3. `src/app/api/v1/admin/seed/route.ts` ✅ FULLY MERGED
| Fix | Source | Description |
|-----|--------|-------------|
| `SEED_ADMIN_KEY` second factor | HemaK | FIX MED-9: requires extra header in production when `ALLOW_SEED=true` |
| 404 in production (not 403) | HemaK | Prevents route enumeration — attacker cannot confirm route exists |
| Audit log on seed execution | HemaK | Every seed run is logged to tamper-evident audit trail |
| 5 new products | HemaV100 | ✨ NEW — Nordic Bookshelf, Petra Wardrobe, Aria Dining Chairs ×4, Loft Executive Desk, Porto Outdoor Set |
| Atlas Dining Table description | HemaV100 | Added "Seats 6–10" to description |

### 4. `src/app/api/v1/orders/claim/[token]/route.ts` ✅ KEPT HemaK
**Decision:** HemaK wins. Replaced SHA-256 with **HMAC-SHA256** (FIX MED-6) — prevents offline brute-force attacks if DB is breached. HemaV100 used plain SHA-256.

Includes migration script `scripts/migrate-claim-token-hashes.mjs` (HemaK-exclusive).

### 5. `src/lib/auth.ts` ✅ KEPT HemaK
**Decision:** HemaK wins. Fixes:
- **LOW-11:** Returns generic `ACCOUNT_LOCKED` code instead of revealing lock duration to attackers
- **LOW-12:** `permissionVersion ?? jwtVersion ?? 0` fallback for schema migration compatibility

### 6. `src/lib/field-encryption.ts` ✅ KEPT HemaK
**Decision:** HemaK wins. FIX HIGH-1: throws in production when `ORDER_ENCRYPTION_KEY` is missing (HemaV100 only logged a warning, silently storing PII as plaintext).

### 7. `src/lib/rate-limit.ts` ✅ KEPT HemaK
**Decision:** HemaK wins. FIX MED-8: distributed rate-limit degradation handling:
- Conservative 25% limit in production fallback mode
- `RATE_LIMIT_DEGRADED` warning with throttled logging (1/min)
- Auto-recovery logging when Redis reconnects
- `RATE_LIMIT_PERMISSIVE_FALLBACK=true` escape hatch for monolithic deployments

---

## Files Retained from HemaK (not in HemaV100)

| File | Description |
|------|-------------|
| `SECURITY_FIXES.md` | Security audit documentation |
| `scripts/add-claim-token-indexes.mjs` | MongoDB index creation for claim tokens |
| `scripts/migrate-claim-token-hashes.mjs` | Migration: SHA-256 → HMAC-SHA256 for claim tokens |
| `src/app/api/v1/orders/claim/[token]/route-dual-format.ts` | Dual-format route for backward compatibility |
| `src/lib/mongodb-order-schema-indexes.snippet.ts` | Index definitions snippet |

---

## Summary

- **Security:** 100% of HemaK security fixes preserved (LOW-11, LOW-12, LOW-13, MED-4, MED-6, MED-8, MED-9, HIGH-1, HIGH-3)
- **Features:** +5 new products, +4 new email functions, +V096 shop redirect fix
- **Breaking changes:** None — all changes are backward compatible
- **Migration needed:** Run `node scripts/migrate-claim-token-hashes.mjs` if upgrading from a version using SHA-256 claim tokens
