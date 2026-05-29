// src/... — HemaV094: materialized facets + multi-layer cache
import { connectDB, Product } from '@/lib/mongodb';
import { cacheGet, cacheSet, cacheDel } from '@/lib/redis';
import { logger } from '@/lib/logger';
import { sanitizeQuery, escapeRegex } from '@/lib/sanitize';
import type { IProduct } from '@/types';

export interface ProductFilters {
  category?:  string;
  sort?:      string;
  maxPrice?:  number;
  minPrice?:  number;
  q?:         string;
  featured?:  boolean;
  badge?:     string;
  brand?:     string;
  minRating?: number;
  inStock?:   boolean;
  page?:      number;
  limit?:     number;
}

export interface ProductListResult {
  products:   IProduct[];
  pagination: { page: number; limit: number; total: number; pages: number };
  facets:     { brands: string[]; priceMin: number; priceMax: number };
}

const SORT_MAP: Record<string, Record<string, 1 | -1>> = {
  newest:    { createdAt: -1 },
  popular:   { reviewCount: -1, rating: -1 },
  priceLow:  { price: 1 },
  priceHigh: { price: -1 },
  rating:    { rating: -1 },
};

/** Build a deterministic cache key from filter params */
function filterCacheKey(filters: ProductFilters): string {
  const parts = [
    `cat:${filters.category ?? 'all'}`,
    `sort:${filters.sort ?? 'newest'}`,
    `p:${filters.page ?? 1}`,
    `l:${filters.limit ?? 12}`,
    ...(filters.q         ? [`q:${filters.q}`]               : []),
    ...(filters.badge     ? [`badge:${filters.badge}`]        : []),
    ...(filters.brand     ? [`brand:${filters.brand}`]        : []),
    ...(filters.minPrice  ? [`min:${filters.minPrice}`]       : []),
    ...(filters.maxPrice  ? [`max:${filters.maxPrice}`]       : []),
    ...(filters.minRating ? [`rat:${filters.minRating}`]      : []),
    ...(filters.featured  ? ['featured:1']                    : []),
    ...(filters.inStock   ? ['instock:1']                     : []),
  ];
  return `products:${parts.join('|')}`;
}

export async function listProducts(filters: ProductFilters): Promise<ProductListResult> {
  await connectDB();

  const page  = Math.max(1, filters.page  ?? 1);
  const limit = Math.min(50, Math.max(1, filters.limit ?? 12));
  const skip  = (page - 1) * limit;

  // V011: P2-07 — treat very-short search queries (<2 chars) as if they had
  // no `q` for cache-key purposes. The previous code skipped both the $text
  // filter AND the cache layer for these queries, hammering Mongo with a full
  // unfiltered scan on every keystroke and never caching the result. By
  // dropping `q` from the cache key (when too short to be a real text query)
  // we coalesce them with the cold "all products" page.
  const effectiveFilters = (filters.q && filters.q.trim().length >= 2)
    ? filters
    : { ...filters, q: undefined };
  const cacheKey = filterCacheKey(effectiveFilters);
  if (!effectiveFilters.q) {
    const cached = await cacheGet<ProductListResult>(cacheKey);
    if (cached) return cached;
  }

  // Build MongoDB filter
  const filter: Record<string, unknown> = { isActive: true };
  if (filters.category)  filter['category.main'] = filters.category;
  if (filters.badge)     filter.badge            = filters.badge;
  if (filters.featured)  filter.isFeatured       = true;
  // PERF-FIX (Hemaxxx1): Brand filter was using case-insensitive regex ($regex) which
  // bypassed the MongoDB index entirely causing full collection scans.
  // Fix: use exact equality. Brand values are stored normalized (trimmed) so equality
  // is correct. The compound index { brand:1, isActive:1 } in product.schema.ts
  // makes this O(log n) instead of O(n).
  if (filters.brand)     filter.brand            = filters.brand.trim();
  if (filters.inStock)   filter.stock            = { $gt: 0 };
  if (filters.minRating) filter.rating           = { $gte: filters.minRating };
  if (filters.maxPrice || filters.minPrice) {
    filter.price = {
      ...(filters.minPrice ? { $gte: filters.minPrice } : {}),
      ...(filters.maxPrice ? { $lte: filters.maxPrice } : {}),
    };
  }
  if (filters.q) {
    // Sanitize before text search to prevent injection
    const safe = sanitizeQuery(filters.q);
    if (safe.length >= 2) filter.$text = { $search: safe };
  }

  const sort = SORT_MAP[filters.sort ?? 'newest'] ?? SORT_MAP.newest;

  // Facets: materialized and cached per category (5 min TTL)
  const facetKey = `facets:${filters.category ?? 'all'}`;
  let facets = await cacheGet<{ brands: string[]; priceMin: number; priceMax: number }>(facetKey);

  if (!facets) {
    const baseFilter: Record<string, unknown> = { isActive: true };
    if (filters.category) baseFilter['category.main'] = filters.category;

    const [brands, priceAgg] = await Promise.all([
      Product.distinct('brand', baseFilter),
      Product.aggregate([
        { $match: baseFilter },
        { $group: { _id: null, min: { $min: '$price' }, max: { $max: '$price' } } },
      ]),
    ]);

    facets = {
      brands:   (brands as string[]).filter(Boolean).sort(),
      priceMin: priceAgg[0]?.min ?? 0,
      priceMax: priceAgg[0]?.max ?? 50_000,
    };
    await cacheSet(facetKey, facets, 300);
    logger.debug('[ProductService] Facets computed', { category: filters.category ?? 'all' });
  }

  const [products, total] = await Promise.all([
    Product.find(filter).sort(sort).skip(skip).limit(limit).lean(),
    Product.countDocuments(filter),
  ]);

  const result: ProductListResult = {
    products:   products as unknown as IProduct[],
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
    facets,
  };

  // Hemaxxx6 PERF: raised TTL from 120 s → 300 s to match the facets cache TTL
  // and reduce MongoDB load. The shop page ISR is 1800 s, so 300 s is still
  // well inside that window. On-demand invalidation via invalidateProductCache()
  // ensures fresh data is served immediately after admin writes.
  if (!effectiveFilters.q) await cacheSet(cacheKey, result, 300);

  return result;
}

