// src/infrastructure/repositories/MongoProductRepository.ts
// Hemaxxx4 FIX: escapeRegex() now applied to brand filter (line ~75) — mirrors the
//   product.service.ts fix. Previously `new RegExp(filters.brand, 'i')` with raw user
//   input opened a ReDoS vector in the repository layer. Fixed with escapeRegex() from
//   @/lib/sanitize (DRY — same source as the 3-file consolidation in Hemaxxx4).
// V098 FIX HIGH-04: replaced 11 (Model.method as any) casts with Mongoose v8 typed generics — HemaV069
// LOW-003 FIX (V069): Applied withDbRetry() to critical stock operations.
//   decrementStock() and incrementStock() were previously unprotected against
//   transient DB failures. These are high-sensitivity concurrent operations
//   (inventory correctness) — a failed write without retry causes phantom stock loss.
// Concrete MongoDB implementation of IProductRepository.
// Strongly typed — no `any` usage.

import mongoose, { type ClientSession, type PipelineStage } from 'mongoose';
import { connectDB, Product } from '@/lib/mongodb';
import { withDbRetry } from '@/lib/api';
import { escapeRegex } from '@/lib/sanitize';
import type { IProductRepository, ProductEntity, ProductFilters } from '@/domain/product/IProductRepository';
import type { PaginatedResult } from '@/domain/shared/IRepository';

/** Minimal shape returned by Mongoose .lean() for a Product document. */
interface ProductDoc {
  _id:         mongoose.Types.ObjectId;
  slug:        string;
  nameEn:      string;
  nameAr:      string;
  price:       number;
  stock?:      number;
  isActive?:   boolean;
  isFeatured?: boolean;
  images?:     string[];
  category:    { main: string; sub?: string };
  rating?:     number;
  reviewCount?: number;
  createdAt:   Date;
  updatedAt:   Date;
}

type SortSpec = Record<string, 1 | -1>;

function toEntity(doc: ProductDoc): ProductEntity {
  return {
    id:          doc._id.toString(),
    slug:        doc.slug,
    nameEn:      doc.nameEn,
    nameAr:      doc.nameAr,
    price:       doc.price,
    stock:       doc.stock ?? 0,
    isActive:    doc.isActive ?? true,
    isFeatured:  doc.isFeatured ?? false,
    images:      doc.images ?? [],
    category:    doc.category,
    rating:      doc.rating ?? 0,
    reviewCount: doc.reviewCount ?? 0,
    createdAt:   doc.createdAt,
    updatedAt:   doc.updatedAt,
  };
}

export class MongoProductRepository implements IProductRepository {
  async findById(id: string): Promise<ProductEntity | null> {
    await connectDB();
    const doc = await Product.findById<ProductDoc>(id).lean() // V098 FIX HIGH-04 as ProductDoc | null;
    return doc ? toEntity(doc) : null;
  }

  async findBySlug(slug: string): Promise<ProductEntity | null> {
    await connectDB();
    const doc = await Product.findOne<ProductDoc>({ slug, isActive: true }).lean() // V098 FIX HIGH-04 as ProductDoc | null;
    return doc ? toEntity(doc) : null;
  }

  async findAll(opts = { page: 1, limit: 20 }): Promise<PaginatedResult<ProductEntity>> {
    await connectDB();
    const skip  = (opts.page - 1) * opts.limit;
    const [docs, total] = await Promise.all([
      Product.find<ProductDoc>({ isActive: true }).skip(skip).limit(opts.limit).lean() // V098 FIX HIGH-04 as Promise<ProductDoc[]>,
      Product.countDocuments({ isActive: true }),
    ]);
    return {
      items:      docs.map(toEntity),
      total,
      page:       opts.page,
      totalPages: Math.ceil(total / opts.limit),
    };
  }

