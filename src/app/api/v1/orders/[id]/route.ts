// src/... — HemaV094: validateObjectId added to all handlers (VULN-02)
// V031: PUT cancel restores stock atomically
// V065 VULN-03/07: Added field projection to GET — guestEmail, customer.phone,
//   idempotencyKey, claimTokenHash must never leave the server.
// V065 VULN-04: Added rateMax:20/rateWindow:60 to GET, PUT, DELETE — missed in V064 CRIT-03.
// BUG-001 FIX (XXX_FIXED_V1): Moved `import type { OrderStatus }` from inside the PUT
//   handler function body (line 149) to the top-level module scope where import declarations
//   are required. An import inside a function body is invalid TypeScript/ESBuild syntax and
//   would be silently dropped, making the `as OrderStatus` cast resolve to `unknown`.
// BUG-004 FIX (XXX_FIXED_V1): When v.data.status is present, trackingNumber is fully
//   managed by updateOrderStatusUseCase. Removed it from extraPatch to prevent the outer
//   findByIdAndUpdate from issuing a redundant second write that could overwrite use-case
//   state if the use case ever transforms the value (e.g. trims, uppercases, validates format).
import { NextRequest } from 'next/server';
import type { OrderStatus } from '@/types';
import { z } from 'zod';
import mongoose from 'mongoose';
import { connectDB, Order, Product, AuditLog } from '@/lib/mongodb';
import { createAuditLogEntry } from '@/lib/db/schemas/audit.schema'; // Hemaxxx11 FIX C-04
import { decryptOrderPII } from '@/lib/field-encryption';
import { getIP } from '@/lib/api';
import { ok, err, withErrorHandler, validateBody, validateObjectId } from '@/lib/api';
import { requirePermission, requireAnyPermission, requireOwnership } from '@/lib/authz';
import { logger } from '@/lib/logger';
import { sanitize } from '@/lib/sanitize'; // V072 FIX: Added for Stored XSS prevention
import { emitNotification } from '@/lib/notificationEmitter';
import { updateOrderStatusUseCase } from '@/application/use-cases/UpdateOrderStatusUseCase'; // V098 wire

type Ctx = { params: { id: string } };

// VULN-03/07 FIX (V065): Explicit exclusion projection for the customer-facing GET.
// Fields excluded and rationale:
//   - guestEmail:     PII duplicate; the canonical address is in customer.email
//   - customer.phone: PII — not required for order display; no field-level permission exists
//   - idempotencyKey: Revealing this enables replay-detection bypass on retry endpoints
//   - claimTokenHash: SHA-256 of the one-time guest claim token; must NEVER leave the server —
//                     exposure allows offline pre-image searches and token-slot enumeration
//   - __v:            Mongoose internal version key; no business value
const ORDER_SAFE_PROJECTION = {
  guestEmail:       0,
  idempotencyKey:   0,
  claimTokenHash:   0,
  __v:              0,
  'customer.phone': 0,
} as const;

export const GET = withErrorHandler(async (req: NextRequest, ctx: unknown) => {
  const { params } = ctx as Ctx;
  const idErr = validateObjectId(params.id);
  if (idErr) return idErr;
  // V005: customer needs `read:order:own`, admin/manager/support need `read:order:any`.
  // Either is enough to *enter* the handler — ownership is then checked below.
  const auth = await requireAnyPermission(req, ['read:order:any', 'read:order:own']);
  if (!auth.ok) return auth.response;
  await connectDB();
  // VULN-03/07 FIX (V065): Apply exclusion projection before .lean()
  const order = await Order.findById(params.id, ORDER_SAFE_PROJECTION).lean();
  if (!order) return err('Order not found', 404);
  // Fix: .lean() bypasses post-find hooks — decrypt shippingAddress PII explicitly
  // (customer.phone is already excluded by ORDER_SAFE_PROJECTION)
  decryptOrderPII(order);
  // Resource-level check: anyone with `read:order:any` bypasses; everyone else
  // must own the order. No more `role === 'customer'` string comparisons.
  const own = requireOwnership(auth.session, order.userId?.toString(), 'read:order:any');
  if (own) return own;
  return ok(order);
// VULN-04 FIX (V065): Rate limit — this route was missed in the V064 CRIT-03 pass.
}, { rateMax: 20, rateWindow: 60 });

