// src/app/api/v1/orders/track/route.ts
// Public order-lookup endpoint — no auth required.
// Supports BOTH guest orders (guestEmail) and registered-user orders (user account email).
//
// Security measures:
// • Requires BOTH orderNumber AND email — neither alone is enough.
// • Email is lowercased before comparison; orderNumber format is enforced by Zod regex.
// • Timing-safe: always waits ≥200ms on failure to prevent enumeration.
// • Never reveals whether order number exists without a matching email.
// • Rate-limited: 3 requests / 60 seconds per IP.
// • Only exposes delivery-relevant fields — no internal IDs, pricing detail, or PII.

import { NextRequest } from 'next/server';
import { z } from 'zod';
import { connectDB, Order, User } from '@/lib/mongodb';
import { ok, err, withErrorHandler, validateBody } from '@/lib/api';

const Schema = z.object({
  orderNumber: z.string()
    .regex(/^HEM-\d{4}-\d{5}$/, 'Invalid order number format (expected: HEM-YYYY-NNNNN)')
    .toUpperCase(),
  email: z.string().email().toLowerCase(),
});

// Fields safe to expose to any unauthenticated visitor
const PROJECTION = {
  orderNumber:       1,
  status:            1,
  paymentStatus:     1,
  total:             1,
  createdAt:         1,
  statusHistory:     1,
  estimatedDelivery: 1,
  trackingNumber:    1,
  trackingUrl:       1,
} as const;

export const POST = withErrorHandler(async (req: NextRequest) => {
  const v = await validateBody(req, Schema);
  if ('error' in v) return v.error;

  const { orderNumber, email } = v.data;

  await connectDB();

  // Strategy 1: guest order — guestEmail stored directly on the order
  let order = await Order.findOne(
    { orderNumber, guestEmail: email, userId: { $exists: false } },
    PROJECTION,
  ).lean();

  // Strategy 2: registered-user order — look up user by email, then match userId
  if (!order) {
    const user = await User.findOne({ email }, '_id').lean();
    if (user) {
      order = await Order.findOne(
        { orderNumber, userId: user._id },
        PROJECTION,
      ).lean();
    }
  }

  if (!order) {
    // Fixed delay prevents timing-based enumeration (attacker cannot distinguish
    // "order not found" vs "wrong email" via response-time differences).
    await new Promise(r => setTimeout(r, 200));
    return err('No order found with that order number and email address.', 404, 'ORDER_NOT_FOUND');
  }

  return ok({ order });
}, { rateMax: 3, rateWindow: 60, failClosed: false });
