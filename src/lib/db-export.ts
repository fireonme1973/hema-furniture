// src/lib/db-export.ts — Hemaxxx7
// Hemaxxx7 FIX-3: importDatabase now wraps every collection's deleteMany+insertMany
//   inside a single MongoDB client session with a multi-document transaction.
//   Previously, each collection was mutated independently — if the process crashed
//   mid-restore (e.g. after users were deleted but before orders were inserted),
//   the database was left in a partially-restored, corrupt state with no rollback path.
//
//   Fix strategy:
//     1. Open a mongoose client session (requires a MongoDB replica-set or Atlas).
//     2. Start a transaction.
//     3. Run all deleteMany + insertMany ops inside the session.
//     4. Commit on full success; abort on any error → atomic all-or-nothing restore.
//
//   Replica-set detection: if the driver reports that transactions are unsupported
//   (standalone mongod), we fall back to the original sequential approach and log a
//   clear warning — this preserves backward-compat with local dev envs that use
//   standalone MongoDB.

import mongoose from 'mongoose';
import { connectDB, Product, Order, User, Coupon, Review, Category } from './mongodb';

export interface DbExport {
  version: string;
  exportedAt: string;
  collections: {
    products:   unknown[];
    users:      unknown[];
    coupons:    unknown[];
    categories: unknown[];
    reviews:    unknown[];
    orders:     unknown[];
  };
}

export async function exportDatabase(): Promise<DbExport> {
  await connectDB();
  const [products, users, coupons, categories, reviews, orders] = await Promise.all([
    Product.find({}).lean(),
    User.find({}).lean(),
    Coupon.find({}).lean(),
    Category.find({}).lean(),
    Review.find({}).lean(),
    Order.find({}).lean(),
  ]);
  return {
    version: '1.0',
    exportedAt: new Date().toISOString(),
    collections: { products, users, coupons, categories, reviews, orders },
  };
}

export interface RestoreResult {
  restored:      Record<string, number>;
  skipped:       string[];
  errors:        string[];
  transactional: boolean; // true = atomic commit, false = best-effort fallback
}

// ── Transactional restore (replica-set / Atlas) ──────────────────────────────
async function importTransactional(
  tasks: Array<{ name: string; model: typeof Product; docs: unknown[] }>,
  result: RestoreResult,
): Promise<void> {
  const session = await mongoose.startSession();
  try {
    await session.withTransaction(async () => {
      for (const { name, model, docs } of tasks) {
        if (!docs.length) { result.skipped.push(name); continue; }
        await model.deleteMany({}).session(session);
        await model.insertMany(docs, { ordered: false, session });
        result.restored[name] = docs.length;
      }
    });
    result.transactional = true;
  } finally {
    await session.endSession();
  }
}

// ── Non-transactional fallback (standalone mongod — dev only) ────────────────
async function importBestEffort(
  tasks: Array<{ name: string; model: typeof Product; docs: unknown[] }>,
  result: RestoreResult,
): Promise<void> {
  result.transactional = false;
  for (const { name, model, docs } of tasks) {
    if (!docs.length) { result.skipped.push(name); continue; }
    try {
      await model.deleteMany({});
      await model.insertMany(docs, { ordered: false });
      result.restored[name] = docs.length;
    } catch (e) {
      result.errors.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

export async function importDatabase(data: DbExport): Promise<RestoreResult> {
  await connectDB();

  const result: RestoreResult = {
    restored:      {},
    skipped:       [],
    errors:        [],
    transactional: false,
  };

  const cols = data.collections ?? {};

  // Restore order: independent collections first, then dependents (users last to
  // avoid FK-style issues if any hook depends on other collections existing).
  const tasks: Array<{ name: string; model: typeof Product; docs: unknown[] }> = [
    { name: 'products',   model: Product  as typeof Product, docs: cols.products   ?? [] },
    { name: 'coupons',    model: Coupon   as typeof Product, docs: cols.coupons    ?? [] },
    { name: 'categories', model: Category as typeof Product, docs: cols.categories ?? [] },
    { name: 'reviews',    model: Review   as typeof Product, docs: cols.reviews    ?? [] },
    { name: 'orders',     model: Order    as typeof Product, docs: cols.orders     ?? [] },
    { name: 'users',      model: User     as typeof Product, docs: cols.users      ?? [] },
  ];

  // Hemaxxx7 FIX-3: attempt transactional restore first.
  // MongoDB transactions require a replica-set. On a standalone mongod (local dev)
  // the driver throws "Transaction numbers are only allowed on a replica member" —
  // we detect this and fall back to the sequential approach with a warning.
  try {
    await importTransactional(tasks, result);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    const isStandalone =
      msg.includes('Transaction numbers are only allowed on a replica member') ||
      msg.includes('not supported for sharded clusters') ||
      msg.includes('Sessions are not supported');

    if (isStandalone) {
      // Clear partial result — best-effort will repopulate
      result.restored = {};
      result.skipped  = [];
      result.errors   = [];
      console.warn(
        '[db-export] MongoDB transactions unavailable (standalone). ' +
        'Falling back to best-effort sequential restore. ' +
        'For atomic restores, use a replica-set or Atlas.',
      );
      await importBestEffort(tasks, result);
    } else {
      // Real error (network, auth, schema) — surface it
      result.errors.push(`transaction: ${msg}`);
    }
  }

  return result;
}