export async function getProduct(idOrSlug: string): Promise<IProduct | null> {
  await connectDB();

  const cacheKey = `product:${idOrSlug}`;
  const cached   = await cacheGet<IProduct>(cacheKey);
  if (cached) return cached;

  const isId = /^[a-f\d]{24}$/i.test(idOrSlug);
  const doc  = isId
    ? await Product.findById(idOrSlug).lean()
    : await Product.findOne({ slug: idOrSlug, isActive: true }).lean();

  if (!doc) return null;

  await cacheSet(cacheKey, doc, 300);
  return doc as unknown as IProduct;
}

export async function invalidateProductCache(productId?: string): Promise<void> {
  const tasks: Promise<void>[] = [];

  if (productId) {
    tasks.push(cacheDel(`product:${productId}`));
  }

  // Invalidate all category facets + product list pages.
  // XXXHema V096: includes dynamic DB-managed category slugs alongside builtins.
  // We fetch slugs from the Category collection at invalidation time so new
  // admin-created categories are automatically covered without hardcoding.
  const builtinCategories = ['all', 'living', 'bedroom', 'dining', 'office', 'outdoor'];
  let allCategories = builtinCategories;

  try {
    const { Category } = await import('@/lib/mongodb');
    const dbCats = await Category.find({}, { slug: 1, _id: 0 }).lean() as { slug: string }[];
    const dbSlugs = dbCats.map(c => c.slug).filter(s => !builtinCategories.includes(s));
    allCategories = [...builtinCategories, ...dbSlugs];
  } catch {
    // If DB is unavailable during cache invalidation, fall back to builtins only
    logger.warn('[ProductService] Could not fetch dynamic categories for cache invalidation');
  }

  tasks.push(...allCategories.map(c => cacheDel(`facets:${c}`)));

  await Promise.all(tasks);
  logger.info('[ProductService] Cache invalidated', { productId: productId ?? 'all' });
}

/**
 * Invalidate the public /api/v1/categories cache entries.
 * Call this whenever admin creates, updates, or deletes a Category document.
 */
export async function invalidateCategoriesCache(): Promise<void> {
  await Promise.all([
    cacheDel('categories:list|count:false|active:true'),
    cacheDel('categories:list|count:true|active:true'),
    cacheDel('categories:list|count:false|active:false'),
    cacheDel('categories:list|count:true|active:false'),
  ]);
  logger.info('[ProductService] Categories cache invalidated');
}
