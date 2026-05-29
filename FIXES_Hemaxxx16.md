# FIXES_Hemaxxx16.md — Security & Technical Debt Fixes

Based on the Hemaxxx16 security analysis report.

---

## SEC-FIX-01 — pv-check: Fail-Open → Fail-Closed

**File:** `src/app/api/auth/pv-check/route.ts`

**Problem (CRITICAL):** When MongoDB was unreachable, the `/api/auth/pv-check` endpoint
returned `{ valid: true }`, treating all JWTs as valid. This effectively disabled the
permission-version check during any DB outage — a revoked or escalated user could continue
acting with their old (potentially elevated) permissions indefinitely.

Same issue when a user document was not found (deleted user's JWT treated as valid).

**Fix:** Both cases now return `{ valid: false }` (fail-closed):
- DB unreachable → `{ valid: false, reason: 'db_unavailable' }` with HTTP 503
- User not found → `{ valid: false, reason: 'user_not_found' }`

**Trade-off:** A DB outage causes affected users to be redirected to sign-in. This is the
correct security posture — a brief re-login is preferable to undetected privilege bypass.

---

## SEC-FIX-02 — ARCH-02: role/roles Duality Resolved

**Files:**
- `src/lib/db/schemas/user.schema.ts`
- `src/lib/auth.ts`
- `src/app/admin/users/page.tsx`
- `scripts/migrate-role-to-roles.ts` *(new)*

**Problem (MEDIUM):** The User schema had two fields for the same data:
- `role` (String) — legacy convenience field, synced by pre-save hook
- `roles` (Array) — declared source of truth

A single bug in the pre-save sync hook could cause silent data corruption. Code reading
`user.role` vs `user.roles[0]` could see different values if the hook misfired.

**Fix:**
- Removed `role` field from Mongoose schema and `IUser` TypeScript interface entirely.
- Removed the pre-save sync hook.
- Updated `auth.ts` JWT population to read `user.roles[0]` instead of `user.role`.
- Added `scripts/migrate-role-to-roles.ts` — run ONCE to backfill and unset the legacy
  `role` field from all existing MongoDB documents.

**Migration:** `npx ts-node scripts/migrate-role-to-roles.ts`

---

## SEC-FIX-03 — Redis Availability Monitoring

**File:** `src/lib/redis.ts`

**Problem (MEDIUM):** When Redis is unavailable, distributed rate-limiting silently degrades
to per-instance in-memory counters. In a multi-pod deployment, this means rate-limit
windows are no longer shared — a single client can multiply their effective request budget
by the number of running pods. The existing one-shot Sentry alert (MED-03) only fires at
degradation time, with no ongoing visibility into the outage.

**Fix:** Added `startRedisMonitor()` and supporting utilities to `redis.ts`:
- Probes Redis every N milliseconds (default: 30 s).
- Logs structured events on up→down and down→up transitions.
- Sends Sentry alerts on transitions (rate-limited: max 1 per minute to prevent storms).
- Exposes `getRedisMonitorStatus()` for the `/api/healthz` endpoint.
- `stopRedisMonitor()` for use in tests.

**Activation:** Call `startRedisMonitor()` in your instrumentation/startup hook:
```ts
// instrumentation.ts
import { startRedisMonitor } from '@/lib/redis';
startRedisMonitor({ intervalMs: 30_000 });
```

---

## Rename: Hemaxxx14 → Hemaxxx16

All file contents, references, and the `package.json` `name` field updated from
`hemaxxx14` / `Hemaxxx14` to `hemaxxx16` / `Hemaxxx16`. Version bumped `0.9.8 → 0.9.9`.

---

## SEC-FIX-04 — MFA Backup Codes: Corrected Hash Algorithm Documentation

**File:** `src/lib/db/schemas/user.schema.ts`

**Problem (LOW — documentation error):** The JSDoc comment on `mfaBackupCodes` incorrectly
stated that backup codes are stored as bcrypt hashes (cost 10). This contradicted:
- The actual implementation in `src/app/api/auth/mfa/setup/route.ts`, which uses
  `hashPassword()` → `argon2Hash()` since V039 HIGH-01.
- The project security policy (SECURITY.md) which mandates argon2id for all hashed secrets.
- `@node-rs/bcrypt` has not been a project dependency since it was removed in V036/V039.

**Fix:** Updated the JSDoc comment to accurately reflect the implementation:
- Algorithm: argon2id (memoryCost=64MiB, timeCost=3, parallelism=4) — matching SECURITY.md
- Enrollment path: `hashPassword(rawCode)` in `mfa/setup/route.ts`
- Verification path: `verifyPassword(providedCode, storedHash)` in `mfa/verify/route.ts`
- Removed references to bcrypt, `hashBackupCode` (non-existent function), and `lib/mfa-encryption.ts`
  (which handles AES-256-GCM for mfaSecret, not backup code hashing)

**No code changes required** — the implementation was already correct. This is a documentation-only fix.

---

## Rename: Hemaxxx15 → Hemaxxx16

Version bumped `0.9.9 → 0.9.10`.
