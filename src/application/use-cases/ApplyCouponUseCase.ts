// src/application/use-cases/ApplyCouponUseCase.ts
// V098 FIX MED-03 (domain layer): Extracts coupon validation from CreateOrderUseCase
// into an independently testable unit. No NextRequest/NextResponse — pure domain logic.
//
// MED-003 FIX (Hemaxxx18): Corrected field name drift between CouponEntity and this use case.
// The CouponEntity (ICouponRepository.ts) defines:
//   maxUses, usedCount, perUserLimit, type ('percentage'|'fixed'), value
// The previous use case incorrectly referenced:
//   usageLimit, timesUsed, discountType, discountValue
// These fields don't exist on CouponEntity — they always resolved to undefined,
// causing: (a) usage-limit checks to always pass (Infinity), (b) discount to always be 0.

import { couponRepository } from '@/infrastructure/repositories';
import { Money }            from '@/domain/shared/value-objects/Money';
import { logger }           from '@/lib/logger';

export interface ApplyCouponInput {
  couponCode: string;
  subtotal:   number;  // in EGP, before discount
  userId?:    string;  // for per-user coupon tracking (optional)
}

export type ApplyCouponResult =
  | {
      ok:              true;
      discountAmount:  number;  // EGP value to subtract from subtotal
      cappedDiscount:  number;  // discountAmount capped at subtotal (never negative total)
      couponId:        string;
      discountType:    'percentage' | 'fixed';
    }
  | { ok: false; code: 'NOT_FOUND' | 'EXPIRED' | 'MIN_ORDER' | 'USAGE_LIMIT'; message: string };

export async function applyCouponUseCase(input: ApplyCouponInput): Promise<ApplyCouponResult> {
  const { couponCode, subtotal, userId } = input;

  const coupon = await couponRepository.findByCode(couponCode.trim().toUpperCase());

  if (!coupon) {
    return { ok: false, code: 'NOT_FOUND', message: `Coupon "${couponCode}" not found or inactive` };
  }

  // ── Expiry ────────────────────────────────────────────────────────────────
  if (coupon.expiresAt && new Date(coupon.expiresAt as string) < new Date()) {
    return { ok: false, code: 'EXPIRED', message: 'This coupon has expired' };
  }

  // ── Minimum order value ───────────────────────────────────────────────────
  const minOrder = (coupon.minOrderValue as number | undefined) ?? 0;
  if (subtotal < minOrder) {
    return {
      ok: false,
      code: 'MIN_ORDER',
      message: `This coupon requires a minimum order of ${minOrder} EGP`,
    };
  }

  // ── Usage limit ───────────────────────────────────────────────────────────
  // MED-003 FIX: CouponEntity uses 'maxUses' (max total uses) and 'usedCount'
  // (how many times claimed so far). The previous code read non-existent fields
  // 'usageLimit' and 'timesUsed', which always resolved to undefined, making
  // every coupon appear to have unlimited usage.
  const maxUses  = coupon.maxUses ?? Infinity;
  const usedCount = coupon.usedCount ?? 0;
  if (usedCount >= maxUses) {
    return { ok: false, code: 'USAGE_LIMIT', message: 'This coupon has reached its usage limit' };
  }

  // ── Calculate discount (Money value object prevents floating-point drift) ──
  // MED-003 FIX: CouponEntity uses 'type' and 'value', not 'discountType'/'discountValue'.
  const subtotalMoney = Money.fromEGP(subtotal);
  let discountAmount: number;

  if (coupon.type === 'percentage') {
    const pct = Math.min(Number(coupon.value ?? 0), 100);
    discountAmount = subtotalMoney.percentage(pct).toEGP();
  } else {
    discountAmount = Money.fromEGP(Number(coupon.value ?? 0)).toEGP();
  }

  const cappedDiscount = Math.min(discountAmount, subtotal);

  logger.info('[ApplyCouponUseCase] coupon applied', {
    couponCode,
    discountType:   coupon.type,
    discountAmount,
    cappedDiscount,
    subtotal,
    userId,
  });

  return {
    ok:             true,
    discountAmount,
    cappedDiscount,
    couponId:       String(coupon.id),
    discountType:   coupon.type,
  };
}
