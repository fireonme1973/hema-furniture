// src/app/api/admin/export/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { withErrorHandler } from '@/lib/api';
import { requirePermission } from '@/lib/authz';
import { connectDB, Product, Order } from '@/lib/mongodb';
import { decryptOrdersPII } from '@/lib/field-encryption';

// V098 FIX CRIT-03: hard cap to prevent OOM on large datasets
const MAX_EXPORT_ROWS = 10_000;

function escapeCsv(value: unknown): string {
  const str = value === null || value === undefined ? '' : String(value);
  if (str.includes(',') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function row(cells: unknown[]): string {
  return cells.map(escapeCsv).join(',');
}

function formatDate(date: unknown): string {
  if (!date) return '';
  try { return new Date(date as string).toISOString().replace('T', ' ').slice(0, 19); }
  catch { return ''; }
}

export const GET = withErrorHandler(async (req: NextRequest) => {
  const authz = await requirePermission(req, 'export:data') // Hemaxxx9 FIX-12: export:data is admin-only;
  if (!authz.ok) return authz.response;

  const type = req.nextUrl.searchParams.get('type') ?? 'orders';

  if (type !== 'orders' && type !== 'products') {
    return NextResponse.json({ success: false, error: 'type must be "orders" or "products"' }, { status: 400 });
  }

  await connectDB();

  let csv = '';
  let filename = '';

  if (type === 'orders') {
    filename = `hema-orders-${new Date().toISOString().slice(0, 10)}.csv`;

    const headers = [
      'Order Number', 'Date', 'Status', 'Payment Method', 'Payment Status',
      'Customer First Name', 'Customer Last Name', 'Email', 'Phone',
      'City', 'Governorate', 'Street', 'Postal Code',
      'Items Count', 'Items Summary',
      'Subtotal (EGP)', 'Shipping (EGP)', 'Discount (EGP)', 'Total (EGP)',
      'Tracking Number', 'Notes',
    ];

    const orders = await Order.find({})
      .select('orderNumber createdAt status paymentMethod paymentStatus customer shippingAddress items subtotal shipping discount total trackingNumber notes')
      .sort({ createdAt: -1 })
      .limit(MAX_EXPORT_ROWS)
      .lean();
    // Fix: .lean() bypasses post-find hooks — decrypt PII fields explicitly
    decryptOrdersPII(orders);

    const rows = orders.map((o) => {
      const items = (o.items as Array<{ nameEn?: string; quantity?: number; price?: number }>) ?? [];
      const itemsSummary = items.map((i) => `${i.nameEn ?? ''}×${i.quantity ?? 1}`).join('; ');
      const customer = o.customer ?? {};
      const addr     = o.shippingAddress ?? {};

      return row([
        o.orderNumber,
        formatDate(o.createdAt),
        o.status,
        o.paymentMethod,
        o.paymentStatus,
        customer.firstName,
        customer.lastName,
        customer.email,
        customer.phone,
        addr.city,
        addr.governorate,
        addr.street,
        addr.postalCode,
        items.length,
        itemsSummary,
        o.subtotal,
        o.shipping ?? 0,
        o.discount ?? 0,
        o.total,
        o.trackingNumber ?? '',
        o.notes ?? '',
      ]);
    });

    csv = [row(headers), ...rows].join('\n');

  } else {
    filename = `hema-products-${new Date().toISOString().slice(0, 10)}.csv`;

    const headers = [
      'Slug', 'Name (EN)', 'Name (AR)',
      'Category', 'Sub-Category',
      'Price (EGP)', 'Old Price (EGP)',
      'Stock', 'SKU',
      'Badge', 'Rating', 'Review Count',
      'Material', 'Brand',
      'Colors', 'Variants Count',
      'Width (cm)', 'Depth (cm)', 'Height (cm)',
      'Created At',
    ];

    const products = await Product.find({})
      .select('slug nameEn nameAr category price oldPrice stock sku badge rating reviewCount material materialAr brand colors variants dimensions createdAt')
      .sort({ createdAt: -1 })
      .limit(MAX_EXPORT_ROWS)
      .lean();

    const rows = products.map((p) => {
      const cat = p.category ?? {};
      const dim = p.dimensions as { width?: number; depth?: number; height?: number } ?? {};
      const colors = p.colors ?? [];
      const variants = p.variants as unknown[] ?? [];

      return row([
        p.slug,
        p.nameEn,
        p.nameAr,
        cat.main,
        cat.sub,
        p.price,
        p.oldPrice ?? '',
        p.stock ?? 0,
        p.sku ?? '',
        p.badge ?? '',
        p.rating ?? 0,
        p.reviewCount ?? 0,
        p.material ?? '',
        p.brand ?? '',
        colors.join('; '),
        variants.length,
        dim.width ?? '',
        dim.depth ?? '',
        dim.height ?? '',
        formatDate(p.createdAt),
      ]);
    });

    csv = [row(headers), ...rows].join('\n');
  }

  const response = new NextResponse(csv, {
    status: 200,
    headers: {
      'Content-Type':        'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control':       'no-store',
    },
  });
  // V098 FIX CRIT-03: warn caller if result was truncated
  const rowCount = type === 'orders'
    ? (csv.split('\n').length - 1)
    : (csv.split('\n').length - 1);
  if (rowCount >= MAX_EXPORT_ROWS) {
    response.headers.set('X-Export-Truncated', 'true');
    response.headers.set('X-Export-Max-Rows', String(MAX_EXPORT_ROWS));
  }
  return response;
});
