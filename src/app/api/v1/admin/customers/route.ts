// src/app/api/v1/admin/customers/route.ts
// Aggregates customer data from the orders collection
// Fix #1/#6: Added decryptAggregatedCustomer() after aggregation — aggregation pipelines
// bypass Mongoose post-find hooks, so encrypted PII (phone, city, governorate,
// firstName, lastName, email) must be decrypted explicitly.
// Fix #6: Group by customer.emailHash (HMAC pseudonym) instead of customer.email
// because AES-GCM encrypted emails are non-comparable — same email produces different
// ciphertext each time, breaking $group deduplication.
import { NextRequest } from 'next/server';
import { ok, err, withErrorHandler } from '@/lib/api';
import { requireAnyPermission } from '@/lib/authz';
import { connectDB, Order } from '@/lib/mongodb';
import { decryptAggregatedCustomer } from '@/lib/field-encryption';

export const GET = withErrorHandler(async (req: NextRequest) => {
  const authErr = await requireAnyPermission(['admin', 'superadmin', 'manager'])(req);
  if (authErr) return authErr;

  await connectDB();

  const { searchParams } = new URL(req.url);
  const page    = Math.max(1, parseInt(searchParams.get('page')  ?? '1'));
  const limit   = Math.min(100, Math.max(1, parseInt(searchParams.get('limit') ?? '30')));
  const q       = searchParams.get('q')?.trim() ?? '';
  const sortBy  = searchParams.get('sortBy') ?? 'lastOrderDate';   // lastOrderDate | totalSpend | orderCount
  const sortDir = searchParams.get('sortDir') === 'asc' ? 1 : -1;
  const skip    = (page - 1) * limit;

  // Build pipeline
  const pipeline: object[] = [
    // ── Stage 1: Group by emailHash (HMAC pseudonym) — stable across encryptions ──
    // Fix #6: customer.email is now AES-GCM encrypted with a random IV, so the same
    // email produces different ciphertext on every write. Using it as a $group key
    // would treat one customer as many different customers.
    // customer.emailHash is HMAC-SHA256(key, email) — deterministic and collision-resistant.
    {
      $group: {
        _id:           '$customer.emailHash',
        email:         { $first: '$customer.email' },
        firstName:     { $last:  '$customer.firstName' },
        lastName:      { $last:  '$customer.lastName' },
        phone:         { $last:  '$customer.phone' },
        orderCount:    { $sum: 1 },
        totalSpend:    {
          $sum: {
            $cond: [
              { $in: ['$status', ['cancelled', 'refunded']] },
              0,
              '$total',
            ],
          },
        },
        lastOrderDate: { $max: '$createdAt' },
        lastStatus:    { $last: '$status' },
        governorate:   { $last: '$shippingAddress.governorate' },
        city:          { $last: '$shippingAddress.city' },
      },
    },
    // ── Stage 2: Compute derived fields ──────────────────────────────────────
    {
      $addFields: {
        avgOrderValue: {
          $cond: [{ $gt: ['$orderCount', 0] }, { $divide: ['$totalSpend', '$orderCount'] }, 0],
        },
        fullName: { $concat: ['$firstName', ' ', '$lastName'] },
      },
    },
  ];

  // ── Search filter ─────────────────────────────────────────────────────────
  // Note: search by email/fullName/phone works on encrypted values only if the
  // frontend sends pre-hashed values, or the search is done post-decryption.
  // For now, regex search is applied after decryption (via JS filter below).
  // For large datasets, consider a dedicated search index or plaintext search field.
  let searchQuery = '';
  if (q) {
    searchQuery = q;
  }

  // ── Count total (before paging) ───────────────────────────────────────────
  const countPipeline = [...pipeline, { $count: 'total' }];

  // ── Sort + paginate ───────────────────────────────────────────────────────
  const SORT_FIELDS: Record<string, string> = {
    lastOrderDate: 'lastOrderDate',
    totalSpend:    'totalSpend',
    orderCount:    'orderCount',
    avgOrderValue: 'avgOrderValue',
  };
  const sortField = SORT_FIELDS[sortBy] ?? 'lastOrderDate';
  pipeline.push({ $sort: { [sortField]: sortDir } });
  pipeline.push({ $skip: skip });
  pipeline.push({ $limit: limit });

  const [customers, countResult] = await Promise.all([
    Order.aggregate(pipeline as Parameters<typeof Order.aggregate>[0]),
    Order.aggregate(countPipeline as Parameters<typeof Order.aggregate>[0]),
  ]);

  // Fix #1/#6: Decrypt PII fields — aggregation bypasses Mongoose post-find hooks.
  // phone, city, governorate, firstName, lastName, email are all AES-GCM encrypted.
  for (const customer of customers) {
    decryptAggregatedCustomer(customer as Record<string, unknown>);
  }

  // Apply search filter post-decryption (works on plaintext values)
  let filteredCustomers = customers;
  let total = (countResult[0]?.total as number) ?? 0;
  if (searchQuery) {
    const escaped = searchQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rx = new RegExp(escaped, 'i');
    filteredCustomers = customers.filter(c => {
      const rec = c as Record<string, unknown>;
      return rx.test(String(rec.email ?? ''))
          || rx.test(String(rec.fullName ?? ''))
          || rx.test(String(rec.phone ?? ''));
    });
    total = filteredCustomers.length;
  }

  return ok({
    data: filteredCustomers,
    pagination: {
      page,
      limit,
      total,
      pages: Math.ceil(total / limit),
    },
  });
});
