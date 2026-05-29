// src/app/api/v1/orders/claim/[token]/route.ts
// CRIT-03 FIX: Promoted from route-dual-format.ts (dead code) to the active route.
// This version correctly supports both HMAC-SHA256 (v2, new) and SHA-256 (v1, legacy)
// during the migration window. After 7+ days post-deployment, replace with HMAC-only.
//
// DUAL-FORMAT TRANSITION ROUTE
// ─────────────────────────────────────────────────────────────────────────────
// This is the version to use DURING the migration window (i.e. after running
// the stamp step of the migration script but before all SHA-256 records expire).
//
// It supports both hash formats:
//   claimTokenHashV === 2  → HMAC-SHA256 (new, secure — use this)
//   claimTokenHashV === 1  → SHA-256     (legacy, backwards compat)
//   missing                → try HMAC first, then SHA-256 (safest fallback)
//
// After all SHA-256 records have expired (7+ days after deployment), replace
// this file with the simpler route.ts (HMAC-only) from security-fixes/.
//
// Also needed: update POST /api/v1/orders/route.ts to:
//   1. Use hashClaimToken() (HMAC) instead of createHash('sha256')
//   2. Set claimTokenHashV: 2 on new orders
//
// Example diff for orders POST handler:
//   - const claimTokenHash = createHash('sha256').update(claimToken).digest('hex');
//   + import { hashClaimToken } from './claim/[token]/route';
//   + const claimTokenHash = hashClaimToken(claimToken, secret);
//
//   // When creating the order:
//   - { claimTokenHash }
//   + { claimTokenHash, claimTokenHashV: 2 }

import { NextRequest }                  from 'next/server';
import { createHash, createHmac }       from 'crypto';
import { jwtVerify }                    from 'jose';
import { connectDB, Order }             from '@/lib/mongodb';
import { ok, err, withErrorHandler }    from '@/lib/api';
import { decryptOrderPII }              from '@/lib/field-encryption';

/**
 * Hash a claim token using HMAC-SHA256 with the application secret.
 * Use this in BOTH the order creation handler AND this claim route.
 */
export function hashClaimToken(token: string, secret: string): string {
  return createHmac('sha256', secret).update(token).digest('hex');
}

/** Legacy SHA-256 hash — used only for backwards compat during migration. */
function hashClaimTokenLegacy(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

const CLAIM_PROJECTION = {
  orderNumber:     1,
  status:          1,
  paymentStatus:   1,
  paymentMethod:   1,
  items:           1,
  subtotal:        1,
  shipping:        1,
  discount:        1,
  total:           1,
  customer:        1,
  shippingAddress: 1,
  createdAt:       1,
  estimatedDelivery: 1,
} as const;

type Ctx = { params: { token: string } };

export const GET = withErrorHandler(
  async (req: NextRequest, ctx: unknown) => {
    const { params } = ctx as Ctx;
    const { token } = params;

    if (!token || typeof token !== 'string') {
      return err('Missing claim token', 400, 'MISSING_TOKEN');
    }

    const secretsLib = await import('@/lib/secrets');
    const secret = secretsLib.getSecretSync('CLAIM_TOKEN_SECRET')
                ?? secretsLib.getSecretSync('NEXTAUTH_SECRET');
    if (!secret) {
      return err('Service unavailable', 503, 'SERVICE_UNAVAILABLE');
    }

    // Verify JWT signature and expiry
    let orderId: string;
    try {
      const secretBytes = new TextEncoder().encode(secret);
      const { payload } = await jwtVerify(token, secretBytes);
      orderId = payload.orderId as string;
      if (!orderId) throw new Error('Missing orderId in token payload');
    } catch {
      return err('Invalid or expired claim token', 401, 'INVALID_TOKEN');
    }

    await connectDB();

    // ── Dual-format lookup ─────────────────────────────────────────────────
    // Strategy: try HMAC first (new format). Fall back to SHA-256 only for
    // records stamped as V1 (legacy) by the migration script.
    // This avoids an unnecessary second query in the happy path (new tokens).

    const hmacHash   = hashClaimToken(token, secret);
    const legacyHash = hashClaimTokenLegacy(token);

    // Try HMAC first
    let order = await Order.findOne(
      { _id: orderId, claimTokenHash: hmacHash, claimTokenHashV: 2 },
      CLAIM_PROJECTION,
    ).lean();

    // Fall back to SHA-256 for pre-migration records (claimTokenHashV: 1 or missing)
    if (!order) {
      order = await Order.findOne(
        {
          _id:             orderId,
          claimTokenHash:  legacyHash,
          // Only match V1 (explicit SHA-256) or unstamped records (migration not yet run)
          $or: [
            { claimTokenHashV: 1 },
            { claimTokenHashV: { $exists: false } },
          ],
        },
        CLAIM_PROJECTION,
      ).lean();
    }

    if (!order) {
      return err('Order not found', 404, 'ORDER_NOT_FOUND');
    }

    decryptOrderPII(order);
    return ok({ order });
  },
  { rateMax: 5, rateWindow: 60 },
);
