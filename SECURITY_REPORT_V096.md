# SECURITY REPORT — V096

**Timestamp:** 2026-05-16  
**Version:** 0.96.0 (V096)

---

## Summary

Security posture is strong. The codebase implements defence-in-depth across XSS, CSRF, rate limiting, RBAC, input sanitisation, and payment signature verification. No new critical vulnerabilities were introduced in V096. One access-control issue (BUG-03 in FIX_REPORT_V096.md) was corrected.

---

## Security Controls Verified

### Authentication & Session
- ✅ NextAuth v5 (beta.29) with Argon2id password hashing (`@node-rs/argon2`)
- ✅ TOTP-based MFA (`otplib`) with encrypted secrets (`MFA_ENCRYPTION_KEY`)
- ✅ JWT versioning — token revocation on password change
- ✅ Account lockout after configurable failed login attempts
- ✅ Session expiry and refresh token rotation

### Authorisation (RBAC)
- ✅ Fine-grained permission matrix in `src/lib/authz.ts`
- ✅ Roles: `customer`, `support`, `manager`, `staff` (alias), `admin`
- ✅ `requirePermission()` called in every protected route handler
- ✅ V096 FIX: Middleware `ADMIN_API` narrowed to avoid blocking legitimate customer API calls

### Input Validation & Sanitisation
- ✅ Zod schemas on all POST/PUT/PATCH bodies
- ✅ `sanitize()` and `sanitizeQuery()` strip XSS payloads on all string inputs
- ✅ `isomorphic-dompurify` used for HTML sanitisation
- ✅ ReDoS protection: `escapeRegex()` applied to brand/category filter inputs

### CSRF Protection
- ✅ Double-submit CSRF token (`X-CSRF-Token` header + `__csrf` cookie)
- ✅ `SameSite=Strict` on CSRF cookie (hardened in V064)
- ✅ Exempt list limited to payment callbacks and NextAuth internal routes

### Content Security Policy (CSP)
- ✅ Nonce-based `script-src` with `strict-dynamic`
- ✅ `frame-src` restricted to `https://accept.paymob.com`
- ✅ `object-src 'none'`, `base-uri 'self'`
- ✅ `Trusted-Types * allow-duplicates` — prevents DOM XSS from dangerouslySetInnerHTML

### Rate Limiting
- ✅ Redis-backed per-route rate limiters in `withErrorHandler()`
- ✅ Product search: 60 req/min per IP
- ✅ Auth routes: configurable limits
- ✅ Note: In-memory edge burst maps removed (V063) — Redis is the sole distributed limiter

### Payment Security
- ✅ Paymob HMAC-SHA512 signature verified on every callback
- ✅ Callback endpoint (`/api/paymob/callback`) is CSRF-exempt (server-to-server)
- ✅ Payment amounts verified server-side before order creation

### HTTP Security Headers
- ✅ `X-Frame-Options: DENY`
- ✅ `X-Content-Type-Options: nosniff`
- ✅ `Referrer-Policy: strict-origin-when-cross-origin`
- ✅ `Permissions-Policy: camera=(), microphone=(), geolocation=()`
- ✅ `Strict-Transport-Security` in production (2 years, includeSubDomains, preload)

### Image & Upload Security
- ✅ Image domain allowlist in `next.config.js` (`remotePatterns`)
- ✅ `isAllowedImageUrl()` validator on product image URLs
- ✅ `dangerouslyAllowSVG: false` on Next.js Image component

---

## Remaining Observations

- **Dependency vulnerabilities:** Run `npm audit` after installation to check for newly reported CVEs. `overrides` in `package.json` pin known-vulnerable transitive dependencies.
- **Secrets management:** `MFA_ENCRYPTION_KEY` and `NEXTAUTH_SECRET` must be rotated regularly and stored in a secrets manager (AWS Secrets Manager support is included via the optional `@aws-sdk/client-secrets-manager` dependency).
- **CSP `unsafe-inline` in style-src:** Necessary for compatibility with Radix UI inline styles. Consider migrating to CSS Modules or Emotion to eliminate this in a future version.
