// src/app/api/v1/admin/analytics-charts/route.ts — V098
// GET /api/v1/admin/analytics-charts?range=7d|30d|90d
// Returns chart data for the analytics page.
import { NextRequest } from 'next/server';
import { ok, withErrorHandler } from '@/lib/api';
import { requirePermission } from '@/lib/authz';
import { connectDB, Order, Product } from '@/lib/mongodb';

type Range = '7d' | '30d' | '90d';

function getRangeDays(r: Range): number {
  return r === '7d' ? 7 : r === '90d' ? 90 : 30;
}

export const GET = withErrorHandler(async (req: NextRequest) => {
  const auth = await requirePermission(req, 'read:analytics');
  if (!auth.ok) return auth.response;

  const range  = (req.nextUrl.searchParams.get('range') ?? '30d') as Range;
  const days   = getRangeDays(range);
  const since  = new Date(Date.now() - days * 24 * 3600_000);
  const prevSince = new Date(Date.now() - days * 2 * 24 * 3600_000);

  await connectDB();

  const [
    dailyRevenue,
    categoryRevenue,
    topProducts,
    ordersByStatus,
    prevRevAgg,
    curRevAgg,
    prevOrderCount,
    curOrderCount,
  ] = await Promise.all([
    // Daily revenue + orders chart
    Order.aggregate([
      { $match: { createdAt: { $gte: since }, status: { $ne: 'cancelled' } } },
      { $group: {
          _id:     { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          revenue: { $sum: '$total' },
          orders:  { $sum: 1 },
      }},
      { $sort: { _id: 1 } },
    ]),
    // Revenue by category
    Order.aggregate([
      { $match: { createdAt: { $gte: since }, status: { $ne: 'cancelled' } } },
      { $unwind: '$items' },
      { $lookup: {
          from: 'products', localField: 'items.productId',
          foreignField: '_id', as: 'prod',
      }},
      { $unwind: { path: '$prod', preserveNullAndEmptyArrays: true } },
      { $group: {
          _id:     { $ifNull: ['$prod.category', 'other'] },
          revenue: { $sum: { $multiply: ['$items.price', '$items.quantity'] } },
          orders:  { $sum: 1 },
      }},
      { $sort: { revenue: -1 } },
    ]),
    // Top 5 products by revenue
    Order.aggregate([
      { $match: { createdAt: { $gte: since }, status: { $ne: 'cancelled' } } },
      { $unwind: '$items' },
      { $group: {
          _id:     '$items.productId',
          sold:    { $sum: '$items.quantity' },
          revenue: { $sum: { $multiply: ['$items.price', '$items.quantity'] } },
      }},
      { $sort: { revenue: -1 } },
      { $limit: 5 },
      { $lookup: { from: 'products', localField: '_id', foreignField: '_id', as: 'product' } },
      { $unwind: { path: '$product', preserveNullAndEmptyArrays: true } },
      { $project: {
          sold: 1, revenue: 1,
          nameEn: '$product.nameEn',
          nameAr: '$product.nameAr',
          image:  { $arrayElemAt: ['$product.images', 0] },
      }},
    ]),
    // Orders by status (in range)
    Order.aggregate([
      { $match: { createdAt: { $gte: since } } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
    // Previous period revenue (for comparison)
    Order.aggregate([
      { $match: { createdAt: { $gte: prevSince, $lt: since }, status: { $ne: 'cancelled' } } },
      { $group: { _id: null, total: { $sum: '$total' } } },
    ]),
    // Current period revenue
    Order.aggregate([
      { $match: { createdAt: { $gte: since }, status: { $ne: 'cancelled' } } },
      { $group: { _id: null, total: { $sum: '$total' } } },
    ]),
    Order.countDocuments({ createdAt: { $gte: prevSince, $lt: since } }),
    Order.countDocuments({ createdAt: { $gte: since } }),
  ]);

  interface RevAgg       { _id: null;   total: number }
  interface DailyAgg     { _id: string; revenue: number; orders: number }
  interface StatusAgg    { _id: string; count: number }
  interface CategoryAgg  { _id: string; revenue: number; orders: number }
  interface TopProductAgg { nameEn?: string; nameAr?: string; sold: number; revenue: number; image?: string }

  const curRev  = (curRevAgg[0]  as RevAgg | undefined)?.total ?? 0;
  const prevRev = (prevRevAgg[0] as RevAgg | undefined)?.total ?? 0;

  // Fill missing days in chart with 0
  const chartMap: Record<string, { revenue: number; orders: number }> = {};
  (dailyRevenue as DailyAgg[]).forEach(d => { chartMap[d._id] = { revenue: d.revenue, orders: d.orders }; });
  const filledChart: { date: string; revenue: number; orders: number }[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(Date.now() - i * 24 * 3600_000);
    const key = d.toISOString().slice(0, 10);
    filledChart.push({ date: key, revenue: chartMap[key]?.revenue ?? 0, orders: chartMap[key]?.orders ?? 0 });
  }

  const statusMap: Record<string, number> = {};
  (ordersByStatus as StatusAgg[]).forEach(s => { statusMap[s._id] = s.count; });

  const revenueChange = prevRev > 0 ? Math.round(((curRev - prevRev) / prevRev) * 100) : 0;
  const ordersChange  = prevOrderCount > 0 ? Math.round(((curOrderCount - prevOrderCount) / prevOrderCount) * 100) : 0;
  const avgOrder      = curOrderCount > 0 ? Math.round(curRev / curOrderCount) : 0;

  return ok({
    range,
    summary: {
      revenue:       curRev,
      revenueChange,
      orders:        curOrderCount,
      ordersChange,
      avgOrder,
    },
    dailyChart:      filledChart,
    categoryRevenue: (categoryRevenue as CategoryAgg[]).map(c => ({
      category: c._id,
      revenue:  c.revenue,
      orders:   c.orders,
    })),
    topProducts: (topProducts as TopProductAgg[]).map(p => ({
      nameEn:  p.nameEn  ?? 'Unknown',
      nameAr:  p.nameAr  ?? '',
      sold:    p.sold,
      revenue: p.revenue,
      image:   p.image   ?? null,
    })),
    ordersByStatus: statusMap,
  });
}, { rateMax: 20, rateWindow: 60 });
