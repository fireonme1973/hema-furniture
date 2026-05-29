// security-fixes/claim-token-hmac-only-route.ts — Hemaxxx15
// CRIT-02 FIX: HMAC-only claim token route — USE THIS after migration window.
//
// HOW TO DEPLOY:
//   1. Run: npx tsx scripts/migrate-claim-token-hashes.mjs  (stamps all orders as V2)
//   2. Wait 7 days (allow guest users with old SHA-256 links to claim their orders)
//   3. Replace src/app/api/v1/orders/claim/[token]/route.ts with this file
//   4. Delete security-fixes/claim-token-hmac-only-route.ts
//
// This version ONLY accepts HMAC-SHA256 tokens (claimTokenHashV === 2).
// SHA-256 legacy format (V1) is no longer accepted — removes pre-image attack surface.

import { NextRequest }               from 'next/server';
import { createHmac }                from 'crypto';
import { jwtVerify }                 from 'jose';
import { connectDB, Order }          from '@/lib/mongodb';
import { ok, err, withErrorHandler } from '@/lib/api';
import { decryptOrderPII }           from '@/lib/field-encryption';

export function hashClaimToken(token: string, secret: string): string {
  return createHmac('sha256', secret).update(token).digest('hex');
}

const CLAIM_PROJECTION = {
  orderNumber:       1,
  status:            1,
  paymentStatus:     1,
  paymentMethod:     1,
  items:             1,
  subtotal:          1,
  shipping:          1,
  discount:          1,
  total:             1,
  customer:          1,
  shippingAddress:   1,
  createdAt:         1,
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

    const hmacHash = hashClaimToken(token, secret);

    // HMAC-only lookup — SHA-256 legacy format no longer accepted.
    const order = await Order.findOne(
      { _id: orderId, claimTokenHash: hmacHash, claimTokenHashV: 2 },
      CLAIM_PROJECTION,
    ).lean();

    if (!order) {
      return err('Order not found', 404, 'ORDER_NOT_FOUND');
    }

    decryptOrderPII(order);
    return ok({ order });
  },
  { rateMax: 5, rateWindow: 60 },
);