const UpdateOrderSchema = z.object({
  status:            z.enum(['pending','confirmed','processing','shipped','out_for_delivery','delivered','cancelled']).optional(),
  trackingNumber:    z.string().max(100).optional(),
  trackingUrl:       z.string().url().optional(),
  // V072 FIX: Sanitize notes to prevent Stored XSS via admin panel
  notes:             z.string().max(500).transform(v => sanitize(v ?? '')).optional(),
  estimatedDelivery: z.string().datetime().optional(),
});

export const PUT = withErrorHandler(async (req: NextRequest, ctx: unknown) => {
  const { params } = ctx as Ctx;
  const idErr = validateObjectId(params.id);
  if (idErr) return idErr;
  // V005: cancelling requires `cancel:order:any`; everything else just `write:order`.
  // We pre-parse the body to know which permission to demand BEFORE doing DB work.
  const auth = await requirePermission(req, 'write:order');
  if (!auth.ok) return auth.response;
  const session = auth.session;
  // Hemaxxx5: guard replaces all `session!` non-null assertions — requirePermission
  // guarantees session is set, but the guard makes the invariant explicit.
  if (!session?.user?.id) return err('Session missing after auth — unexpected', 500, 'INTERNAL');
  const actorId   = session.user.id;
  const actorRole = session.user.role as string;
  {
    const v = await validateBody(req, UpdateOrderSchema);
    if ('error' in v) return v.error;
    if (v.data.status === 'cancelled') {
      const cancelAuth = await requirePermission(req, 'cancel:order:any');
      if (!cancelAuth.ok) return cancelAuth.response;
    }

    await connectDB();

    // ── If admin is cancelling via PUT, restore stock atomically ─
    // The DELETE endpoint handles customer-initiated cancels with the same
    // stock-restore logic. Admins use PUT to change any status — if they
    // set status=cancelled we must also restore stock, otherwise inventory
    // will be permanently depleted for every admin-cancelled order.
    if (v.data.status === 'cancelled') {
      const mongoSession = await mongoose.startSession();
      mongoSession.startTransaction();
      try {
        const order = await Order.findById(params.id).session(mongoSession);
        if (!order) {
          await mongoSession.abortTransaction(); mongoSession.endSession();
          return err('Order not found', 404);
        }
        // Only restore stock if order wasn't already cancelled (idempotent)
        if (order.status !== 'cancelled') {
          await Promise.all(
            order.items.map((item: { productId: string; quantity: number }) =>
              Product.findByIdAndUpdate(
                item.productId,
                { $inc: { stock: item.quantity } },
                { session: mongoSession }
              )
            )
          );
        }
        order.status = 'cancelled';
        await order.save({ session: mongoSession });
        await mongoSession.commitTransaction();
        mongoSession.endSession();
        logger.info('[OrderAPI] Admin cancelled order + stock restored', { orderId: params.id });
        // Hemaxxx11 FIX C-04: use createAuditLogEntry() for HMAC-chain integrity.
        void createAuditLogEntry({
          userId:     actorId,
          action:     'order.cancelled',
          resource:   'Order',
          resourceId: params.id,
          details:    { orderNumber: order.orderNumber },
          ip:         getIP(req),
        });
        // Notify admin panel of cancellation (non-critical)
        emitNotification({
          type:         'status_change',
          orderId:      params.id,
          orderNumber:  order.orderNumber ?? '',
          customerName: order.customer ? `${order.customer.firstName} ${order.customer.lastName}`.trim() : '',
          prevStatus:   order.status,
          status:       'cancelled',
        });
        return ok(order.toObject());
      } catch (e) {
        await mongoSession.abortTransaction(); mongoSession.endSession(); throw e;
      }
    }

    // ── Non-cancel status updates — delegate to domain use case ────────────────
    // V098 FIX: UpdateOrderStatusUseCase is now the single source of truth for
    // state-machine validation. Route handler remains responsible for:
    //   1. Auth/permission checks (already done above)
    //   2. Request parsing and validation (Zod schema)
    //   3. Response shaping and notifications
    if (v.data.status) {
      // BUG-001 FIX (XXX_FIXED_V1): `import type { OrderStatus }` removed from here.
      // It is now a top-level import (see file header). OrderStatus is fully resolved.
      const statusResult = await updateOrderStatusUseCase({
        orderId:    params.id,
        newStatus:  v.data.status as OrderStatus,
        trackingNumber: v.data.trackingNumber,
        notes:      v.data.notes,
        actorId,
        actorRole,
      });
      if (!statusResult.ok) {
        return err(statusResult.message, statusResult.code === 'NOT_FOUND' ? 404 : 400, statusResult.code);
      }
    }

    // Build patch for non-status fields the use case does not own.
    // BUG-004 FIX (XXX_FIXED_V1): trackingNumber is intentionally excluded from
    // extraPatch when v.data.status is present. updateOrderStatusUseCase (above)
    // already owns and persists trackingNumber as part of the status transition.
    // Applying it again via findByIdAndUpdate would be a redundant second write that
    // could silently overwrite any transformation the use case applied to the value.
    const extraPatch: Record<string, unknown> = {};
    if (!v.data.status && v.data.trackingNumber) extraPatch.trackingNumber = v.data.trackingNumber;
    if (v.data.trackingUrl)       extraPatch.trackingUrl       = v.data.trackingUrl;
    if (v.data.estimatedDelivery) extraPatch.estimatedDelivery = v.data.estimatedDelivery;
    if (v.data.notes)             extraPatch.notes             = v.data.notes;
    if (v.data.status === 'delivered') extraPatch.deliveredAt  = new Date();

    const order = await Order.findByIdAndUpdate(
      params.id,
      Object.keys(extraPatch).length ? extraPatch : { $set: { updatedAt: new Date() } },
      { new: true }
    );
    if (!order) return err('Order not found', 404);
    // Notify admin panel of status change (non-critical)
    if (v.data.status) {
      emitNotification({
        type:         'status_change',
        orderId:      params.id,
        orderNumber:  order.orderNumber ?? '',
        customerName: order.customer ? `${order.customer.firstName} ${order.customer.lastName}`.trim() : '',
        status:       v.data.status,
        total:        order.total,
      });
    }
    return ok(order);
  }
// VULN-04 FIX (V065): Rate limit added — missed in V064 CRIT-03 pass.
}, { rateMax: 20, rateWindow: 60 });

