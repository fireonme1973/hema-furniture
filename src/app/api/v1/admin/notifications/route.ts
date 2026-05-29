// src/app/api/v1/admin/notifications/route.ts — V098
// Hemaxxx5: eliminated all `any` casts — introduced OrderLean / ProductLean interfaces.
// Returns pending order count + latest orders + low-stock products.
import { NextRequest } from 'next/server';
import { connectDB, Order, Product } from '@/lib/mongodb';
import { ok, withErrorHandler } from '@/lib/api';
import { requirePermission } from '@/lib/authz';
import { getStockThreshold } from '@/lib/stock-alert-config';

/** Lean shape of an Order document projected for the notifications endpoint. */
interface OrderLean {
  _id:        unknown;
  orderNumber?: string;
  customer?:  { firstName?: string; lastName?: string };
  total?:     number;
  status?:    string;
  createdAt?: Date;
}

/** Lean shape of a Product document selected for stock alerts. */
interface ProductLean {
  _id:    unknown;
  nameEn?: string;
  nameAr?: string;
  stock?:  number;
  slug?:   string;
  images?: unknown[];
}

export const GET = withErrorHandler(async (req: NextRequest) => {
  const auth = await requirePermission(req, 'read:coupon');
  if (!auth.ok) return auth.response;

  await connectDB();

  const since24h  = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const threshold = getStockThreshold();

  const [pendingCount, newTodayCount, latestOrders, lowStockProducts] = await Promise.all([
    Order.countDocuments({ status: 'pending' }),
    Order.countDocuments({ status: 'pending', createdAt: { $gte: since24h } }),
    Order.find(
      { status: 'pending' },
      { orderNumber: 1, 'customer.firstName': 1, 'customer.lastName': 1, total: 1, createdAt: 1, status: 1 }
    ).sort({ createdAt: -1 }).limit(6).lean() as Promise<OrderLean[]>,
    Product.find({ stock: { $lte: threshold }, isActive: { $ne: false } })
      .select('nameEn nameAr stock images slug')
      .sort({ stock: 1 })
      .limit(10)
      .lean() as Promise<ProductLean[]>,
  ]);

  return ok({
    pendingCount,
    newTodayCount,
    latestOrders: latestOrders.map(o => ({
      _id:         String(o._id),
      orderNumber: o.orderNumber,
      customer:    o.customer
        ? `${o.customer.firstName ?? ''} ${o.customer.lastName ?? ''}`.trim()
        : 'Guest',
      total:     o.total ?? 0,
      status:    o.status,
      createdAt: o.createdAt,
    })),
    stockAlerts: {
      threshold,
      count:    lowStockProducts.length,
      products: lowStockProducts.map(p => ({
        id:     String(p._id),
        nameEn: p.nameEn ?? '',
        nameAr: p.nameAr ?? '',
        stock:  p.stock ?? 0,
        slug:   p.slug ?? '',
        image:  Array.isArray(p.images) && p.images.length > 0 ? String(p.images[0]) : null,
      })),
    },
    checkedAt: new Date().toISOString(),
  });
}, { rateMax: 30, rateWindow: 60 });
