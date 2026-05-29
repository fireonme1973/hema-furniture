// src/app/api/v1/admin/status/route.ts — Hemaxxx16
// CRIT-01 FIX: Changed requirePermission from 'read:coupon' → 'read:admin'.
//   'read:coupon' is granted to lower-privilege roles (e.g. support) and should
//   never be used to guard internal DB statistics.
// HIGH-05 FIX: Removed dbName and dbHost from the API response.
//   These fields helped attackers estimate target size and plan attacks.
//   Admins who need DB info should check infra dashboards directly.
// GET /api/v1/admin/status
// Returns MongoDB connection health + per-collection document counts.
// Requires admin auth. Rate-limited to 10/60s.
import { NextRequest } from 'next/server';
import mongoose from 'mongoose';
import {
  connectDB,
  Product, Order, User, Review, Coupon, AuditLog, Category,
} from '@/lib/mongodb';
import { ok, withErrorHandler } from '@/lib/api';
import { requirePermission } from '@/lib/authz';

const STATE_LABEL: Record<number, string> = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
  99: 'uninitialized',
};

const STATE_COLOR: Record<number, 'green' | 'yellow' | 'red'> = {
  0: 'red',
  1: 'green',
  2: 'yellow',
  3: 'yellow',
  99: 'red',
};

export const GET = withErrorHandler(async (req: NextRequest) => {
  // CRIT-01 FIX: use 'read:admin' — only admin role has this permission.
  // Previous code used 'read:coupon' which is granted to support/staff roles.
  const auth = await requirePermission(req, 'read:admin');
  if (!auth.ok) return auth.response;

  const before = Date.now();
  let pingMs: number | null = null;
  let collections: Record<string, number> = {};

  try {
    await connectDB();

    // Ping to measure latency
    const pingStart = Date.now();
    await mongoose.connection.db?.admin().ping();
    pingMs = Date.now() - pingStart;

    // HIGH-05 FIX: dbName and dbHost removed — they expose infrastructure details
    // that aid attackers in scoping their attack surface. Use infra dashboards instead.

    // Count documents in each collection in parallel
    const [products, orders, users, reviews, coupons, auditLogs, categories] =
      await Promise.all([
        Product.countDocuments({}),
        Order.countDocuments({}),
        User.countDocuments({}),
        Review.countDocuments({}),
        Coupon.countDocuments({}),
        AuditLog.countDocuments({}),
        Category.countDocuments({}),
      ]);

    collections = { products, orders, users, reviews, coupons, auditLogs, categories };
  } catch {
    // Connection failed — return disconnected state without throwing
  }

  const state   = mongoose.connection.readyState ?? 99;
  const totalMs = Date.now() - before;

  return ok({
    connection: {
      state,
      label:  STATE_LABEL[state] ?? 'unknown',
      color:  STATE_COLOR[state] ?? 'red',
      // HIGH-05 FIX: dbName and dbHost intentionally omitted
      pingMs,
    },
    collections,
    checkedAt: new Date().toISOString(),
    totalMs,
  });
}, { rateMax: 10, rateWindow: 60 });
