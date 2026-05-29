// src/lib/db/connection.ts — Hemaxxx1
// Extracted from the monolithic mongodb.ts (God-File fix).
// Responsible for: Mongoose connection lifecycle, global plugin, atomic counter.

import mongoose from 'mongoose';
import { logger } from '@/lib/logger';
import { getSecretSync } from '@/lib/secrets';

// ── Strict Query Mode ─────────────────────────────────────────────
mongoose.set('strictQuery', true);

// ── Global maxTimeMS plugin ───────────────────────────────────────
// Caps every query at 8 s to prevent slow queries from stalling the pool.
mongoose.plugin((schema: mongoose.Schema) => {
  type MaxTimeable = { getOptions?: () => Record<string, unknown>; maxTimeMS: (ms: number) => void };
  function applyMaxTimeMS(this: unknown) {
    const ctx = this as MaxTimeable;
    if (typeof ctx.getOptions === 'function') {
      const opts = ctx.getOptions();
      if (!opts['maxTimeMS']) ctx.maxTimeMS(8000);
    }
  }
  schema.pre('find',             applyMaxTimeMS);
  schema.pre('findOne',          applyMaxTimeMS);
  schema.pre('findOneAndUpdate', applyMaxTimeMS);
  schema.pre('findOneAndDelete', applyMaxTimeMS);
  schema.pre('countDocuments',   applyMaxTimeMS);
  schema.pre('aggregate',        applyMaxTimeMS);
  // @ts-expect-error: Mongoose 8.x pre() overload types don't include updateMany/deleteMany
  schema.pre('updateMany', applyMaxTimeMS);
  // @ts-expect-error: Mongoose 8.x pre() overload types don't include deleteMany
  schema.pre('deleteMany', applyMaxTimeMS);
});

// ── Connection cache (survives Next.js hot-reload in dev) ─────────
declare global {
  var _mongoose: { conn: typeof mongoose | null; promise: Promise<typeof mongoose> | null };
}
let cached = global._mongoose ?? { conn: null, promise: null };
if (!global._mongoose) global._mongoose = cached;

const POOL_SIZE    = parseInt(process.env['MONGODB_POOL_SIZE']    ?? '10');
const SELECTION_MS = parseInt(process.env['MONGODB_SELECTION_MS'] ?? '10000');
const SOCKET_MS    = parseInt(process.env['MONGODB_SOCKET_MS']    ?? '45000');

export async function connectDB(): Promise<typeof mongoose> {
  const MONGODB_URI = getSecretSync('MONGODB_URI');
  if (!MONGODB_URI) throw new Error('MONGODB_URI is not defined in environment variables');
  if (cached.conn) return cached.conn;

  if (!cached.promise) {
    cached.promise = mongoose
      .connect(MONGODB_URI as string, {
        bufferCommands:           false,
        maxPoolSize:              POOL_SIZE,
        serverSelectionTimeoutMS: SELECTION_MS,
        socketTimeoutMS:          SOCKET_MS,
        retryWrites:              true,
        heartbeatFrequencyMS:     10_000,
      })
      .then(m => { logger.info('[MongoDB] Connected successfully'); return m; })
      .catch((err: unknown) => {
        cached.promise = null;
        logger.error('[MongoDB] Connection failed', { error: err instanceof Error ? err.message : String(err) });
        throw err;
      });
  }

  try {
    cached.conn = await cached.promise;
  } catch (err) {
    cached.promise = null;
    throw err;
  }

  return cached.conn;
}

// ── Atomic Counter ────────────────────────────────────────────────
interface ICounter { _id: string; seq: number; }
const CounterSchema = new mongoose.Schema<ICounter>({
  _id: { type: String, required: true },
  seq: { type: Number, default: 0 },
});
export const Counter = (mongoose.models['Counter'] || mongoose.model<ICounter>('Counter', CounterSchema)) as mongoose.Model<ICounter>;

export async function nextSeq(name: string): Promise<number> {
  const doc = await Counter.findByIdAndUpdate(
    name,
    { $inc: { seq: 1 } },
    { new: true, upsert: true },
  );
  if (!doc) throw new Error(`[Counter] Failed to increment sequence: ${name}`);
  return doc.seq;
}