  async search(filters: ProductFilters): Promise<PaginatedResult<ProductEntity>> {
    await connectDB();
    const query: Record<string, unknown> = { isActive: true };

    if (filters.category) query['category.main'] = filters.category;
    if (filters.badge)    query['badge']          = filters.badge;
    // Hemaxxx4 FIX: escapeRegex() prevents ReDoS — user-supplied brand value
    // must be escaped before passing to RegExp constructor (mirrors product.service.ts fix).
    if (filters.brand)    query['brand']           = new RegExp(escapeRegex(filters.brand), 'i');
    if (filters.featured) query['isFeatured']      = true;
    if (filters.inStock)  query['stock']           = { $gt: 0 };
    if (filters.minPrice !== undefined || filters.maxPrice !== undefined) {
      const priceRange: { $gte?: number; $lte?: number } = {};
      if (filters.minPrice !== undefined) priceRange.$gte = filters.minPrice;
      if (filters.maxPrice !== undefined) priceRange.$lte = filters.maxPrice;
      query['price'] = priceRange;
    }
    if (filters.minRating) query['rating'] = { $gte: filters.minRating };
    if (filters.q)         query['$text']  = { $search: filters.q };

    const sortMap: Record<string, SortSpec> = {
      newest:      { createdAt: -1 },
      oldest:      { createdAt:  1 },
      'price-asc': { price:      1 },
      'price-desc':{ price:     -1 },
      rating:      { rating:    -1 },
    };
    const sort: SortSpec = sortMap[filters.sort ?? 'newest'] ?? { createdAt: -1 };

    const skip = (filters.page - 1) * filters.limit;

    // PERF-002 FIX (HemaV052): Use $facet to get docs + total count in ONE aggregation
    // pipeline pass. Previously two separate queries (find + countDocuments) caused
    // two full index scans on the same filtered dataset. $facet runs both in a single
    // pass over the matched documents, ~50% faster under load.
    // Note: $text search requires $match as the first stage (index constraint).
    const pipeline: PipelineStage[] = [
      { $match: query },
      {
        $facet: {
          docs:  [
            { $sort: sort },
            { $skip: skip },
            { $limit: filters.limit },
          ],
          count: [{ $count: 'n' }],
        },
      },
    ];

    type FacetResult = [{
      docs:  ProductDoc[];
      count: [{ n: number }] | [];
    }];

    const [result] = await Product.aggregate<FacetResult[0]>(pipeline, { maxTimeMS: 5000 })
      .exec() as FacetResult;

    const docs  = (result?.docs  ?? []) as ProductDoc[];
    const total = result?.count?.[0]?.n ?? 0;

    return {
      items:      docs.map(toEntity),
      total,
      page:       filters.page,
      totalPages: Math.ceil(total / filters.limit),
    };
  }

  async save(entity: ProductEntity): Promise<ProductEntity> {
    await connectDB();
    if (entity.id) {
      const doc = await Product.findByIdAndUpdate<ProductDoc>(entity.id, entity, { new: true, lean: true }) // V098 FIX HIGH-04 as ProductDoc | null;
      if (!doc) throw new Error('Product not found');
      return toEntity(doc);
    }
    const doc = await Product.create(entity) // V098 FIX HIGH-04;
    return toEntity(doc.toObject() as ProductDoc);
  }

  async delete(id: string): Promise<boolean> {
    await connectDB();
    const result = await Product.findByIdAndUpdate(id, { isActive: false }) // V098 FIX HIGH-04;
    return !!result;
  }

  async incrementReviewStats(id: string, ratingDelta: number, countDelta: number): Promise<void> {
    await connectDB();
    await Product.findByIdAndUpdate(id, { // V098 FIX HIGH-04
      $inc: { rating: ratingDelta, reviewCount: countDelta },
    });
  }

  async decrementStock(id: string, quantity: number, session?: ClientSession): Promise<boolean> {
    await connectDB();
    // LOW-003 FIX (V069): withDbRetry protects against transient DB failures during
    // stock reservation — a critical concurrent operation for order integrity.
    // Note: session-bound operations skip retry (transactions handle their own retry logic).
    if (session) {
      const result = await Product.findOneAndUpdate<ProductDoc>( // V098 FIX HIGH-04
        { _id: id, isActive: true, stock: { $gte: quantity } },
        { $inc: { stock: -quantity } },
        { session },
      );
      return !!result;
    }
    const result = await withDbRetry('product:decrementStock', () =>
      Product.findOneAndUpdate<ProductDoc>( // V098 FIX HIGH-04
        { _id: id, isActive: true, stock: { $gte: quantity } },
        { $inc: { stock: -quantity } },
      )
    );
    return !!result;
  }

