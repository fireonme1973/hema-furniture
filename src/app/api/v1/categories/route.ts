// src/app/api/v1/categories/route.ts — XXXHema V096
// Public endpoint: returns the merged list of built-in + admin-managed
// categories, optionally with per-category product counts.
//
// GET /api/v1/categories
//   ?includeCount=true   — attach product count per category (auth not required)
//   ?activeOnly=true     — filter to isActive categories only (default: true)
//
// Response shape:
//   { success: true, data: { categories: Category[] } }
//
// Each Category:
//   { id, slug, nameEn, nameAr, isActive, sortOrder, isBuiltin, productCount? }
//
// Rate limit: 60 requests / 60 s per IP (same as public product search).
// Cache: 5-minute in-memory/Redis cache per query shape.
import { NextRequest } from 'next/server';
import { connectDB, Category, Product } from '@/lib/mongodb';
import { ok, withErrorHandler } from '@/lib/api';
import { cacheGet, cacheSet } from '@/lib/redis';
import { PRODUCT_CATEGORIES } from '@/lib/constants';

export interface PublicCategory {
  id:           string;
  slug:         string;
  nameEn:       string;
  nameAr:       string;
  isActive:     boolean;
  sortOrder:    number;
  isBuiltin:    boolean;
  productCount?: number;
}

// ── Builtin categories derived from the single source of truth ────
const BUILTINS: PublicCategory[] = PRODUCT_CATEGORIES.map((c, i) => ({
  id:        `builtin:${c.key}`,
  slug:      c.key,
  nameEn:    c.labelEn,
  nameAr:    c.labelAr,
  isActive:  true,
  sortOrder: i,       // preserve declaration order
  isBuiltin: true,
}));

export const GET = withErrorHandler(async (req: NextRequest) => {
  const url          = req.nextUrl;
  const includeCount = url.searchParams.get('includeCount') === 'true';
  const activeOnly   = url.searchParams.get('activeOnly') !== 'false'; // default true

  const cacheKey = `categories:list|count:${includeCount}|active:${activeOnly}`;
  const cached   = await cacheGet<{ categories: PublicCategory[] }>(cacheKey);
  if (cached) return ok(cached);

  await connectDB();

  // 1. Fetch admin-managed custom categories from DB
  const dbQuery: Record<string, unknown> = {};
  if (activeOnly) dbQuery.isActive = true;

  const dbCats = await Category.find(dbQuery).sort({ sortOrder: 1, createdAt: 1 }).lean() as Array<{
    _id: { toString(): string };
    slug: string;
    nameEn: string;
    nameAr: string;
    isActive: boolean;
    sortOrder: number;
  }>;

  // 2. Merge: builtins first, then custom categories that don't shadow a builtin slug
  const builtinSlugs = new Set(BUILTINS.map(b => b.slug));
  const customOnly   = dbCats.filter(d => !builtinSlugs.has(d.slug));

  // Builtin DB overrides: if admin created a DB row with the same slug as a builtin,
  // use the DB row's nameEn/nameAr/sortOrder/isActive (allows admin relabelling).
  const builtinOverrides = new Map(
    dbCats.filter(d => builtinSlugs.has(d.slug)).map(d => [d.slug, d]),
  );

  const builtins: PublicCategory[] = BUILTINS
    .map(b => {
      const override = builtinOverrides.get(b.slug);
      if (!override) return b;
      return {
        id:        override._id.toString(),
        slug:      override.slug,
        nameEn:    override.nameEn,
        nameAr:    override.nameAr,
        isActive:  override.isActive,
        sortOrder: override.sortOrder,
        isBuiltin: true,
      };
    })
    .filter(b => !activeOnly || b.isActive);

  const custom: PublicCategory[] = customOnly.map(d => ({
    id:        d._id.toString(),
    slug:      d.slug,
    nameEn:    d.nameEn,
    nameAr:    d.nameAr,
    isActive:  d.isActive,
    sortOrder: d.sortOrder,
    isBuiltin: false,
  }));

  let categories: PublicCategory[] = [
    ...builtins,
    ...custom,
  ].sort((a, b) => a.sortOrder - b.sortOrder || a.nameEn.localeCompare(b.nameEn));

  // 3. Optionally attach product counts (one aggregation pipeline)
  if (includeCount) {
    const countFilter: Record<string, unknown> = { isActive: true };
    const agg = await Product.aggregate([
      { $match: countFilter },
      { $group: { _id: '$category.main', count: { $sum: 1 } } },
    ]);
    const countMap = new Map<string, number>(agg.map((a: { _id: string; count: number }) => [a._id, a.count]));

    categories = categories.map(c => ({
      ...c,
      productCount: countMap.get(c.slug) ?? 0,
    }));
  }

  const result = { categories };
  // Cache for 5 minutes (shorter TTL when counts are included since stock changes)
  await cacheSet(cacheKey, result, includeCount ? 120 : 300);

  return ok(result);
}, { rateMax: 60, rateWindow: 60 });
