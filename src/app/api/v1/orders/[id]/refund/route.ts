// src/app/api/v1/orders/[id]/route.ts — HemaV066
// HemaV066: validateObjectId first check (VULN-02, V38-03)
//   - V031: Actually calls Paymob refund API (was previously a fake DB-only update)
//   - V031: Sends a real refund email (was using orderConfirmation template)
//   - V031: Persists refundId / refundedAmount / refundedAt for audit trail
import { NextRequest } from 'next/server';
import { z } from 'zod';
import { connectDB, Order, AuditLog } from '@/lib/mongodb';
import { createAuditLogEntry } from '@/lib/db/schemas/audit.schema'; // Hemaxxx11 FIX C-04
import { ok, err, withErrorHandler, validateBody, getIP, validateObjectId, withDbRetry } from '@/lib/api';
import { requirePermission } from '@/lib/authz';
import { logger } from '@/lib/logger';
import { enqueueEmail } from '@/lib/queue';
import { refundPaymobTransaction } from '@/lib/paymob';
import { processRefundUseCase } from '@/application/use-cases/ProcessRefundUseCase'; // V098 wire

type Ctx = { params: { id: string } };

const RefundSchema = z.object({
  reason: z.string().min(3).max(500).optional(),
  amount: z.number().positive().optional(),
});