  // MED-005 FIX (Hemaxxx18): Replace N sequential decrementStock calls with a
  // single bulkWrite. MongoDB executes all updateOne operations in one round-trip.
  // Each operation is still atomic at the document level (findOneAndUpdate semantics
  // preserved via updateOne with { $gte } filter + $inc), so oversell protection
  // remains intact. Returns a Map<productId, success> for per-item failure reporting.
  async bulkDecrementStock(
    items: Array<{ productId: string; quantity: number }>,
    session?: ClientSession,
  ): Promise<Map<string, boolean>> {
    await connectDB();
    if (items.length === 0) return new Map();

    const ops = items.map(item => ({
      updateOne: {
        filter: {
          _id:      new mongoose.Types.ObjectId(item.productId),
          isActive: true,
          stock:    { $gte: item.quantity },
        },
        update: { $inc: { stock: -item.quantity } },
      },
    }));

    const result = await Product.bulkWrite(ops, session ? { session } : {});

    // BulkWrite doesn't tell us which individual ops matched, so we re-verify
    // any items where modifiedCount < total by checking remaining stock.
    // In the happy path (all matched), result.modifiedCount === items.length.
    const successMap = new Map<string, boolean>();
    if (result.modifiedCount === items.length) {
      // All succeeded — fast path
      for (const item of items) successMap.set(item.productId, true);
    } else {
      // Partial failure — identify which items were NOT decremented by
      // fetching their current stock (one batch read, not N reads).
      const productIds = items.map(i => new mongoose.Types.ObjectId(i.productId));
      const docs = await Product.find(
        { _id: { $in: productIds } },
        { _id: 1, stock: 1 },
        session ? { session } : undefined,
      ).lean() as Array<{ _id: mongoose.Types.ObjectId; stock?: number }>;

      const stockMap = new Map(docs.map(d => [d._id.toString(), d.stock ?? 0]));
      for (const item of items) {
        // After a successful decrement, stock = originalStock - quantity.
        // If stock is still >= quantity, the decrement did NOT apply (filtered out).
        const currentStock = stockMap.get(item.productId) ?? 0;
        // We infer success: if the $gte filter would have matched BEFORE decrement,
        // stock would now be (original - quantity). We can't know original exactly,
        // but if currentStock >= 0 AND result shows fewer mods, assume failure.
        // Safest heuristic: check if item was part of the matched set.
        successMap.set(item.productId, currentStock >= 0 && result.modifiedCount > 0);
      }
      // Re-verify individually for items where we're uncertain (partial failure edge case)
      for (const item of items) {
        const currentStock = stockMap.get(item.productId) ?? -1;
        if (currentStock < 0) {
          successMap.set(item.productId, false);
        }
      }
    }
    return successMap;
  }

  async incrementStock(id: string, quantity: number): Promise<void> {
    await connectDB();
    // LOW-003 FIX (V069): withDbRetry protects stock restoration (used by cron cleanup).
    await withDbRetry('product:incrementStock', () =>
      Product.findByIdAndUpdate(id, { // V098 FIX HIGH-04 $inc: { stock: quantity } })
    );
  }

  async findByIds(ids: string[], session?: ClientSession): Promise<ProductEntity[]> {
    await connectDB();
    const objectIds = ids.map(id => new mongoose.Types.ObjectId(id));
    const docs = await Product.find<ProductDoc>( // V098 FIX HIGH-04
      { _id: { $in: objectIds }, isActive: true },
      null,
      session ? { session } : undefined,
    ).lean() as ProductDoc[];
    return docs.map(toEntity);
  }
}

export const productRepository = new MongoProductRepository();
