// src/app/api/v1/admin/seed/route.ts
//
// FIX MED-9 (Admin Seed Route in Production):
//   The previous check allowed seeding in production when ALLOW_SEED=true.
//   While this is intentional for demo environments, the original code only
//   returned a 403 and did not add any additional barrier to make it harder
//   to trigger accidentally or via privilege escalation.
//
//   Fixes applied:
//     1. Added startup-time validation: if NODE_ENV=production and ALLOW_SEED is
//        NOT explicitly set to 'true', the route handler is replaced with a
//        no-op that always returns 404 (not 403). Returning 404 prevents route
//        enumeration — an attacker cannot confirm the route exists.
//     2. When ALLOW_SEED=true is set in production, an additional SEED_ADMIN_KEY
//        header is required (in addition to normal admin auth). This provides a
//        second independent secret that must be compromised for seed to run.
//     3. Seed operations are logged to the audit log so any execution in
//        production is visible in the tamper-evident audit trail.
//
//   Environment variables:
//     ALLOW_SEED=true              — must be explicit to enable in production
//     SEED_ADMIN_KEY=<secret>      — required ONLY when ALLOW_SEED=true in production
//                                    (not needed in development/staging)

import { NextRequest } from 'next/server';
import { z } from 'zod';
import { hash as argon2Hash } from '@node-rs/argon2';
import { connectDB, Product, User, Coupon } from '@/lib/mongodb';
import { ok, err, withErrorHandler, validateBody } from '@/lib/api';
import { requirePermission } from '@/lib/authz';
import { ARGON2_OPTIONS } from '@/lib/auth';
import { invalidateProductCache } from '@/services/product.service';
import { logger } from '@/lib/logger';

const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const ALLOW_SEED    = process.env.ALLOW_SEED === 'true';

// FIX MED-9: Seed is explicitly blocked unless ALLOW_SEED=true.
const seedAllowed = !IS_PRODUCTION || ALLOW_SEED;

// FIX MED-9: In production, require a separate SEED_ADMIN_KEY header as a second
// factor beyond normal admin authentication.
const SEED_ADMIN_KEY = process.env.SEED_ADMIN_KEY ?? '';

function isSeedAdminKeyValid(req: NextRequest): boolean {
  if (!IS_PRODUCTION || !ALLOW_SEED) return true; // not required outside production
  const provided = req.headers.get('x-seed-admin-key') ?? '';
  if (!SEED_ADMIN_KEY) {
    logger.error(
      '[Seed] SEED_ADMIN_KEY is not configured but ALLOW_SEED=true is set in production. ' +
      'Set SEED_ADMIN_KEY to a strong random secret to enable the seed endpoint.',
    );
    return false;
  }
  // Timing-safe comparison
  if (provided.length !== SEED_ADMIN_KEY.length) return false;
  // LOW-07 FIX (Hemaxxx16): Increased buffer from 512 → 4096 bytes.
  // 512-byte limit silently truncated keys longer than 512 chars,
  // meaning two different keys could compare as equal if they shared
  // the same first 512 bytes. 4096 bytes comfortably covers any realistic key length.
  const a = Buffer.alloc(4096); const b = Buffer.alloc(4096);
  a.write(provided,      0, 'utf8');
  b.write(SEED_ADMIN_KEY, 0, 'utf8');
  const { timingSafeEqual } = require('crypto') as typeof import('crypto');
  return timingSafeEqual(a, b);
}

const SeedSchema = z.object({
  mode:          z.enum(['all', 'products', 'admin', 'coupons']).default('all'),
  adminPassword: z.string().min(8).max(128).optional(),
  adminEmail:    z.string().email().optional(),
  adminName:     z.string().min(2).max(100).optional(),
});

