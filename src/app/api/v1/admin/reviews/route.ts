// src/app/api/v1/admin/reviews/route.ts — HemaV066
// Hemaxxx5: eliminated all `any` casts — introduced ReviewLean / ProductLean interfaces.
// V065 VULN-06: Added field projection to Review.find() — full document was returned
//   including all internal fields. Added cursor-based pagination alongside skip/limit
//   to avoid O(N) collection scans at high page numbers.
// V063 FIX-MED-05: Rate limit added — endpoint performs DB scan with no throttle.
// V050: admin review listing with filter
import { NextRequest } from 'next/server';
import { connectDB, Review, Product } from '@/lib/mongodb';
import { ok, withErrorHandler, getPagination, getCursorPagination } from '@/lib/api';
import { requirePermission } from '@/lib/authz';

// VULN-06 FIX (V065): Explicit projection — return only fields needed for admin UI.
const REVIEW_ADMIN_PROJECTION = {
  productId:    1,
  userId:       1,
  rating:       1,
  comment:      1,
  isApproved:   1,
  isFlagged:    1,
  flagReason:   1,
  helpfulCount: 1,
  createdAt:    1,
  updatedAt:    1,
} as const;

/** Lean shape of a Review document returned by REVIEW_ADMIN_PROJECTION. */
interface ReviewLean {
  _id:           unknown;
  productId?:    { toString(): string } | string;
  userId?:       unknown;
  rating?:       number;
  comment?:      string;
  isApproved?:   boolean;
  isFlagged?:    boolean;
  flagReason?:   string;
  helpfulCount?: number;
  createdAt?:    Date;
  updatedAt?:    Date;
}

/** Lean shape of a Product returned by .select('nameEn nameAr slug'). */
interface ProductLean {
  _id:    unknown;
  nameEn?: string;
  nameAr?: string;
  slug?:   string;
}

/** Build product lookup map keyed by string _id. */
function buildProductMap(products: ProductLean[]): Record<string, ProductLean> {
  return Object.fromEntries(products.map(p => [String(p._id), p]));
}

/** Collect unique product id strings from a set of reviews. */
function collectProductIds(reviews: ReviewLean[]): string[] {
  return [...new Set(reviews.map(r => r.productId?.toString()).filter(Boolean))] as string[];
}

/** Fetch product name data for a set of id strings. */
async function fetchProductsByIds(ids: string[]): Promise<ProductLean[]> {
  return Product.find({ _id: { $in: ids } })
    .select('nameEn nameAr slug')
    .lean() as Promise<ProductLean[]>;
}

// GET /api/v1/admin/reviews?approved=true|false&page=1&limit=20
// GET /api/v1/admin/reviews?approved=true|false&cursor=<id>&limit=20  (cursor mode)
export const GET = withErrorHandler(async (req: NextRequest) => {
  const auth = await requirePermission(req, 'delete:review:any');
  if (!auth.ok) return auth.response;

  await connectDB();
  const url      = new URL(req.url);
  const approved = url.searchParams.get('approved');

  const filter: Record<string, unknown> = {};
  if (approved === 'true')  filter.isApproved = true;
  if (approved === 'false') filter.isApproved = false;

  // VULN-06 FIX (V065): Prefer cursor pagination (O(1) at any depth) when
  // a cursor param is present; fall back to skip/limit for backwards-compat.
  if (url.searchParams.has('cursor')) {
    const { cursorFilter, limit } = getCursorPagination(req);
    const safLimit = Math.min(limit, 100);
    const pageItems = (await Review.find({ ...filter, ...cursorFilter }, REVIEW_ADMIN_PROJECTION)
      .sort({ _id: -1 })
      .limit(safLimit + 1)
      .lean()) as ReviewLean[];

    const hasMore    = pageItems.length > safLimit;
    const sliced     = hasMore ? pageItems.slice(0, safLimit) : pageItems;
    const nextCursor = hasMore ? String(sliced.at(-1)?._id) : null;

    const products   = await fetchProductsByIds(collectProductIds(sliced));
    const productMap = buildProductMap(products);
    const enriched   = sliced.map(r => ({ ...r, product: productMap[r.productId?.toString() ?? ''] ?? null }));

    return ok({ reviews: enriched, nextCursor, hasPreviousPage: Boolean(url.searchParams.get('cursor')) });
  }

  // Legacy skip/limit path — preserved for backwards-compat.
  const { page, limit, skip } = getPagination(req);
  const safLimit = Math.min(limit, 100);

  const [reviews, total] = await Promise.all([
    Review.find(filter, REVIEW_ADMIN_PROJECTION).sort({ createdAt: -1 }).skip(skip).limit(safLimit).lean() as Promise<ReviewLean[]>,
    Review.countDocuments(filter),
  ]);

  const products   = await fetchProductsByIds(collectProductIds(reviews));
  const productMap = buildProductMap(products);
  const enriched   = reviews.map(r => ({ ...r, product: productMap[r.productId?.toString() ?? ''] ?? null }));

  return ok({ reviews: enriched, pagination: { page, limit: safLimit, total, pages: Math.ceil(total / safLimit) } });
// V063 FIX-MED-05: Rate limit retained.
}, { rateMax: 10, rateWindow: 60 });
