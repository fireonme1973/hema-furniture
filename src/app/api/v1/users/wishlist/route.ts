// src/... — HemaV094: Zod validation on productId
// FIX (BUG-09): Replaced two-phase $addToSet/$pull with a single aggregation
//   pipeline update that atomically toggles the item in one DB round-trip.
// BUG-003 FIX (XXX_FIXED_V1): rateMax:20/rateWindow:60 added to POST handler.
//   Previously no rateMax/rateWindow options were passed to withErrorHandler,
//   leaving the endpoint unthrottled. An authenticated user could hammer this
//   endpoint to produce thousands of MongoDB aggregation pipeline writes per second.
import { NextRequest } from 'next/server';
import { z }           from 'zod';
import { Types }       from 'mongoose';
import { connectDB, User } from '@/lib/mongodb';
import { ok, err, withErrorHandler, validateBody } from '@/lib/api';
import { requirePermission } from '@/lib/authz';

const WishlistSchema = z.object({
  // MongoDB ObjectId: exactly 24 hexadecimal characters.
  // Rejecting anything else prevents NoSQL injection via malformed IDs.
  productId: z.string()
               .min(1,  'productId required')
               .max(24, 'Invalid productId')
               .regex(/^[a-f\d]{24}$/i, 'Invalid productId format'),
});

// POST /api/v1/users/wishlist  { productId }  — toggles add / remove
// BUG-003 FIX (XXX_FIXED_V1): rate limit options are at the end of this handler.
export const POST = withErrorHandler(async (req: NextRequest) => {
  // V005: any authenticated user may modify their own wishlist.
  const auth = await requirePermission(req, 'manage:wishlist:own');
  if (!auth.ok) return auth.response;
  const session = auth.session;
  const v = await validateBody(req, WishlistSchema);
  if ('error' in v) return v.error;

  await connectDB();

  // FIX (BUG-09): Replace the two-phase $addToSet/$pull with a single aggregation
  // pipeline update. The pipeline uses $cond to atomically toggle: if productId is
  // already in the wishlist it is filtered out ($pull equivalent), otherwise it is
  // appended ($addToSet equivalent). This eliminates the second DB round-trip and the
  // error-prone length-comparison logic from the previous implementation.
  const productOid = new Types.ObjectId(v.data.productId);
  const result = await User.findOneAndUpdate(
    { _id: session.user.id },
    [
      {
        $set: {
          wishlist: {
            $cond: [
              { $in: [productOid, '$wishlist'] },
              // Already present → remove it
              {
                $filter: {
                  input: '$wishlist',
                  cond:  { $ne: ['$$this', productOid] },
                },
              },
              // Not present → append it
              { $concatArrays: ['$wishlist', [productOid]] },
            ],
          },
        },
      },
    ],
    { new: true, projection: { wishlist: 1 } },
  ).lean();

  if (!result) return err('User not found', 404);

  // Determine whether we just added or removed the item
  const added = result.wishlist.some(id => id.equals(productOid));

  return ok({ wishlist: result.wishlist.map(id => id.toString()), added });
// BUG-003 FIX (XXX_FIXED_V1): 20 writes/min per IP — wishlist toggles are low-frequency
// user actions; a tighter limit than GET-only endpoints is appropriate since each call
// writes to MongoDB via an aggregation pipeline update.
}, { rateMax: 20, rateWindow: 60 });
