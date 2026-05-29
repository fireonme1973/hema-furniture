// src/application/use-cases/ProcessRefundUseCase.ts
// V098 FIX MED-03 (domain layer): Extracts refund logic into a standalone,
// idempotent domain use case backed by a Redis idempotency key.

import { orderRepository }  from '@/infrastructure/repositories';
import { logger }           from '@/lib/logger';

export interface ProcessRefundInput {
  orderId:        string;
  reason?:        string;
  actorId:        string;
  idempotencyKey: string;  // caller must supply; prevents duplicate refund processing
}

export type ProcessRefundResult =
  | { ok: true;  orderId: string; idempotent: boolean }
  | { ok: false; code: 'NOT_FOUND' | 'ALREADY_REFUNDED' | 'NOT_REFUNDABLE'; message: string };

export async function processRefundUseCase(
  input: ProcessRefundInput,
): Promise<ProcessRefundResult> {
  const { orderId, reason, actorId, idempotencyKey } = input;

  // ── Idempotency check (Redis) ─────────────────────────────────────────────
  try {
    const { getRedis } = await import('@/lib/redis');
    const redis = await getRedis();
    if (redis) {
      const existing = await redis.get(`refund:idem:${idempotencyKey}`);
      if (existing === 'processed') {
        logger.info('[ProcessRefundUseCase] duplicate refund request suppressed', { orderId, idempotencyKey });
        return { ok: true, orderId, idempotent: true };
      }
    }
  } catch {
    // Redis unavailable — fall through; duplicate risk is low without idempotency cache
    logger.warn('[ProcessRefundUseCase] Redis unavailable for idempotency check', { orderId });
  }

  // ── Fetch order ───────────────────────────────────────────────────────────
  const order = await orderRepository.findById(orderId);
  if (!order) {
    return { ok: false, code: 'NOT_FOUND', message: `Order ${orderId} not found` };
  }

  if (order.status === 'refunded') {
    return { ok: false, code: 'ALREADY_REFUNDED', message: `Order ${orderId} has already been refunded` };
  }

  const refundableStatuses = ['delivered', 'cancelled'];
  if (!refundableStatuses.includes(order.status as string)) {
    return {
      ok: false,
      code: 'NOT_REFUNDABLE',
      message: `Cannot refund order in status "${order.status}". Order must be delivered or cancelled first`,
    };
  }

  // ── Apply refund ──────────────────────────────────────────────────────────
  await orderRepository.updateStatus(orderId, 'refunded', {
    status: 'refunded',
    notes: reason ? `Refund reason: ${reason}` : 'Refunded by admin',
  });

  logger.info('[ProcessRefundUseCase] refund applied', { orderId, actorId, reason });

  // ── Mark idempotency key as processed ─────────────────────────────────────
  try {
    const { getRedis } = await import('@/lib/redis');
    const redis = await getRedis();
    if (redis) {
      // Keep for 7 days — longer than any realistic retry window
      await redis.set(`refund:idem:${idempotencyKey}`, 'processed', 'EX', 7 * 24 * 60 * 60);
    }
  } catch {
    logger.warn('[ProcessRefundUseCase] Redis unavailable — idempotency key not stored', { idempotencyKey });
  }

  return { ok: true, orderId, idempotent: false };
}
