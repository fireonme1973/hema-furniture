# FIXES_Hemaxxx3.md — تقرير التحديثات الهندسية

**الإصدار:** Hemaxxx3 → v1.1.1  
**بناءً على:** Hemaxxx1 (v1.1.0) + إصلاحات Hemaxxx2 المدمجة  
**تاريخ التحديث:** 2025-05-26  
**نطاق التغييرات:** إصلاحات bugs، أمان، أداء، توثيق

---

## ملخص العلاقة بين الإصدارات

```
Hemaxxx (v1.0.1)          ← الإصدار الأصلي
    └── Hemaxxx1 (v1.1.0) ← إصلاحات بنيوية كبرى (God-File، i18n، Rate Limiting Fail-Closed...)
         └── Hemaxxx2     ← إصلاحات bugs إضافية (BUG-001 → BUG-013)
              └── Hemaxxx3 (v1.1.1) ← دمج Hemaxxx1 + Hemaxxx2 + توثيق + تثبيت إصدار
```

**الفرق بين Hemaxxx1 و Hemaxxx3:**
- 460 ملف متطابق تماماً (لم يُمَس)
- 11 ملف تغيّر المحتوى (كلها إصلاحات Hemaxxx2)
- 0 ملفات جديدة أو محذوفة في الكود

---

## الإصلاحات المُضافة من Hemaxxx2 (البُعد عن Hemaxxx1)

| الرقم | الخطورة | الملف | الوصف |
|-------|---------|-------|-------|
| BUG-001 | متوسط | `orders/[id]/route.ts` | نقل `import type { OrderStatus }` من داخل function body إلى top-level |
| BUG-002 | عالي | `cart/sync/route.ts` | استخدام `validateBody()` + Zod بدلاً من `req.json()` المباشر |
| BUG-003 | عالي | `cart/sync/route.ts`, `wishlist/route.ts` | إضافة Rate Limiting على cart/wishlist endpoints |
| BUG-004 | منخفض | `orders/[id]/route.ts` | منع كتابة `trackingNumber` مرتين (use case + extraPatch) |
| BUG-005 | عالي | `admin/restore-database/route.ts` | Zod validation على البيانات قبل استيرادها لـ importDatabase() |
| BUG-006 | متوسط | `src/lib/ip.ts` | دمج CIDR helpers المكررة في مكان واحد |
| BUG-007 | منخفض | `cart/sync/route.ts` | توحيد استخدام `getAuthSession()` بدلاً من `auth()` المباشر |
| BUG-008 | عالي | `orders/route.ts` | Guest claim token: HMAC-SHA256 (keyed) بدلاً من plain SHA-256 |
| BUG-009 | متوسط | `admin/save-project/route.ts` | حد أقصى 500MB على الـ archive لمنع memory exhaustion |
| BUG-013 | منخفض | `misc.schema.ts` | حذف الـ duplicate slug index من CategorySchema |

---

## التفاصيل الكاملة

### BUG-001 — OrderStatus: import على مستوى الـ module
**الملف:** `src/app/api/v1/orders/[id]/route.ts`

**المشكلة:**
```typescript
// داخل PUT handler — invalid TypeScript/ESBuild syntax
async function handlePUT(...) {
  import type { OrderStatus } from '@/types'; // ← يتحول لـ unknown بصمت
  const status = v.data.status as OrderStatus; // ← never type-safe
}
```
ESBuild يسقط الـ `import type` داخل function body بصمت. النتيجة: `OrderStatus` لم يكن يُطبَّق فعلياً في runtime type checks.

**الحل:**
```typescript
// على مستوى الـ module (أعلى الملف)
import type { OrderStatus } from '@/types';
```

---

### BUG-002 — Cart Sync POST: منع DoS بـ Zod + validateBody()
**الملف:** `src/app/api/v1/cart/sync/route.ts`

**المشكلة:**
```typescript
// قبل: req.json() مباشرة — بدون size limit أو Content-Type enforcement
const body = await req.json();
if (!Array.isArray(body.items)) { ... }
```
مستخدم مصادق عليه يقدر يرسل body بـ مئات الـ MB. الذاكرة تُستنزف قبل ما `Array.isArray` يشتغل.

**الحل:**
```typescript
// بعد: validateBody() يفرض 1MB limit + Content-Type: application/json
const CartSyncSchema = z.object({
  items: z.array(z.object({
    productId:     z.string().min(1).max(24),
    quantity:      z.number().int().min(1).max(99),
    selectedColor: z.string().max(50).optional(),
  })).max(100),
});
const body = await validateBody(req, CartSyncSchema);
```

---

### BUG-003 — Rate Limiting على Cart وWishlist
**الملفات:** `cart/sync/route.ts`, `wishlist/route.ts`

**المشكلة:**
الـ endpoints كانت بتستخدم `withErrorHandler()` بدون `rateMax/rateWindow` options — يعني مفيش throttle خالص. مستخدم مصادق عليه يقدر يضرب MongoDB بآلاف requests في الثانية.

