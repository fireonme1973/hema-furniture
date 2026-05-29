# Security Policy

## Supported Versions

| Version | Supported         |
|---------|-------------------|
| 15.x    | ✅ Active          |
| 14.x    | 🔧 Security only  |
| < 14    | ❌ No support     |

## Reporting a Vulnerability

**Do not open a public GitHub issue for security vulnerabilities.**

Email **security@hemafurniture.com** with:
1. Description of the vulnerability
2. Steps to reproduce
3. Potential impact

You will receive acknowledgement within **48 hours**.
Critical issues patched within **7 days**.

---

## Security Controls (V037)

| Control | Implementation |
|---------|---------------|
| Secrets | Validated at startup — blocklist rejects known-insecure defaults, `process.exit(1)` on failure |
| CSP | Nonce-based per-request, `strict-dynamic`, no `unsafe-inline` in production + `report-uri` for violation monitoring |
| Rate limiting | Redis sliding-window, **fail-closed** on all auth routes |
| Password hashing | `@node-rs/argon2` — argon2id (memoryCost=64MiB, timeCost=3, parallelism=4) — OWASP recommended |
| MFA | TOTP via `otplib` + individually argon2id-hashed backup codes |
| Migration | Legacy bcrypt hashes (`$2b$`) require password reset — no silent fallback in production |
| Sessions | NextAuth JWT in `HttpOnly` + `Secure` + `SameSite=Lax` cookies |
| Input validation | Zod schemas on every API route |
| Email sanitisation | DOMPurify server-side via jsdom |
| Order IDs | Atomic MongoDB `$inc` counter — no race conditions |
| DB credentials | Required in production — startup fails otherwise |
| IP spoofing | `X-Forwarded-For` trusted only behind Vercel, Cloudflare, or `TRUST_PROXY=true` |
| Webhooks | Paymob HMAC-SHA512 via `crypto.timingSafeEqual` |
| Circuit breakers | Paymob, Cloudinary, Email |
| Permission versioning | JWT `pv` field invalidated immediately on role change |
| Audit log | TTL index — auto-deleted after 365 days (updated in V043; was 90 days) to meet PCI-DSS retention requirements |

---

## Cookie Security Decisions

### Session Token: SameSite=Lax (intentional)

The NextAuth session cookie uses `SameSite=Lax` rather than `Strict` by design.
This is required for Paymob 3D-Secure payment flow where the browser navigates:
  merchant-site → paymob.com → issuer-bank → paymob.com → merchant-site
The final cross-site redirect would drop a `Strict` cookie, logging the user out
on the success page even after a successful payment. `Lax` allows cookies on
top-level cross-site GET redirects. CSRF is independently protected by the
Signed Double-Submit pattern in `src/lib/csrf.ts`. Do NOT change to `Strict`.

*Added in V097 FIX G-01 — previously only documented in src/lib/auth.ts comments.*

---

## hemaxxx17 Security Fixes (Based on External Audit Report)

### Fix 1 — Permissive Trusted Types Policy (Low Severity → Resolved)

**File:** `src/components/TrustedTypesProvider.tsx`

**Problem:** The `default` Trusted Types policy passed all input strings through unchanged (`createHTML: (s) => s`), effectively neutralising the browser's native XSS defence layer. Any missed sanitisation elsewhere would not have been caught by Trusted Types.

**Fix:**
- `createHTML`: now delegates to DOMPurify with a strict allow-list (`ALLOWED_TAGS` matches `sanitizeRich()`, `ALLOWED_ATTR: []`). Falls back to full tag-strip if DOMPurify is unavailable.
- `createScriptURL`: only allows same-origin URLs and explicitly approved CDN origins listed in `TRUSTED_SCRIPT_ORIGINS`. All other origins throw.
- `createScript`: unconditionally throws. Dynamic string-based script creation is not used in this application.

**Compatibility:** All `dangerouslySetInnerHTML` usages already sanitise content via `sanitize()` / `sanitizeRich()` before rendering. The product page JSON-LD script uses server-side `JSON.stringify` + unicode-escaping which produces no HTML. No regressions expected.

---

### Fix 2 — Health Endpoint Information Disclosure (Informational → Further Hardened)

**File:** `src/app/api/healthz/route.ts`

**Problem:** Unauthenticated requests in production received `environment`, `mongodb status`, `redis status`, and `circuit` fields. While minor individually, these fields expose infra topology and NODE_ENV to unauthenticated callers.

**Fix:** Non-privileged responses now return **only** `status` and `timestamp` — the minimum needed for load-balancer probes and uptime monitors. All other fields (`version`, `uptime`, `environment`, `checks`) remain available exclusively to callers presenting a valid `METRICS_SECRET` Bearer token.