// Transactional cancel — stock restored atomically (customer-initiated)
export const DELETE = withErrorHandler(async (req: NextRequest, ctx: unknown) => {
  const { params } = ctx as Ctx;
  const idErr = validateObjectId(params.id);
  if (idErr) return idErr;
  // V005: either capability is enough to enter the handler; ownership is
  // enforced after we load the order. `cancel:order:any` bypasses ownership
  // and the "pending|confirmed" status restriction (admins can force-cancel).
  const auth = await requireAnyPermission(req, ['cancel:order:any', 'cancel:order:own']);
  if (!auth.ok) return auth.response;
  const session = auth.session;
  {
    await connectDB();
    const mongoSession = await mongoose.startSession();
    mongoSession.startTransaction();
    try {
      const order = await Order.findById(params.id).session(mongoSession);
      if (!order) { await mongoSession.abortTransaction(); mongoSession.endSession(); return err('Order not found', 404); }
      const own = requireOwnership(session, order.userId?.toString(), 'cancel:order:any');
      if (own) { await mongoSession.abortTransaction(); mongoSession.endSession(); return own; }
      // Customer self-cancel is restricted to early statuses; admins bypass.
      const isAdminCancel = (await import('@/lib/authz')).hasPermission(session.user.role as string, 'cancel:order:any');
      if (!isAdminCancel && !['pending','confirmed'].includes(order.status)) {
        await mongoSession.abortTransaction(); mongoSession.endSession();
        return err('Cannot cancel this order', 400);
      }
      // V004 FIX: idempotency guard. Without this, a customer (or admin)
      // could call DELETE on an already-cancelled order and the stock would
      // be restored AGAIN — silently inflating inventory by item.quantity
      // each call. Now a no-op on already-cancelled orders.
      if (order.status === 'cancelled') {
        await mongoSession.abortTransaction(); mongoSession.endSession();
        return ok({ message: 'Order already cancelled' });
      }
      await Promise.all(
        order.items.map((item: { productId: string; quantity: number }) =>
          Product.findByIdAndUpdate(item.productId, { $inc: { stock: item.quantity } }, { session: mongoSession })
        )
      );
      order.status = 'cancelled';
      await order.save({ session: mongoSession });
      await mongoSession.commitTransaction();
      mongoSession.endSession();
      return ok({ message: 'Order cancelled and stock restored' });
    } catch (e) {
      await mongoSession.abortTransaction(); mongoSession.endSession(); throw e;
    }
  }
// VULN-04 FIX (V065): Rate limit added — missed in V064 CRIT-03 pass.
}, { rateMax: 10, rateWindow: 60 });