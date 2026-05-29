// src/... — HemaV066: isAllowedImageUrl consolidated into lib/validators (MED-01)
// V037: productId ObjectId validation + GET rate limit 60/min
import { NextRequest } from 'next/server';
import { z } from 'zod';
import { connectDB, Review, Product, Order } from '@/lib/mongodb';
import { ok, err, withErrorHandler, validateBody, getPagination, withDbRetry } from '@/lib/api';
import { requirePermission } from '@/lib/authz';
import { sanitize } from '@/lib/sanitize';
import { isAllowedImageUrl } from '@/lib/validators';

// GET /api/v1/reviews?productId=xxx
export const GET = withErrorHandler(async (req: NextRequest) => {
  await connectDB();
  const { page, limit, skip } = getPagination(req);
  const url       = new URL(req.url);
  const productId = url.searchParams.get('productId');

  if (!productId) return err('productId is required', 400);
  // VULN-06 FIX: validate productId format to prevent NoSQL injection / crash vectors
  if (!/^[a-f\d]{24}$/i.test(productId)) return err('Invalid productId', 400);

  const [reviews, total] = await Promise.all([
    Review.find({ productId, isApproved: true })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .lean(),
    Review.countDocuments({ productId, isApproved: true }),
  ]);

  return ok({ reviews, pagination: { page, limit, total, pages: Math.ceil(total / limit) } });
}, { rateMax: 60, rateWindow: 60 }); // VULN-06 FIX: rate limit GET to 60 req/min per IP

const CreateReviewSchema = z.object({
  productId: z.string().min(1),
  rating:    z.number().int().min(1).max(5),
  // sanitize: strip any HTML/script tags from user-supplied text before storing
  title:     z.string().max(100).transform(v => sanitize(v)).optional(),
  body:      z.string().min(10, 'Review must be at least 10 characters').max(2000).transform(v => sanitize(v)),
  // VULN-03 FIX: restrict images to allowed domains only (Cloudinary etc.) — prevents SSRF
  images:    z.array(
    z.string()
      .url()
      .refine(isAllowedImageUrl, 'Image must be hosted on an allowed domain (Cloudinary, Unsplash, or Placehold)')
  ).max(5).optional(),
});

/** Minimal shape of a persisted Review document — enough for the post-create aggregation. */
interface ReviewDoc {
  productId: unknown;
  [key: string]: unknown;
}

// POST /api/v1/reviews
export const POST = withErrorHandler(async (req: NextRequest) => {
  const auth = await requirePermission(req, 'write:review:own');
  if (!auth.ok) return auth.response;
  const session = auth.session;
  // Hemaxxx5: guard replaces all `session!` non-null assertions below.
  // requirePermission guarantees session is set when auth.ok — this makes
  // the invariant explicit and removes the need for the `!` operator.
  if (!session?.user?.id) return err('Session missing after auth — unexpected', 500, 'INTERNAL');
  const userId = session.user.id;
  {
    const v = await validateBody(req, CreateReviewSchema);
    if ('error' in v) return v.error;

    await connectDB();
    const { productId, rating, title, body, images } = v.data;

    // Check if already reviewed
    const existing = await Review.findOne({ productId, userId });
    if (existing) return err('You have already reviewed this product', 409);

    // V009 FIX: verified-purchase requires BOTH delivery AND successful payment.
    // Previous check accepted COD orders marked delivered even if paymentStatus
    // remained 'pending' (manual cash collection never confirmed) — yielding
    // false "Verified Purchase" badges for unpaid carts.
    const hasPurchased = await Order.findOne({
      userId,
      'items.productId': productId,
      status: 'delivered',
      paymentStatus: 'paid',
    });

    // V061 FIX-D: withDbRetry wraps Review.create — review submission is write-heavy;
    // transient deadlocks must not surface as 500s. Idempotency: the existing-review
    // check above (findOne) means a retry cannot create duplicates.
    const review = await withDbRetry<ReviewDoc>('review:create', () => Review.create({
      productId,
      userId,
      userName:           sanitize(session.user.name ?? ''),
      rating,
      title,
      body,
      images,
      isVerifiedPurchase: !!hasPurchased,
      // V027 FIX (High #1): disable auto-approval — all new reviews enter a
      // moderation queue (isApproved=false) and are only visible after an admin
      // approves them at /admin/reviews. This prevents spam, offensive content,
      // and fake reviews from appearing on product pages immediately.
      isApproved:         false,
    }));

     // ── BUG-10 FIX (V072): Removed premature product rating update ──────────
    // A newly submitted review is saved with isApproved=false (pending moderation).
    // Running $avg on isApproved=true skips the new review, wasting a DB query.
    // Furthermore, calculating ratings on unapproved reviews would expose unverified
    // scores in API responses once approved. The product's aggregate rating MUST ONLY
    // be updated by the admin action that sets isApproved=true (in the admin route).
    return ok(review, 201);
  }
}, { rateMax: 20, rateWindow: 600 }); // V011: P2-05 — cap review POST at 10 per IP / 10 min
