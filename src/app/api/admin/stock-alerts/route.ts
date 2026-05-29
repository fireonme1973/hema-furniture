// src/app/api/admin/stock-alerts/route.ts
//
// HIGH-03 FIX: Wrapped req.json() in try-catch in the POST handler to return
//              a proper 400 response on malformed JSON instead of a raw 500.

import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler } from '@/lib/api';
import { requirePermission } from '@/lib/authz';
import { connectDB, Product } from '@/lib/mongodb';
import { getStockAlertConfig, setStockThreshold } from '@/lib/stock-alert-config';

export const GET = withErrorHandler(async (req: NextRequest) => {
  const authz = await requirePermission(req, 'read:analytics');
  if (!authz.ok) return authz.response;

  const config = getStockAlertConfig();
  const threshold = config.threshold;

  await connectDB();

  const lowStockProducts = await Product.find({ stock: { $lte: threshold } })
    .select('nameEn nameAr slug stock images category')
    .sort({ stock: 1 })
    .limit(50)
    .lean();

  return NextResponse.json({
    success: true,
    data: {
      threshold,
      updatedAt: config.updatedAt,
      products: lowStockProducts.map((p) => ({
        id:       p._id.toString(),
        nameEn:   p.nameEn as string,
        nameAr:   p.nameAr as string,
        slug:     p.slug as string,
        stock:    p.stock as number,
        image:    Array.isArray(p.images) && p.images.length > 0 ? (p.images[0] as string) : null,
        category: p.category as string | undefined,
      })),
      total: lowStockProducts.length,
    },
  });
});

export const POST = withErrorHandler(async (req: NextRequest) => {
  const authz = await requirePermission(req, 'write:product');
  if (!authz.ok) return authz.response;

  // HIGH-03 FIX: Wrap req.json() in try-catch so malformed JSON returns 400
  // instead of surfacing as an unhandled 500 error.
  let body: { threshold?: unknown };
  try {
    body = await req.json() as { threshold?: unknown };
  } catch {
    return NextResponse.json({ success: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const raw = Number(body?.threshold);
  if (isNaN(raw) || raw < 0 || raw > 10000) {
    return NextResponse.json({ success: false, error: 'Invalid threshold (0–10000)' }, { status: 400 });
  }

  const config = setStockThreshold(raw);
  return NextResponse.json({ success: true, data: config });
});
