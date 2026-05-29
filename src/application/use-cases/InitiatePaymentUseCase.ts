// src/application/use-cases/InitiatePaymentUseCase.ts — HemaV051
// Launches a Paymob payment session for a confirmed order.
// V051 FIX: Discriminate between PaymobClientError (4xx) and Server Errors (5xx).
//   - Client Errors (e.g. invalid phone) are re-thrown to return 400 to the frontend.
//     Order status remains unchanged, stock is NOT restored, no failure emails sent.
//   - Server Errors trigger the existing fallback (stock restore, order failed, emails).
//   - Stock restoration parallelized using Promise.allSettled for robustness.

import { orderRepository, productRepository } from '@/infrastructure/repositories';
import { logger } from '@/lib/logger';
import { enqueueEmail } from '@/lib/queue';
import { PaymobClientError } from '@/lib/paymob'; // V051 FIX: Import specific error type
import type { IOrder } from '@/types';

export interface InitiatePaymentInput {
  orderId:     string;
  orderNumber: string;
  total:       number;
  items: Array<{
    nameEn:    string;
    price:     number;
    quantity:  number;
    productId: string;
  }>;
  customer: {
    firstName: string;
    lastName:  string;
    email:     string;
    phone:     string;
    city:      string;
  };
}

export interface InitiatePaymentResult {
  iframeUrl: string | null;
  warning?:  string;
}

export async function initiatePaymentUseCase(
  input: InitiatePaymentInput,
): Promise<InitiatePaymentResult> {
  try {
    const { createPaymobSession } = await import('@/lib/paymob');
    const paymobResult = await createPaymobSession(
      {
        amount: Math.round(input.total * 100),
        items:  input.items.map(i => ({
          name:         i.nameEn,
          amount_cents: Math.round(i.price * 100),
          description:  i.nameEn,
          quantity:     i.quantity,
        })),
      },
      {
        firstName: input.customer.firstName,
        lastName:  input.customer.lastName,
        email:     input.customer.email,
        phone:     input.customer.phone,
        city:      input.customer.city,
      },
    );

    await orderRepository.updatePaymentStatus(input.orderId, 'pending', {
      paymobOrderId: paymobResult.paymobOrderId.toString(),
    });

    return { iframeUrl: paymobResult.iframeUrl };

  } catch (e) {
    // ── V051 FIX: Do not punish the order for client/input errors (4xx) ──
    // If the user entered a wrong phone number or missing data, Paymob rejects with 4xx.
    // We MUST re-throw this so the API returns 400 to the user, allowing them to fix
    // their input WITHOUT losing their stock reservation or marking the order as failed.
    if (e instanceof PaymobClientError) {
      throw e; 
    }

    // ── Fallback for 5xx, Network Errors, or Circuit Open ──
    const reason = e instanceof Error ? e.message : 'Unknown error';
    logger.error('[InitiatePaymentUseCase] Paymob session failed critically', {
      orderNumber: input.orderNumber,
      reason,
    });

    // Restore stock for all items (parallelized for speed and to prevent partial blocking)
    try {
      const restorePromises = input.items.map(item => 
        productRepository.incrementStock(item.productId, item.quantity)
      );
      const results = await Promise.allSettled(restorePromises);
      
      const failedRestorations = results.filter(r => r.status === 'rejected');
      if (failedRestorations.length > 0) {
        logger.error('[InitiatePaymentUseCase] Stock restoration FAILED for some items — needs manual reconcile', {
          orderNumber: input.orderNumber,
          failedCount: failedRestorations.length,
        });
      }
    } catch (restoreErr) {
      logger.error('[InitiatePaymentUseCase] Stock restoration threw unexpected error', {
        orderNumber: input.orderNumber,
        error: restoreErr instanceof Error ? restoreErr.message : String(restoreErr),
      });
    }

    await orderRepository.updatePaymentStatus(input.orderId, 'failed');

    // Enqueue failure notifications (fire-and-forget)
    const orderStub = { orderNumber: input.orderNumber, _id: input.orderId } as unknown as IOrder;
    enqueueEmail({ type: 'paymentFailed',    order: orderStub })
      .catch((e: unknown) => logger.warn('[InitiatePayment] paymentFailed email failed', { error: String(e) }));
    enqueueEmail({ type: 'adminPaymentAlert', order: orderStub, reason })
      .catch((e: unknown) => logger.warn('[InitiatePayment] adminPaymentAlert email failed', { error: String(e) }));

    return {
      iframeUrl: null,
      warning:   'Payment session could not be created. Retry from your orders page.',
    };
  }
}