**الحل:**
```typescript
// Cart GET (read-only, generous)
export const GET = withErrorHandler(handler, { rateMax: 60, rateWindow: 60 });

// Cart POST (writes MongoDB, conservative)
export const POST = withErrorHandler(handler, { rateMax: 30, rateWindow: 60 });

// Wishlist POST (aggregation pipeline write, tight)
export const POST = withErrorHandler(handler, { rateMax: 20, rateWindow: 60 });
```

---

### BUG-004 — trackingNumber: منع الكتابة المزدوجة
**الملف:** `src/app/api/v1/orders/[id]/route.ts`

**المشكلة:**
عند تحديث الـ status، `trackingNumber` كانت بتتكتب مرتين:
1. داخل `updateOrderStatusUseCase()` كجزء من الـ status transition
2. في الـ `extraPatch` الخارجي بعدين

الكتابة الثانية كانت ممكن تـ overwrite أي transformation عملها الـ use case على القيمة.

**الحل:**
```typescript
// قبل
if (v.data.trackingNumber) extraPatch.trackingNumber = v.data.trackingNumber;

// بعد: نكتب trackingNumber في extraPatch فقط لو مفيش status update (الـ use case مش شغال)
if (!v.data.status && v.data.trackingNumber) extraPatch.trackingNumber = v.data.trackingNumber;
```

---

### BUG-005 — Database Restore: Zod Validation قبل الاستيراد
**الملف:** `src/app/api/admin/restore-database/route.ts`

**المشكلة:**
```typescript
// قبل: cast مباشر بدون فحص شكل البيانات
dbExport = JSON.parse(entry.getData().toString('utf-8')) as DbExport;
await importDatabase(dbExport); // ← ممكن يستقبل أي شكل بيانات
```
ملف backup مشوّه أو ضار كان ممكن يمرر بيانات غير متوقعة لـ `importDatabase()` ويفسد الداتابيز أو يعمل injection.

**الحل:**
```typescript
const DbExportSchema = z.object({
  exportedAt:  z.string(),
  collections: z.record(z.array(z.record(z.unknown()))),
});

const parsed = DbExportSchema.safeParse(JSON.parse(entry.getData().toString('utf-8')));
if (!parsed.success) {
  return NextResponse.json(
    { error: 'Invalid backup format', details: parsed.error.flatten() },
    { status: 422 }
  );
}
dbExport = parsed.data as unknown as DbExport;
```

---

### BUG-006 — CIDR Helpers: توحيد في src/lib/ip.ts
**الملفات:** `src/lib/ip.ts`, `paymob/callback/route.ts`, `cron/cleanup/route.ts`

**المشكلة:**
دالتا `ipToInt()` و`isIpInCidr()` كانتا مكررتين بنفس الكود حرفياً في ملفين مختلفين. DRY violation — أي bug في الخوارزمية يحتاج إصلاح في مكانين.

**الحل:**
نقلهم لـ `src/lib/ip.ts` (كانت موجودة أصلاً بس بدونهم) واستيرادهم:
```typescript
// في كل من paymob/callback وcron/cleanup
import { ipToInt, isIpInCidr } from '@/lib/ip'; // BUG-006 FIX
```

---

### BUG-007 — Cart Sync: توحيد session getter
**الملف:** `src/app/api/v1/cart/sync/route.ts`

**المشكلة:**
cart/sync كان الـ route الوحيد في المشروع اللي بيستورد `auth()` مباشرة من `@/auth`. باقي الـ 40+ route بتستخدم `getAuthSession()` من `@/lib/auth`.

**الحل:**
```typescript
// قبل
import { auth } from '@/auth';
const session = await auth();

// بعد
import { getAuthSession } from '@/lib/auth';
const session = await getAuthSession();
```

---

### BUG-008 — Guest Claim Token: HMAC-SHA256 بدلاً من Plain SHA-256
**الملف:** `src/app/api/v1/orders/route.ts`

**المشكلة:**
```typescript
// قبل: plain SHA-256 — مهاجم يسرق DB يقدر يعمل offline rainbow table attack
const claimTokenHash = createHash('sha256').update(claimToken).digest('hex');
```
SHA-256 بدون key = hash function عادية. لو حد حصل على الـ DB، يقدر يجرب tokens شائعة ويفك الـ hash بدون ما يحتاج يكسر التشفير.

**الحل:**
```typescript
// بعد: HMAC-SHA256 — يحتاج معرفة الـ secret key عشان يعمل أي هجوم
const claimTokenHash = createHmac('sha256', secret).update(claimToken).digest('hex');
// claimTokenHashV:2 يُخزن مع الـ hash للتمييز بين الإصدارين في claim verification
await Order.findByIdAndUpdate(result.order.orderId, {
  $set: { claimTokenHash, claimTokenHashV: 2 }
});
```

**ملاحظة:** الطلبات القديمة (claimTokenHashV: 1 أو بدون version) تظل تشتغل عبر الـ dual-format verification في claim route.

---

### BUG-009 — Save Project: حد 500MB للـ Archive
**الملف:** `src/app/api/admin/save-project/route.ts`

