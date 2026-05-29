// src/app/api/v1/admin/reviews/[id]/route.ts — Hemaxxx8
// Hemaxxx8 FIX-3: Rating recalculation logic removed from this route.
//   Previously the route ran a MongoDB aggregation directly and called
//   Product.findByIdAndUpdate inline — business/persistence logic in the
//   presentation layer. That logic now lives entirely in MongoReviewRepository
//   (recalcProductRating + setApprovalStatus), where it belongs.
//
//   This route is now a thin adapter:
//     1. Auth + input validation  (presentation concern — stays here)
//     2. Delegate to reviewRepository.setApprovalStatus()  (repository concern)
//     3. Return HTTP response  (presentation concern — stays here)
import { NextRequest } from 'next/server';
import { z } from 'zod';
import { ok, err, withErrorHandler, validateBody, validateObjectId } from '@/lib/api';
import { requirePermission } from '@/lib/authz';
import { reviewRepository } from '@/infrastructure/repositories';

const PatchSchema = z.object({
  isApproved: z.boolean(),
});

// PATCH /api/v1/admin/reviews/[id]  { isApproved: boolean }
export const PATCH = withErrorHandler(async (req: NextRequest, ctx: unknown) => {
  const auth = await requirePermission(req, 'delete:review:any');
  if (!auth.ok) return auth.response;

  const { params } = ctx as { params: { id: string } };
  // Hema033 FIX [HIGH-01]: validate ObjectId format before hitting MongoDB
  const idErr = validateObjectId(params.id);
  if (idErr) return idErr;
  const v = await validateBody(req, PatchSchema);
  if ('error' in v) return v.error;

  // Hemaxxx8 FIX-3: single repository call handles DB update + rating recalc atomically.
  // No raw Model access, no aggregation pipeline, no cross-collection logic in this layer.
  const review = await reviewRepository.setApprovalStatus(params.id, v.data.isApproved);

  // setApprovalStatus returns null on reject (delete) — treat as success with no body
  if (!review && v.data.isApproved) {
    return err('Review not found', 404);
  }

  return ok(review ?? { id: params.id, isApproved: false });
}, { rateMax: 10, rateWindow: 60 }); // CRIT-03 FIX (V064)
