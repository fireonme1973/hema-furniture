# Hemaxxx8 — Architecture & next-auth Beta Stability

## FIX-1 (CRITICAL): Login blocked for ALL users — rateLimit object treated as boolean

**File:** `src/app/api/auth/[...nextauth]/route.ts`

**Problem:** `rateLimit()` returns `RateLimitResult { blocked, remaining, retryAfterSec }` — an object, not a boolean. The previous code stored the full object in a variable named `blocked` and tested `if (blocked)`. In JavaScript, any non-null object reference is truthy, so EVERY login attempt was blocked with 429, including the very first one. No user could log in.

**Fix:** Destructure `.blocked` from the `RateLimitResult`:
```ts
// Before (always truthy — blocks 100% of logins):
const blocked = await rateLimit(`login:${ip}`, 10, 900, true);
if (blocked) { ... }

// After (correctly reads the boolean field):
const result = await rateLimit(`login:${ip}`, 10, 900, false);
if (result.blocked) { ... }
```
Also added RFC 6585-compliant `Retry-After` and `X-RateLimit-*` headers to the 429 response, consistent with `withErrorHandler`.

---

## FIX-2: next-auth v5 beta — isolate unstable cast to a single controlled site

**File:** `src/lib/auth.ts`

**Problem:** `auth as unknown as () => Promise<HemaSession>` was applied at the export site as a re-export alias (`export const getAuthSession = auth as unknown as ...`). This means:
1. The double-cast repeated at every import location implicitly.
2. If the next-auth v5 API changes (it is beta), every consumer would need to be audited.
3. `getAuthSession` had type `() => Promise<HemaSession>` only through inference from the cast — TypeScript could not verify the return type independently.

**Fix:** Three changes:
- `HemaSession` is now an exported `type` (not just a local `type`) — consumers import it explicitly, making the contract visible.
- The cast is confined to a single private `_callAuth` constant. Every other function calls `_callAuth()`.
- `getAuthSession` is now a proper `async function` with explicit return type `Promise<HemaSession>`, so TypeScript verifies the shape independently of the cast.

When next-auth v5 ships a stable release, **one line** (`_callAuth`) changes and the entire codebase updates automatically.

---

## FIX-3: Rating recalculation belonged in the repository, not the route

**Files:**
- `src/infrastructure/repositories/MongoReviewRepository.ts` — added `recalcProductRating()` + `setApprovalStatus()`
- `src/app/api/v1/admin/reviews/[id]/route.ts` — route simplified to thin HTTP adapter

**Problem:** The `PATCH /api/v1/admin/reviews/[id]` route ran a MongoDB aggregation pipeline and called `Product.findByIdAndUpdate` directly:
```ts
// In the route handler — wrong layer:
const stats = await Review.aggregate([...]);
await Product.findByIdAndUpdate(review.productId, { rating: ..., reviewCount: ... });
```
This is persistence logic (cross-collection write) in the presentation layer. The route imported `Review` and `Product` models directly, bypassing the repository abstraction entirely.

**Fix:**
- `MongoReviewRepository` gains `recalcProductRating(productId)` — private method that runs the aggregation and updates `Product`. Called automatically after `approve()` and `reject()`.
- `MongoReviewRepository` gains `setApprovalStatus(id, isApproved)` — unified entry point used by the route.
- The route becomes a thin adapter: auth check + input validation → `reviewRepository.setApprovalStatus()` → HTTP response. Zero model imports.

---

## FIX-4: Guest order claim token hash write belonged in the repository, not the route

**Files:**
- `src/infrastructure/repositories/MongoOrderRepository.ts` — added `setClaimTokenHash()`
- `src/app/api/v1/orders/route.ts` — replaced inline `Order.findByIdAndUpdate` with repository call

**Problem:** After creating a guest order, the POST handler called `Order.findByIdAndUpdate` directly to persist the claim token hash:
```ts
// In the route handler — wrong layer:
await connectDB();
await Order.findByIdAndUpdate(result.order.orderId, { $set: { claimTokenHash, claimTokenHashV: 2 } });
```
All Order writes should flow through `MongoOrderRepository` so they are consistently auditable and testable.

**Fix:** Added `setClaimTokenHash(id, hash, version)` to `MongoOrderRepository`. The route now calls `orderRepository.setClaimTokenHash(...)` — no direct model access.