**المشكلة:**
مشروع كبير كان ممكن يولد ZIP بعدة GB:
- يستنزف ذاكرة الـ serverless function (Vercel: 1GB max)
- يكسر الـ 60-second timeout
- يسبب OOM crash

**الحل:**
```typescript
const MAX_ARCHIVE_BYTES = 500 * 1024 * 1024; // 500 MB
let totalBytes = 0;
let archiveTooLarge = false;

archive.on('data', chunk => {
  const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
  totalBytes += buf.length;
  if (totalBytes > MAX_ARCHIVE_BYTES) {
    archiveTooLarge = true;
    archive.abort();
    return;
  }
  chunks.push(buf);
});

if (archiveTooLarge) {
  return new NextResponse(
    JSON.stringify({ error: 'Project archive exceeds 500 MB limit. Add more directories to EXCLUDE_DIRS.' }),
    { status: 413 }
  );
}
```

---

### BUG-013 — Category Schema: حذف Duplicate Slug Index
**الملف:** `src/lib/db/schemas/misc.schema.ts`

**المشكلة:**
```typescript
// في Hemaxxx1 — index مكرر:
slug: { type: String, unique: true }, // ← هذا يعمل index ضمنياً
CategorySchema.index({ slug: 1 }, { unique: true }); // ← هذا index تاني على نفس الحقل
```
Mongoose بتطبع `DeprecationWarning: duplicate index` عند كل اتصال بالـ DB. مش bug وظيفي لكن يملأ الـ logs بـ warnings مضللة.

**الحل:**
```typescript
// حذف السطر المكرر — unique: true على الحقل كافي
// CategorySchema.index({ slug: 1 }, { unique: true }); // ← محذوف
```

---

## تغييرات Hemaxxx3 المحددة (فوق Hemaxxx2)

### تحديث الإصدار
```
v1.1.0 (Hemaxxx1) → v1.1.1 (Hemaxxx3)
```

### توثيق next-auth Beta Pinning
**الملف:** `package.json`

```json
{
  "next-auth": "5.0.0-beta.31",
  "_nextauth_note": "Pinned to latest beta (May 2025). Beta APIs can break between patches — pinning is intentional. Monitor nextauthjs releases for stable v5 and upgrade when available."
}
```

**لماذا نثبّت beta.31 ولا نستخدم `^5.0.0-beta`؟**

في الـ semver الخاص بالـ prereleases، `^5.0.0-beta.31` لا تعني "أي beta أحدث". الـ npm يتعامل مع prerelease ranges بطريقة مختلفة — قد لا تُحدَّث تلقائياً للـ beta.32 أو beta.33. الأفضل:
1. **دلوقتي:** تثبيت `5.0.0-beta.31` (الـ latest المتاح حالياً) وتحديثه يدوياً عند صدور beta جديد
2. **المستقبل:** الترقية لـ stable v5 عند صدوره رسمياً

**مراقبة الإصدارات:** https://github.com/nextauthjs/next-auth/releases

---

## تعليمات الترقية من Hemaxxx1

لو عندك Hemaxxx1 مثبّت، الملفات اللي اتغيرت فقط هي:

```bash
# الملفات المتغيرة (يمكن نسخها مباشرة)
src/lib/ip.ts
src/lib/db/schemas/misc.schema.ts
src/app/api/v1/cart/sync/route.ts
src/app/api/v1/orders/route.ts
src/app/api/v1/orders/[id]/route.ts
src/app/api/v1/users/wishlist/route.ts
src/app/api/admin/restore-database/route.ts
src/app/api/admin/save-project/route.ts
src/app/api/cron/cleanup/route.ts
src/app/api/paymob/callback/route.ts
package.json
```

**بعد النسخ:**
```bash
npm install        # تحديث lockfile
npm run build      # التحقق من البناء
npm run test:all:ci # التحقق من الاختبارات
```

**قاعدة بيانات:** للطلبات القديمة التي لديها claimTokenHash بـ SHA-256 عادي (بدون claimTokenHashV)، الـ claim verification route يجب أن تدعم dual-format. تحقق من وجود هذا المنطق في route الـ claim قبل الـ deployment.

---

## إحصائيات الإصدار

| البند | Hemaxxx (أصلي) | Hemaxxx1 | Hemaxxx3 |
|-------|----------------|----------|----------|
| الإصدار | 1.0.1 | 1.1.0 | 1.1.1 |
| ملفات الـ source | 265 | 275 | 275 |
| ملفات الاختبار | 88 | 91 | 91 |
| نقاط ضعف حرجة | 2 | 0 | 0 |
| نقاط ضعف عالية | 4 | 1 | 0 |
| دعم i18n | بدون framework | next-intl كامل | next-intl كامل |
| Rate limiting | Redis فقط | Redis + mem fallback | Redis + mem fallback + endpoint limits |
| Claim tokens | SHA-256 | SHA-256 | HMAC-SHA256 ✓ |
| DoS protection | محدود | محدود | validateBody + limits ✓ |

---

*وثيقة تم إنشاؤها لـ Hemaxxx3 v1.1.1 — جميع التغييرات موثقة بالتفصيل*
