// src/application/use-cases/UpdateOrderStatusUseCase.ts
// V098 FIX MED-03 (domain layer): Extracts order status-update logic from the
// API route handler into a standalone, testable domain use case.
// Enforces the state-machine transition rules as the single source of truth.

import { orderRepository }  from '@/infrastructure/repositories';
import { logger }           from '@/lib/logger';
import type { OrderStatus } from '@/types';

// ── Valid transitions state machine ──────────────────────────────────────────
// Terminal states have empty arrays — no transitions allowed.
const ORDER_TRANSITIONS: Record<string, readonly string[]> = {
  pending:          ['confirmed', 'processing', 'out_for_delivery', 'cancelled'],
  confirmed:        ['processing', 'out_for_delivery', 'cancelled'],
  processing:       ['out_for_delivery', 'cancelled'],
  out_for_delivery: ['delivered', 'cancelled'],
  delivered:        [],  // terminal
  cancelled:        [],  // terminal
  refunded:         [],  // terminal
} as const;

export interface UpdateOrderStatusInput {
  orderId:        string;
  newStatus:      OrderStatus;
  trackingNumber?: string;
  notes?:          string;
  actorId:         string;
  actorRole:       string;
}

export type UpdateOrderStatusResult =
  | { ok: true;  orderId: string; previousStatus: string; newStatus: OrderStatus }
  | { ok: false; code: 'NOT_FOUND' | 'INVALID_TRANSITION' | 'TERMINAL_STATE'; message: string };

export async function updateOrderStatusUseCase(
  input: UpdateOrderStatusInput,
): Promise<UpdateOrderStatusResult> {
  const { orderId, newStatus, trackingNumber, notes, actorId } = input;

  // Fetch current order via repository (never hits Mongoose directly)
  const order = await orderRepository.findById(orderId);
  if (!order) {
    return { ok: false, code: 'NOT_FOUND', message: `Order ${orderId} not found` };
  }

  const currentStatus = order.status as string;
  const allowed = ORDER_TRANSITIONS[currentStatus] ?? [];

  if (allowed.length === 0) {
    return {
      ok: false,
      code: 'TERMINAL_STATE',
      message: `Order is in terminal state "${currentStatus}" — no further transitions are permitted`,
    };
  }

  if (!allowed.includes(newStatus)) {
    return {
      ok: false,
      code: 'INVALID_TRANSITION',
      message: `Cannot transition order from "${currentStatus}" to "${newStatus}". Allowed: ${allowed.join(', ')}`,
    };
  }

  // Apply the update via repository
  const patch: Record<string, unknown> = { status: newStatus };
  if (trackingNumber !== undefined) patch.trackingNumber = trackingNumber;
  if (notes !== undefined)          patch.notes = notes;

  const updated = await orderRepository.updateStatus(orderId, newStatus, patch);
  if (!updated) {
    return { ok: false, code: 'NOT_FOUND', message: `Order ${orderId} update returned null` };
  }

  logger.info('[UpdateOrderStatusUseCase] status updated', {
    orderId, previousStatus: currentStatus, newStatus, actorId,
  });

  return { ok: true, orderId, previousStatus: currentStatus, newStatus };
}
