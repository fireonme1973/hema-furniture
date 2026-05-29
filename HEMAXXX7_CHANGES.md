# Hemaxxx7 — Bug Fixes

## FIX-1: Redis SPOF — auth routes unavailable on Redis failure

**Problem:** Five auth routes (`forgot-password`, `register`, `change-password`, `reset-password`, `mfa/verify`) used `failClosed: true` in `withErrorHandler`. This means that if Redis goes down, every auth request is blocked with a 429 error — users cannot log in, register, or reset passwords until Redis recovers.

**Root cause:** Redis is used for **rate-limiting only** in these routes. It is not involved in authentication logic itself. Blocking the entire route when the rate-limiter's backing store is unavailable is a misconfigured fail-safe — it protects against abuse at the cost of full availability.

**Fix:** Changed `failClosed: false` in all five auth routes. When Redis is unavailable, the in-memory sliding-window fallback (already present in `redis.ts`) kicks in automatically. Rate limiting remains active; it just runs per-instance instead of distributed. MFA replay protection in `mfa/verify` has its own independent in-memory cache (`_mfaReplayCache`) that is unaffected by Redis state.

**Files changed:**
- `src/app/api/auth/forgot-password/route.ts`
- `src/app/api/auth/register/route.ts`
- `src/app/api/auth/change-password/route.ts`
- `src/app/api/auth/reset-password/route.ts`
- `src/app/api/auth/mfa/verify/route.ts`

---

## FIX-2: adm-zip synchronous unzip blocks event loop in restore-database

**Problem:** `restore-database/route.ts` called `new AdmZip(buffer)`, `zip.getEntries()`, and `entry.getData()` — all synchronous, CPU-bound operations — directly on the main Node.js thread inside a Next.js API route. For large backup ZIPs, this blocks the event loop for the entire decompression duration, stalling every other concurrent request on the server.

**Fix:** The synchronous adm-zip work is moved into a `worker_threads.Worker`. The route passes the `ArrayBuffer` to the worker via `transferList` (zero-copy), and awaits the result asynchronously. The main thread event loop remains free. The same compiled file is reused as the worker script (Node.js `__filename`); the `isMainThread` guard ensures the worker branch only runs inside the worker context.

**Files changed:**
- `src/app/api/admin/restore-database/route.ts`

---

## FIX-3: No MongoDB transactions on multi-document writes in importDatabase

**Problem:** `importDatabase()` in `src/lib/db-export.ts` ran `deleteMany` + `insertMany` for each collection sequentially with no transaction. If the process crashed mid-restore (e.g. after `products` and `coupons` were deleted but before `users` were re-inserted), the database was left in a permanently corrupt half-restored state with no automatic rollback.

**Fix:** All collection restore operations are now wrapped in a single MongoDB client session with `session.withTransaction(...)`. If any step fails, MongoDB aborts the transaction and the database reverts to its pre-restore state — atomic all-or-nothing guarantee.

**Fallback:** MongoDB transactions require a replica-set or Atlas. On a standalone `mongod` (typical local dev), the driver throws a recognizable error. We detect this and fall back to the original sequential approach with a console warning, preserving backward compatibility. The `RestoreResult` now includes a `transactional: boolean` field so callers can distinguish which path was taken.

**Files changed:**
- `src/lib/db-export.ts`