export const POST = withErrorHandler(async (req: NextRequest, ctx: unknown) => {
  const { params } = ctx as Ctx;
  // V039: validateObjectId first — fail fast before auth overhead (defense-in-depth)
  // Hema033 FIX [HIGH-01]: validate ObjectId format before hitting MongoDB
  const idErr = validateObjectId(params.id);
  if (idErr) return idErr;
  const auth = await requirePermission(req, 'refund:order');
  if (!auth.ok) return auth.response;
  const session = auth.session;
  {
    const v = await validateBody(req, RefundSchema);
    if ('error' in v) return v.error;

    await connectDB();

    // FIX (BUG-07): Idempotency protection against double-refunds.
    // Atomically set paymentStatus to 'refund_pending' only when the current status
    // is exactly 'paid'. If another request beat us to it (concurrent double-click or
    // network retry), matchedCount will be 0 and we return 409 immediately — before
    // ever calling the Paymob API, preventing a double charge.
    const claimed = await Order.findOneAndUpdate(
      { _id: params.id, paymentStatus: 'paid' },
      { $set: { paymentStatus: 'refund_pending' } },
      { new: false }, // return pre-update doc so we can read order fields
    );

    if (!claimed) {
      // Either not found, or already refunded / refund_pending
      const existing = await Order.findById(params.id).select('paymentStatus').lean() as
        { paymentStatus?: string } | null;
      if (!existing) return err('Order not found', 404);
      if (existing.paymentStatus === 'refunded' || existing.paymentStatus === 'refund_pending') {
        return err('Refund already initiated for this order', 409);
      }
      return err(`Cannot refund an order with payment status "${existing.paymentStatus}"`, 400);
    }

    // claimed is the pre-update document — use it as our order reference
    const order = claimed;

    // Hema033 FIX [HIGH-05]: guard against zero-total orders (e.g. 100% coupon)
    // Calling Paymob with amount=0 causes undefined gateway behaviour
    if (order.total <= 0) {
      // Revert the pessimistic lock on guard failure
      await Order.findByIdAndUpdate(params.id, { $set: { paymentStatus: 'paid' } });
      return err('Cannot refund a zero-value order', 400);
    }

    const refundAmount = Math.min(v.data.amount ?? order.total, order.total);
    if (refundAmount <= 0) {
      await Order.findByIdAndUpdate(params.id, { $set: { paymentStatus: 'paid' } });
      return err('Refund amount must be greater than zero', 400);
    }

    // ── Online refund: must call Paymob first, then update DB ────
    const isOnline = order.paymentMethod === 'paymob' || order.paymentMethod === 'card';
    let refundId: string | undefined;

    if (isOnline) {
      if (!order.paymobTransactionId) {
        // FIX (BUG-07): Revert pessimistic lock — no Paymob call was made
        await Order.findByIdAndUpdate(params.id, { $set: { paymentStatus: 'paid' } });
        return err('Cannot refund: missing Paymob transaction ID', 400);
      }
      try {
        const result = await refundPaymobTransaction(
          order.paymobTransactionId,
          Math.round(refundAmount * 100),
        );
        if (!result.success) {
          // FIX (BUG-07): Revert pessimistic lock on Paymob decline
          await Order.findByIdAndUpdate(params.id, { $set: { paymentStatus: 'paid' } });
          return err('Paymob refund declined', 502);
        }
        refundId = result.refundId;
      } catch (e) {
        // V055 FIX: Distinguish 4xx (e.g. amount exceeds limit) from 5xx/Network errors
        // FIX (BUG-07): Always revert pessimistic lock on any Paymob gateway error
        await Order.findByIdAndUpdate(params.id, { $set: { paymentStatus: 'paid' } })
          .catch((e: unknown) => logger.warn('[Refund] Failed to revert paymentStatus lock', { error: String(e) }));
        const { PaymobClientError } = await import('@/lib/paymob');
        if (e instanceof PaymobClientError) {
          return err(e.message, e.status);
        }
        logger.error('[OrderAPI] Paymob refund failed', {
          orderId: params.id,
          error:   e instanceof Error ? e.message : String(e),
        });
        return err('Refund gateway error — please retry', 502);
      }
    }

    // V098 FIX: Use ProcessRefundUseCase for DB finalisation.
    // The use case handles idempotency, status validation, and the status update.
    // For online refunds, Paymob was already called above; the use case finalises the DB record.
    // Additional fields (refundedAmount, paymobRefundId) are patched below.
    const refundResult = await processRefundUseCase({
      orderId:        params.id,
      reason:         v.data.reason,
      actorId:        session.user.id,
      idempotencyKey: `refund:${params.id}:${session.user.id}`,
    });
    if (!refundResult.ok) {
      logger.error('[OrderAPI] processRefundUseCase returned error after Paymob succeeded', {
        code: refundResult.code, message: refundResult.message, orderId: params.id,
      });
      return err('Refund gateway succeeded but DB update failed — contact support', 500);
    }
    // Patch additional audit fields that the use case does not own
    await withDbRetry('refund:order.patch', () => Order.findByIdAndUpdate(
      params.id,
      {
        $set: {
          refundedAt:     new Date(),
          refundedAmount: refundAmount,
          ...(refundId ? { paymobRefundId: refundId } : {}),
        },
      },
    ));

    logger.info('[OrderAPI] Refund completed', {
      orderId:     params.id,
      orderNumber: order.orderNumber,
      refundAmount,
      refundId,
      adminId:     session.user.id,
      reason:      v.data.reason,
    });

    // Hemaxxx11 FIX C-04: use createAuditLogEntry() for HMAC-chain integrity.
    // WEAK-CODE-01 FIX (V049) preserved: financial ops must never lose audit trail.
    // createAuditLogEntry() already logs at ERROR level on failure internally.
    void createAuditLogEntry({
      userId:     session.user.id,
      action:     'order.refunded',
      resource:   'Order',
      resourceId: params.id,
      details:    { orderNumber: order.orderNumber, refundAmount, refundId, reason: v.data.reason },
      ip:         getIP(req),
    });

    // Use the dedicated refund email template (not orderConfirmation)
    enqueueEmail({ type: 'refund', order: order.toObject(), refundAmount })
      .catch((e: unknown) => logger.warn('[Refund] Refund email failed', { error: String(e) }));

    return ok({
      message:       'Refund completed successfully',
      orderNumber:   order.orderNumber,
      refundAmount,
      refundId,
      paymentStatus: 'refunded',
    });
  }
// V039 FIX [MED-01]: rate limit refund endpoint — financial endpoint must not be
// open to unlimited calls. 10 refunds/min per IP is generous for admin use.
}, { rateMax: 5, rateWindow: 60, failClosed: true });