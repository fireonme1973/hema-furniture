// src/app/api/v1/analytics/export/route.ts
// CSV export endpoint for admin analytics reports
import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler }          from '@/lib/api';
import { requirePermission }         from '@/lib/authz';
import { connectDB, Order, Product } from '@/lib/mongodb';
import { decryptOrdersPII }          from '@/lib/field-encryption';

// ── CSV helpers ───────────────────────────────────────────────────────────────

/** Escape a single CSV cell value */
function cell(v: unknown): string {
  if (v === null || v === undefined) return '';
  const s = String(v);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/** Convert array-of-objects to a CSV string */
function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return '';
  const headers = Object.keys(rows[0]);
  const lines   = [
    headers.map(cell).join(','),
    ...rows.map(r => headers.map(h => cell(r[h])).join(',')),
  ];
  return lines.join('\r\n');
}

function csvResponse(csv: string, filename: string): NextResponse {
  return new NextResponse(csv, {
    status: 200,
    headers: {
      'Content-Type':        'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control':       'no-store',
    },
  });
}

// ── Report generators ─────────────────────────────────────────────────────────

async function revenueReport(days: number) {
  await connectDB();
  const since = new Date(Date.now() - days * 24 * 3600_000);

  interface DayRow { _id: string; revenue: number; orders: number }
  const rows = await Order.aggregate<DayRow>([
    { $match: { createdAt: { $gte: since }, status: { $ne: 'cancelled' } } },
    { $group: {
        _id:     { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
        revenue: { $sum: '$total' },
        orders:  { $sum: 1 },
    }},
    { $sort: { _id: 1 } },
  ]);

  return toCsv(rows.map(r => ({
    Date:           r._id,
    'Revenue (EGP)': r.revenue.toFixed(2),
    'Order Count':  r.orders,
  })));
}

async function ordersReport(days: number) {
  await connectDB();
  const since = new Date(Date.now() - days * 24 * 3600_000);

  const orders = await Order.find({ createdAt: { $gte: since } })
    .sort({ createdAt: -1 })
    .limit(2000)
    .lean();
  // Fix: .lean() bypasses post-find hooks — decrypt PII fields explicitly
  decryptOrdersPII(orders);

  return toCsv(orders.map(o => ({
    'Order #':          o.orderNumber,
    Date:               new Date(o.createdAt).toISOString().slice(0, 10),
    'Customer Name':    `${o.customer?.firstName ?? ''} ${o.customer?.lastName ?? ''}`.trim(),
    'Customer Email':   o.customer?.email ?? '',
    'Customer Phone':   o.customer?.phone ?? '',
    Status:             o.status,
    'Payment Status':   o.paymentStatus ?? '',
    'Items Count':      (o.items ?? []).length,
    'Subtotal (EGP)':   (o.subtotal ?? 0).toFixed(2),
    'Shipping (EGP)':   (o.shipping ?? 0).toFixed(2),
    'Discount (EGP)':   (o.discount ?? 0).toFixed(2),
    'Total (EGP)':      (o.total ?? 0).toFixed(2),
    'Gov / City':       o.shippingAddress?.governorate
                          ? `${o.shippingAddress.governorate} / ${o.shippingAddress.city ?? ''}`
                          : '',
  })));
}

async function productsReport() {
  await connectDB();

  interface ProdRow {
    _id: unknown;
    sold: number;
    revenue: number;
    product: { nameEn: string; nameAr: string; price: number; category?: { main?: string } };
  }

  const rows = await Order.aggregate<ProdRow>([
    { $unwind: '$items' },
    { $group: {
        _id:     '$items.productId',
        sold:    { $sum: '$items.quantity' },
        revenue: { $sum: { $multiply: ['$items.price', '$items.quantity'] } },
    }},
    { $sort: { revenue: -1 } },
    { $limit: 200 },
    { $lookup: { from: 'products', localField: '_id', foreignField: '_id', as: 'product' } },
    { $unwind: '$product' },
  ]);

  return toCsv(rows.map((r, i) => ({
    Rank:              i + 1,
    'Product (EN)':   r.product?.nameEn ?? '',
    'Product (AR)':   r.product?.nameAr ?? '',
    Category:         r.product?.category?.main ?? '',
    'Unit Price (EGP)': (r.product?.price ?? 0).toFixed(2),
    'Units Sold':      r.sold,
    'Total Revenue (EGP)': r.revenue.toFixed(2),
  })));
}

// ── Route handler ─────────────────────────────────────────────────────────────

export const GET = withErrorHandler(async (req: NextRequest) => {
  const auth = await requirePermission(req, 'read:analytics');
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(req.url);
  const type = searchParams.get('type') ?? 'revenue';
  const days = Math.min(365, Math.max(1, Number(searchParams.get('days') ?? 30)));
  const date = new Date().toISOString().slice(0, 10);

  switch (type) {
    case 'orders': {
      const csv = await ordersReport(days);
      return csvResponse(csv, `hema-orders-${date}.csv`);
    }
    case 'products': {
      const csv = await productsReport();
      return csvResponse(csv, `hema-top-products-${date}.csv`);
    }
    case 'revenue':
    default: {
      const csv = await revenueReport(days);
      return csvResponse(csv, `hema-revenue-${date}.csv`);
    }
  }
}, { rateMax: 10, rateWindow: 60 });
