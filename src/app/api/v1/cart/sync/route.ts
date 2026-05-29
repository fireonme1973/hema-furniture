// src/app/api/v1/cart/sync/route.ts — Hemaxxx2
// ARCH-FIX (Hemaxxx1): Server-side cart endpoint for cross-device sync.
// GET  /api/v1/cart/sync → returns the current user's server-side cart
// POST /api/v1/cart/sync → updates the server-side cart (called on add/remove)
// BUG-007 FIX (Hemaxxx2): Standardised session getter from auth() → getAuthSession().
//   cart/sync was the only API route importing auth() directly from '@/auth'; all other
//   routes use the canonical getAuthSession() wrapper in '@/lib/auth'. Since getAuthSession
//   is auth re-exported with a tighter session type, both call the same NextAuth function,
//   but consistency matters for future session shape changes and middleware audits.
//
// BUG-002 FIX (XXX_FIXED_V1): POST handler now uses validateBody() instead of raw
//   req.json(). The original req.json() call bypassed the project-standard 1 MB body-size
//   limit and the Content-Type: application/json enforcement that validateBody() provides.
//   An authenticated user could POST an arbitrarily large payload, exhausting server memory
//   before the manual Array.isArray check could reject it.
//
// BUG-003 FIX (XXX_FIXED_V1): Explicit rateMax/rateWindow options added to both GET and
//   POST withErrorHandler calls. Previously these options were omitted entirely, meaning
//   neither handler inherited a meaningful per-endpoint throttle. An authenticated user could
//   hammer both endpoints to produce thousands of MongoDB reads/writes per second.
//   Limits chosen to match the usage pattern: GET is read-only so 60/min is generous;
//   POST mutates the DB so 30/min is more conservative.

import { NextRequest, NextResponse } from 'next/server';
import { z }                          from 'zod';
import { getAuthSession }             from '@/lib/auth';
import { connectDB, User }            from '@/lib/mongodb';
import { withErrorHandler, validateBody } from '@/lib/api';
import { logger }                     from '@/lib/logger';

// BUG-002 FIX: Zod schema for the POST body — enforces structure, types, and safe bounds.
// validateBody() will reject any request that exceeds 1 MB or lacks Content-Type: application/json
// before this schema is even evaluated, closing the memory-exhaustion DoS vector.
const CartSyncSchema = z.object({
  items: z.array(
    z.object({
      productId:     z.string()
                      .min(1,  'productId required')
                      .max(24, 'Invalid productId')
                      .regex(/^[a-f\d]{24}$/i, 'Invalid productId format'),
      quantity:      z.number().int().min(1).max(99),
      selectedColor: z.string().max(50).optional(),
    })
  ).max(200, 'Cart cannot exceed 200 items'),
});

// GET — fetch server cart for logged-in user
// BUG-003 FIX (XXX_FIXED_V1): rateMax:60/rateWindow:60 added — was previously unthrottled.
export const GET = withErrorHandler(async (_req: NextRequest) => {
  const session = await getAuthSession();
  if (!session?.user?.id) {
    return NextResponse.json({ cart: [] }, { status: 200 });
  }

  await connectDB();
  const user = await User
    .findById(session.user.id)
    .select('cart')
    .populate({ path: 'cart.productId', select: '_id nameEn nameAr price images stock isActive', model: 'Product' })
    .lean() as { cart?: Array<{ productId: { _id: unknown; nameEn: string; nameAr: string; price: number; images: string[]; stock: number; isActive: boolean } | null; quantity: number; selectedColor?: string }> } | null;

  if (!user) return NextResponse.json({ cart: [] });

  // Filter out deleted / inactive products
  const cart = (user.cart ?? [])
    .filter(item => item.productId && (item.productId as { isActive?: boolean }).isActive !== false)
    .map(item => ({
      productId:     (item.productId as { _id: unknown })._id?.toString(),
      quantity:      item.quantity,
      selectedColor: item.selectedColor,
      product:       item.productId,
    }));

  return NextResponse.json({ cart });
// BUG-003 FIX: explicit rate limit — 60 reads/min per IP is generous for a sync endpoint.
}, { rateMax: 60, rateWindow: 60 });

// POST — persist cart changes to server
// BUG-002 FIX (XXX_FIXED_V1): replaced raw req.json() with validateBody(CartSyncSchema).
// BUG-003 FIX (XXX_FIXED_V1): rateMax:30/rateWindow:60 added — was previously unthrottled.
export const POST = withErrorHandler(async (req: NextRequest) => {
  const session = await getAuthSession();
  if (!session?.user?.id) {
    return NextResponse.json({ ok: false, reason: 'unauthenticated' }, { status: 401 });
  }

  // BUG-002 FIX: validateBody() enforces:
  //   1. Content-Type: application/json (rejects form submissions / mistyped bodies)
  //   2. 1 MB body size limit before parsing (closes memory-exhaustion DoS vector)
  //   3. CartSyncSchema: productId format, quantity bounds [1,99], 200-item cap
  // The original req.json() applied none of these guards.
  const v = await validateBody(req, CartSyncSchema);
  if ('error' in v) return v.error;

  // Zod schema already validates and bounds-checks each item; map directly.
  const cartItems = v.data.items.map(i => ({
    productId:     i.productId,
    quantity:      i.quantity,          // already clamped to [1,99] by schema
    selectedColor: i.selectedColor ?? undefined,
  }));

  await connectDB();
  await User.findByIdAndUpdate(
    session.user.id,
    { $set: { cart: cartItems } },
    { runValidators: false },
  );

  logger.info('[CartSync] Cart persisted for user', { userId: session.user.id, items: cartItems.length });
  return NextResponse.json({ ok: true });
// BUG-003 FIX: explicit rate limit — 30 writes/min per IP; POST mutates MongoDB so
// a tighter window than GET is appropriate.
}, { rateMax: 30, rateWindow: 60 });
