// src/app/api/admin/bulk-stock/route.ts
//
// CRIT-02 FIX: Corrected permission name from 'write:products' (non-existent)
//              to 'write:product' (matches authz.ts definitions).
// HIGH-03 FIX: Wrapped req.json() in try-catch to return 400 on malformed JSON
//              instead of leaking an unhandled 500 error.
// MED-02 FIX:  Added content-length guard (1MB cap) to prevent oversized payloads
//              from bypassing the 500-item array limit via huge field values.

import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler } from '@/lib/api';
import { requirePermission } from '@/lib/authz';
import { connectDB, Product } from '@/lib/mongodb';

interface StockUpdate {
  id:    string;
  stock: number;
}

export const POST = withErrorHandler(async (req: NextRequest) => {
  // CRIT-02 FIX: was 'write:products' (typo) — requirePermission returned an
  // error for every caller because that permission string does not exist in authz.ts.
  const authz = await requirePermission(req, 'write:product');
  if (!authz.ok) return authz.response;

  // MED-02 FIX: Reject oversized payloads before parsing JSON.
  // A valid bulk update of 500 items fits well within 1 MB; anything larger
  // is either an attack or a client bug.
  const contentLength = req.headers.get('content-length');
  if (contentLength && parseInt(contentLength, 10) > 1_048_576) {
    return NextResponse.json(
      { success: false, error: 'Request body too large (max 1 MB)' },
      { status: 413 }
    );
  }

  // HIGH-03 FIX: Wrap req.json() in try-catch so malformed JSON returns 400
  // instead of an unhandled exception that would surface as a raw 500 error.
  let body: { updates?: unknown };
  try {
    body = await req.json() as { updates?: unknown };
  } catch {
    return NextResponse.json(
      { success: false, error: 'Invalid JSON body' },
      { status: 400 }
    );
  }

  const updates = body?.updates;

  if (!Array.isArray(updates) || updates.length === 0) {
    return NextResponse.json({ success: false, error: 'updates must be a non-empty array' }, { status: 400 });
  }

  if (updates.length > 500) {
    return NextResponse.json({ success: false, error: 'Cannot update more than 500 products at once' }, { status: 400 });
  }

  // Validate each entry
  const validated: StockUpdate[] = [];
  for (const u of updates) {
    if (typeof u !== 'object' || u === null || !('id' in u) || !('stock' in u)) {
      return NextResponse.json({ success: false, error: 'Each update must have {id, stock}' }, { status: 400 });
    }
    const item = u as Record<string, unknown>;
    const stock = Number(item.stock);
    if (!Number.isInteger(stock) || stock < 0 || stock > 999999) {
      return NextResponse.json({ success: false, error: `Invalid stock value: ${item.stock}` }, { status: 400 });
    }
    validated.push({ id: String(item.id), stock });
  }

  await connectDB();

  // Run all updates in parallel using bulkWrite for efficiency
  const bulkOps = validated.map((u) => ({
    updateOne: {
      filter: { _id: u.id },
      update: { $set: { stock: u.stock, updatedAt: new Date() } },
    },
  }));

  const result = await Product.bulkWrite(bulkOps);

  return NextResponse.json({
    success:  true,
    data: {
      matched:  result.matchedCount,
      modified: result.modifiedCount,
    },
  });
});