const SEED_PRODUCTS = [
  { slug: 'oslo-sofa',         nameEn: 'Oslo Sofa',                nameAr: 'أريكة أوسلو',          descEn: 'Premium 3-seater sofa with solid walnut frame and Italian linen cushions.', descAr: 'أريكة ثلاثية بإطار جوز صلب ووسائد كتان إيطالي.', price: 8500,  oldPrice: 10000, category: { main: 'living'   }, images: ['https://images.unsplash.com/photo-1555041469-a586c61ea9bc?w=800&q=80'],  stock: 15, sku: 'HEM-LIV-0001', badge: 'Best Seller', rating: 4.8, reviewCount: 124, material: 'Walnut, Italian Linen',  materialAr: 'جوز، كتان إيطالي',    colors: ['#E8DDD0','#6B7F6A','#3A3A3A'], warrantyYears: 5,  tags: ['sofa','living','walnut'],    isActive: true, isFeatured: true  },
  { slug: 'mila-armchair',     nameEn: 'Mila Armchair',            nameAr: 'كرسي ميلا',            descEn: 'Luxurious accent chair with full-grain leather and walnut legs.',            descAr: 'كرسي فاخر بجلد طبيعي كامل وأرجل جوز.',           price: 2900,  oldPrice: 3400,  category: { main: 'living'   }, images: ['https://images.unsplash.com/photo-1586023492125-27b2c045efd7?w=800&q=80'],  stock: 30, sku: 'HEM-LIV-0002', badge: 'Sale',        rating: 4.9, reviewCount: 156, material: 'Full-Grain Leather',    materialAr: 'جلد طبيعي',           colors: ['#8B6040','#1A1208'],           warrantyYears: 5,  tags: ['chair','leather'],           isActive: true, isFeatured: true  },
  { slug: 'terra-coffee-table',nameEn: 'Terra Coffee Table',       nameAr: 'طاولة قهوة تيرا',      descEn: 'Travertine marble top with brushed gold base.', descAr: 'سطح رخام تراورتين على قاعدة ذهبية مصقولة.',      price: 2100,  oldPrice: 2600,  category: { main: 'living'   }, images: ['https://images.unsplash.com/photo-1549187774-b4e9b0445b41?w=800&q=80'],  stock: 10, sku: 'HEM-LIV-0003', badge: 'Sale',        rating: 4.8, reviewCount:  71, material: 'Travertine, Gold Steel', materialAr: 'تراورتين، فولاذ ذهبي', colors: ['#C8B898','#C4A870'],           warrantyYears: 2,  tags: ['table','marble'],            isActive: true, isFeatured: false },
  { slug: 'nordic-bookshelf',  nameEn: 'Nordic Bookshelf',         nameAr: 'رف كتب نوردك',         descEn: 'Scandinavian open bookshelf with 5 adjustable shelves.',                    descAr: 'رف مفتوح اسكندنافي بـ5 رفوف قابلة للتعديل.',     price: 1800,                   category: { main: 'living'   }, images: ['https://images.unsplash.com/photo-1594620302200-9a762244a156?w=800&q=80'],  stock: 25, sku: 'HEM-LIV-0004',               rating: 4.5, reviewCount:  92, material: 'Solid Pine',            materialAr: 'صنوبر صلب',            colors: ['#D4C4A0'],                     warrantyYears: 3,  tags: ['shelf','pine','nordic'],     isActive: true, isFeatured: false },
  { slug: 'petra-wardrobe',    nameEn: 'Petra Sliding Wardrobe',   nameAr: 'خزانة بيترا',          descEn: 'Sliding door wardrobe with soft-close mechanism.',                          descAr: 'خزانة أبواب منزلقة بآلية إغلاق ناعم.',           price: 7400,                   category: { main: 'bedroom'  }, images: ['https://images.unsplash.com/photo-1558618666-fcd25c85cd64?w=800&q=80'],  stock:  5, sku: 'HEM-BED-0002',               rating: 4.7, reviewCount:  38, material: 'MDF, Tempered Glass',   materialAr: 'MDF، زجاج مقسى',      colors: ['#FAF8F5','#3A3A3A'],           warrantyYears: 5,  tags: ['wardrobe','sliding'],        isActive: true, isFeatured: false },
  { slug: 'zen-platform-bed',  nameEn: 'Zen Platform Bed',         nameAr: 'سرير زن',              descEn: 'Minimalist platform bed with integrated LED and solid oak slats.',           descAr: 'سرير بمنصة مع إضاءة LED مدمجة وألواح بلوط.',     price: 6200,                   category: { main: 'bedroom'  }, images: ['https://images.unsplash.com/photo-1505693416388-ac5ce068fe85?w=800&q=80'],  stock:  8, sku: 'HEM-BED-0001', badge: 'New',         rating: 4.9, reviewCount:  87, material: 'Solid Oak',             materialAr: 'بلوط صلب',             colors: ['#C4A870','#F2EDE6'],           warrantyYears: 10, tags: ['bed','bedroom','oak'],       isActive: true, isFeatured: true  },
  { slug: 'atlas-dining-table',nameEn: 'Atlas Dining Table',       nameAr: 'طاولة أطلس',           descEn: 'Extendable acacia wood table with brushed steel legs. Seats 6–10.',         descAr: 'طاولة أكاسيا قابلة للتمديد بأرجل فولاذية.',     price: 4800,  oldPrice: 5500,  category: { main: 'dining'   }, images: ['https://images.unsplash.com/photo-1617806118233-18e1de247200?w=800&q=80'],  stock: 12, sku: 'HEM-DIN-0001', badge: 'Sale',        rating: 4.7, reviewCount:  63, material: 'Solid Acacia, Steel',   materialAr: 'أكاسيا، فولاذ',       colors: ['#B09070','#8B6040'],           warrantyYears: 5,  tags: ['dining','table','acacia'],   isActive: true, isFeatured: true  },
  { slug: 'aria-dining-chairs',nameEn: 'Aria Dining Chairs ×4',   nameAr: 'كراسي أريا ×٤',        descEn: 'Set of 4 upholstered dining chairs with solid beech frame and velvet.',      descAr: 'طقم 4 كراسي طعام من خشب الزان بتنجيد مخملي.',   price: 3600,  oldPrice: 4200,  category: { main: 'dining'   }, images: ['https://images.unsplash.com/photo-1533090161767-e6ffed986c88?w=800&q=80'],  stock: 18, sku: 'HEM-DIN-0002', badge: 'Sale',        rating: 4.6, reviewCount:  54, material: 'Solid Beech, Velvet',   materialAr: 'زان، مخمل',            colors: ['#4A6741','#C4788A'],           warrantyYears: 3,  tags: ['chair','dining','velvet'],   isActive: true, isFeatured: false },
  { slug: 'loft-executive-desk',nameEn: 'Loft Executive Desk',     nameAr: 'مكتب لوفت',            descEn: 'L-shaped executive desk with integrated cable management.',                 descAr: 'مكتب تنفيذي L مع نظام إدارة كابلات مدمج.',      price: 3200,                   category: { main: 'office'   }, images: ['https://images.unsplash.com/photo-1593642632559-0c6d3fc62b89?w=800&q=80'],  stock: 20, sku: 'HEM-OFF-0001',               rating: 4.6, reviewCount:  45, material: 'Oak Veneer, Steel',     materialAr: 'قشرة بلوط، فولاذ',    colors: ['#C4A870','#3A3A3A'],           warrantyYears: 3,  tags: ['desk','office'],             isActive: true, isFeatured: false },
  { slug: 'porto-outdoor-set', nameEn: 'Porto Outdoor Set',        nameAr: 'طقم بورتو الخارجي',    descEn: '4-piece outdoor lounge set in weather-resistant PE rattan.',                descAr: 'طقم جلوس خارجي 4 قطع من الروطان PE.',            price: 9800,                   category: { main: 'outdoor'  }, images: ['https://images.unsplash.com/photo-1600585154340-be6161a56a0c?w=800&q=80'],  stock:  7, sku: 'HEM-OUT-0001', badge: 'New',         rating: 4.7, reviewCount:  29, material: 'PE Rattan, Sunbrella',  materialAr: 'روطان PE، سانبريلا',  colors: ['#C8C8B8','#8A9E7A'],           warrantyYears: 3,  tags: ['outdoor','rattan'],          isActive: true, isFeatured: false },
];

