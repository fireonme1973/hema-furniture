// src/app/api/v1/admin/categories/route.ts — Hemaxxx12
// Admin CRUD for product categories.
// GET    — list all categories (paginated, latest first)
// POST   — create new category
// PATCH  — update category (id in body)
// DELETE — delete category (id in body)
//
// After any write the public /api/v1/categories cache is invalidated so the
// shop filter reflects the change within seconds (no 5-minute stale window).
//
// Hemaxxx12 FIX D-01 (HIGH): Corrected authorization permissions for all operations.
//   Previous (WRONG): All operations used 'read:coupon' / 'write:coupon'.
//   Root cause: copy-paste from coupons route without updating the permission strings.
//   Impact:
//     - Semantically incorrect — category management is product taxonomy, not coupon management.
//     - Support role has 'read:coupon' but NOT 'write:coupon'. Under the old code,
//       support could read categories (incidentally correct) and was correctly blocked
//       from mutations (also incidentally correct). However the intent was never expressed.
//     - If 'write:coupon' is ever restricted or 'write:product' is ever relaxed,
//       categories would break silently in unexpected ways.
//   Fixed:
//     - GET  → 'read:product'   (support + manager + admin can list categories)
//     - POST/PATCH/DELETE → 'write:product'  (manager + admin can modify categories)
//   This aligns with the semantic meaning: categories are product taxonomy.
import { NextRequest } from 'next/server';
import { z } from 'zod';
import { connectDB, Category } from '@/lib/mongodb';
import { ok, err, withErrorHandler, validateBody } from '@/lib/api';
import { requirePermission } from '@/lib/authz';
import { sanitize } from '@/lib/sanitize';
import { invalidateCategoriesCache } from '@/services/product.service';

const CategorySchema = z.object({
  slug:      z.string().min(2).max(60).transform(v => v.toLowerCase().trim().replace(/\s+/g, '-')),
  nameEn:    z.string().min(2).max(100).transform(v => sanitize(v)),
  nameAr:    z.string().min(2).max(100).transform(v => sanitize(v)),
  isActive:  z.boolean().default(true),
  sortOrder: z.number().int().min(0).default(0),
});

const UpdateSchema = CategorySchema.partial().extend({
  id: z.string().min(1),
});

const DeleteSchema = z.object({ id: z.string().min(1) });

// GET /api/v1/admin/categories
// Hemaxxx12 FIX D-01: 'read:product' — support, manager, admin can list categories.
export const GET = withErrorHandler(async (req: NextRequest) => {
  const auth = await requirePermission(req, 'read:product');
  if (!auth.ok) return auth.response;
  await connectDB();
  const categories = await Category.find()
    .sort({ sortOrder: 1, createdAt: 1 })
    .lean();
  return ok({ categories });
}, { rateMax: 30, rateWindow: 60 });

// POST /api/v1/admin/categories
// Hemaxxx12 FIX D-01: 'write:product' — only manager and admin can create categories.
export const POST = withErrorHandler(async (req: NextRequest) => {
  const auth = await requirePermission(req, 'write:product');
  if (!auth.ok) return auth.response;
  const v = await validateBody(req, CategorySchema);
  if ('error' in v) return v.error;
  await connectDB();
  const exists = await Category.findOne({ slug: v.data.slug });
  if (exists) return err('Category slug already exists', 409);
  const category = await Category.create(v.data);
  // Bust the public categories cache so shop filters update immediately
  await invalidateCategoriesCache();
  return ok(category, 201);
}, { rateMax: 20, rateWindow: 60 });

// PATCH /api/v1/admin/categories
// Hemaxxx12 FIX D-01: 'write:product' — only manager and admin can update categories.
export const PATCH = withErrorHandler(async (req: NextRequest) => {
  const auth = await requirePermission(req, 'write:product');
  if (!auth.ok) return auth.response;
  const v = await validateBody(req, UpdateSchema);
  if ('error' in v) return v.error;
  const { id, ...updates } = v.data;
  await connectDB();
  const category = await Category.findByIdAndUpdate(
    id, updates, { new: true, runValidators: true }
  );
  if (!category) return err('Category not found', 404);
  await invalidateCategoriesCache();
  return ok(category);
}, { rateMax: 20, rateWindow: 60 });

// DELETE /api/v1/admin/categories
// Hemaxxx12 FIX D-01: 'delete:product' — only manager and admin can delete categories.
export const DELETE = withErrorHandler(async (req: NextRequest) => {
  const auth = await requirePermission(req, 'delete:product');
  if (!auth.ok) return auth.response;
  const v = await validateBody(req, DeleteSchema);
  if ('error' in v) return v.error;
  await connectDB();
  const deleted = await Category.findByIdAndDelete(v.data.id);
  if (!deleted) return err('Category not found', 404);
  await invalidateCategoriesCache();
  return ok({ deleted: true });
}, { rateMax: 10, rateWindow: 60 });