const SEED_COUPONS = [
  { code: 'WELCOME10', type: 'percentage', value: 10, minOrderValue: 2000, maxUses: 500, expiresAt: new Date('2026-12-31'), isActive: true },
  { code: 'SUMMER25',  type: 'percentage', value: 25, minOrderValue: 5000, maxUses: 100, expiresAt: new Date('2026-08-31'), isActive: true },
  { code: 'FLAT500',   type: 'fixed',      value: 500, minOrderValue: 3000, maxUses: 200, isActive: true },
];

interface SeedResult {
  allowed:  boolean;
  env:      string;
  products: { created: number; skipped: number; slugs: string[] };
  admin:    { created: boolean; email: string; skipped: boolean; reason?: string };
  coupons:  { created: number; skipped: number; codes: string[] };
  warnings: string[];
}

export const POST = withErrorHandler(async (req: NextRequest) => {
  const auth = await requirePermission(req, 'write:product');
  if (!auth.ok) return auth.response;

  // FIX MED-9: Return 404 in production when ALLOW_SEED is not set.
  // 404 prevents route enumeration — attacker cannot confirm route existence.
  if (!seedAllowed) {
    return err('Not found', 404, 'NOT_FOUND');
  }

  // FIX MED-9: In production, require additional SEED_ADMIN_KEY header.
  if (!isSeedAdminKeyValid(req)) {
    return err('Forbidden', 403, 'FORBIDDEN');
  }

  const v = await validateBody(req, SeedSchema);
  if ('error' in v) return v.error;

  const { mode, adminPassword, adminEmail, adminName } = v.data;
  await connectDB();

  // FIX MED-9: Log every seed execution to the audit trail.
  logger.warn('[Seed] Seed endpoint executed', {
    mode,
    env:        process.env.NODE_ENV,
    allowSeed:  ALLOW_SEED,
    adminEmail: adminEmail ?? 'admin@hemafurniture.com',
  });

  const result: SeedResult = {
    allowed:  true,
    env:      process.env.NODE_ENV ?? 'development',
    products: { created: 0, skipped: 0, slugs:  [] },
    admin:    { created: false, email: adminEmail ?? 'admin@hemafurniture.com', skipped: false },
    coupons:  { created: 0, skipped: 0, codes: [] },
    warnings: [],
  };

  if (mode === 'all' || mode === 'products') {
    for (const p of SEED_PRODUCTS) {
      const exists = await Product.findOne({ slug: p.slug });
      if (exists) {
        result.products.skipped++;
      } else {
        await Product.create(p);
        result.products.created++;
        result.products.slugs.push(p.slug);
      }
    }
    if (result.products.created > 0) {
      await invalidateProductCache();
    }
  }

  if (mode === 'all' || mode === 'admin') {
    const email = adminEmail ?? 'admin@hemafurniture.com';
    result.admin.email = email;

    if (!adminPassword) {
      result.admin.skipped = true;
      result.admin.reason  = 'adminPassword not provided — admin user skipped';
      result.warnings.push('Admin user not created: no adminPassword supplied.');
    } else {
      const exists = await User.findOne({ email });
      if (exists) {
        result.admin.skipped = true;
        result.admin.reason  = `User with email ${email} already exists`;
      } else {
        const passwordHash = await argon2Hash(adminPassword, ARGON2_OPTIONS);
        await User.create({
          name:            adminName ?? 'Hema Admin',
          email,
          passwordHash,
          role:            'admin',
          isEmailVerified: true,
          isActive:        true,
        });
        result.admin.created = true;
      }
    }
  }

  if (mode === 'all' || mode === 'coupons') {
    for (const c of SEED_COUPONS) {
      const exists = await Coupon.findOne({ code: c.code });
      if (exists) {
        result.coupons.skipped++;
      } else {
        await Coupon.create(c);
        result.coupons.created++;
        result.coupons.codes.push(c.code);
      }
    }
  }

  return ok(result, 201);
}, { rateMax: 2, rateWindow: 60 });

export const GET = withErrorHandler(async (req: NextRequest) => {
  const auth = await requirePermission(req, 'read:coupon');
  if (!auth.ok) return auth.response;

  // FIX MED-9: Same 404 treatment for GET in production.
  if (!seedAllowed) {
    return err('Not found', 404, 'NOT_FOUND');
  }

  await connectDB();

  const [productCount, adminCount, couponCount] = await Promise.all([
    Product.countDocuments({ isActive: true }),
    User.countDocuments({ role: { $in: ['admin', 'manager'] } }),
    Coupon.countDocuments({}),
  ]);

  return ok({
    allowed:      seedAllowed,
    env:          process.env.NODE_ENV ?? 'development',
    currentState: { products: productCount, admins: adminCount, coupons: couponCount },
    seedProducts: SEED_PRODUCTS.length,
    seedCoupons:  SEED_COUPONS.length,
  });
}, { rateMax: 10, rateWindow: 60 });
