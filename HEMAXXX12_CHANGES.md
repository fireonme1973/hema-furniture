# Hemaxxx12 — تقرير التغييرات

> **الإصدار:** 1.6.0 (Hemaxxx12)
> **تاريخ الإصدار:** 2026-05-27
> **المرجع:** Hemaxxx11 (1.5.0)
> **الثغرات المُصلَحة:** D-01 · D-02 · D-03 · D-04 · D-05

---

## ملخص الدراسة العملية لجاهزية النشر

أُجريت مراجعة شاملة للمشروع تمهيداً لنشره على الإنتاج، شملت:
- فحص جميع مسارات API (100+ ملف)
- مراجعة نظام الصلاحيات (authz.ts)
- فحص إعدادات البنية التحتية (Dockerfile, docker-compose, vercel.json)
- التحقق من اتساق الإعدادات عبر الملفات
- فحص متغيرات البيئة ووجود توثيق النشر

---

## الثغرات والإصلاحات

| # | الثغرة | الملف المتأثر | الخطورة | الحالة |
|---|--------|--------------|---------|--------|
| D-01 | صلاحيات خاطئة في مسار تصنيفات المنتجات | `api/v1/admin/categories/route.ts` | 🔴 عالية | ✅ مُصلَح |
| D-02 | غياب ملف `.env.example` — عائق نشر | `.env.example` (جديد) | 🟠 متوسطة | ✅ مُصلَح |
| D-03 | عدم اتساق اسم الإصدار عبر الملفات | `package.json`, `VERSION`, `vercel.json`, `Dockerfile` | 🟡 منخفضة | ✅ مُصلَح |
| D-04 | تعارض URL الموقع في sitemap.ts | `src/app/sitemap.ts` | 🟡 منخفضة | ✅ مُصلَح |
| D-05 | URL مستودع Git وهمي في Dockerfile | `Dockerfile` | 🟡 منخفضة | ✅ مُصلَح |

---

## تفاصيل الإصلاحات

### D-01 — صلاحيات خاطئة في API التصنيفات (عالية) 🔴

**الملف:** `src/app/api/v1/admin/categories/route.ts`

**المشكلة:**
جميع عمليات CRUD في مسار التصنيفات كانت تستخدم صلاحيات الكوبونات بدلاً من صلاحيات المنتجات — نسخ-لصق خاطئ من مسار الكوبونات:

```typescript
// قديم (خاطئ):
GET    → requirePermission(req, 'read:coupon')   // ❌ لا علاقة للكوبونات بالتصنيفات
POST   → requirePermission(req, 'write:coupon')  // ❌
PATCH  → requirePermission(req, 'write:coupon')  // ❌
DELETE → requirePermission(req, 'write:coupon')  // ❌
```

**التأثير الوظيفي:**
- وظيفياً كان يعمل بالصدفة: المدراء لديهم `read:coupon` و`write:coupon` أيضاً
- لكن الدور `support` لديه `read:coupon` فقط ← يستطيع قراءة التصنيفات (صدفة صحيحة)
- لو تغيرت صلاحيات `write:coupon` مستقبلاً ← كسر صامت لإدارة التصنيفات

**تأثير أمني محتمل:**
- لو مُنح دور لا ينبغي له رؤية التصنيفات صلاحية `read:coupon` لأي سبب آخر → وصول غير مقصود
- عكس الإشكالية: دور `write:product` فقط لم يكن يستطيع إنشاء تصنيفات (لأنه يحتاج `write:coupon`)

**الإصلاح:**
```typescript
// جديد (صحيح دلالياً):
GET    → requirePermission(req, 'read:product')    // ✅ التصنيفات = taxonomy المنتجات
POST   → requirePermission(req, 'write:product')   // ✅
PATCH  → requirePermission(req, 'write:product')   // ✅
DELETE → requirePermission(req, 'delete:product')  // ✅ صلاحية حذف مستقلة
```

**الأدوار المؤثرة بعد الإصلاح:**

| الدور | GET (قراءة) | POST/PATCH (تعديل) | DELETE (حذف) |
|-------|------------|-------------------|-------------|
| admin | ✅ | ✅ | ✅ |
| manager/staff | ✅ | ✅ | ✅ |
| support | ✅ | ❌ 403 | ❌ 403 |
| customer | ❌ 401 | ❌ 401 | ❌ 401 |

---

### D-02 — غياب ملف `.env.example` (متوسطة) 🟠

**المشكلة:**
لم يكن للمشروع ملف `.env.example` رغم وجود 30+ متغير بيئة، بعضها حرج للإنتاج (مفاتيح التشفير، أسرار المصادقة). هذا يعني:
- أي مطور جديد أو عملية نشر لا تعرف ما المتغيرات المطلوبة
- خطر نسيان متغيرات حرجة كـ `MFA_ENCRYPTION_KEY` أو `ORDER_ENCRYPTION_KEY`
- لا يوجد مرجع لأوامر توليد الأسرار

**الإصلاح:**
إنشاء `.env.example` شامل (156 سطر) يتضمن:
- جميع المتغيرات المعرَّفة في `src/lib/env/index.ts`
- تعليقات توضيحية لكل مجموعة
- أوامر توليد الأسرار
- تمييز المتطلبات (ضروري للإنتاج vs اختياري)
- أمثلة لـ Upstash Redis، QStash، Cloudinary، Paymob

---

### D-03 — عدم اتساق الإصدار عبر الملفات (منخفضة) 🟡

**المشكلة:**

| الملف | القيمة القديمة | المتوقع |
|-------|--------------|---------|
| `package.json` `version` | `1.5.0` | `1.6.0` |
| `package.json` `name` | `hemaxxx11` | `hemaxxx12` |
| `VERSION` | `1.5.0` | `1.6.0` |
| `vercel.json` `name` | `7hema` | `hema-modern-furniture` |
| `Dockerfile` comment | `v0.99.1` | `v1.6.0` |

**الإصلاح:** تحديث جميع الملفات لتعكس الإصدار الجديد `1.6.0` واسم المشروع `hemaxxx12`.

> ملاحظة: `vercel.json` `name` لا يظهر للمستخدمين لكنه يُستخدم في Vercel Dashboard لتعريف المشروع.

---

### D-04 — تعارض URL الموقع في sitemap (منخفضة) 🟡

**الملف:** `src/app/sitemap.ts`

**المشكلة:**
```typescript
// sitemap.ts (قديم — خاطئ):
const BASE_URL = process.env.NEXT_PUBLIC_APP_URL ?? 'https://hemafurniture.com';

// layout.tsx (صحيح):
metadataBase: new URL(process.env.NEXT_PUBLIC_APP_URL ?? 'https://7hemafurniture.com'),
```

تعارض في الـ fallback URL بين الملفين: `hemafurniture.com` vs `7hemafurniture.com`. إذا كان `NEXT_PUBLIC_APP_URL` غير مُعيَّن، سيُنشئ sitemap.xml روابط خاطئة لا تتطابق مع metadata.

**الإصلاح:**
```typescript
const BASE_URL = process.env.NEXT_PUBLIC_APP_URL ?? 'https://7hemafurniture.com';
```

---

### D-05 — URL مستودع Git وهمي في Dockerfile (منخفضة) 🟡

**الملف:** `Dockerfile`

**المشكلة:**
```dockerfile
# قديم:
LABEL org.opencontainers.image.source="https://github.com/hema-furniture/hema-ecommerce"
# هذا المستودع غير موجود — يُضلّل من يفحص Docker image
```

**الإصلاح:**
```dockerfile
LABEL org.opencontainers.image.source="https://github.com/your-org/hema-modern-furniture"
# تذكير واضح لتحديثه قبل النشر
```

---

## ما تم التحقق منه وتركه كما هو ✅

| المجال | الحالة |
|--------|--------|
| Middleware أمان (CSRF, CORS, Security Headers) | ✅ سليم |
| نظام الصلاحيات RBAC في authz.ts | ✅ سليم |
| تشفير PII (AES-256-GCM) | ✅ سليم |
| Rate limiting (Redis + fallback) | ✅ سليم |
| HMAC audit log chain | ✅ سليم (مكتمل منذ Hemaxxx11) |
| Argon2id password hashing | ✅ سليم |
| Paymob HMAC webhook verification | ✅ سليم |
| MFA TOTP encryption | ✅ سليم |
| Guest order HMAC claim tokens | ✅ سليم |
| Permission version (pv) staleness check | ✅ سليم |
| Privilege escalation guard in role service | ✅ سليم (مُصلَح في Hemaxxx11) |
| CSP headers + nonce | ✅ سليم |
| SQL/NoSQL injection protection | ✅ سليم |
| ObjectId validation على كل route | ✅ سليم |
| Docker: MongoDB/Redis على 127.0.0.1 | ✅ سليم |
| Upload: magic bytes + dimension checks | ✅ سليم |

---

## قائمة التحقق قبل النشر

قبل نشر Hemaxxx12 على الإنتاج، تأكد من:

- [ ] نسخ `.env.example` إلى `.env.local` وتعبئة جميع المتطلبات
- [ ] توليد `NEXTAUTH_SECRET` عشوائي (≥32 حرف)
- [ ] توليد `INTERNAL_API_SECRET` (≥32 حرف)
- [ ] توليد `MFA_ENCRYPTION_KEY` (64 hex = 32 bytes)
- [ ] توليد `ORDER_ENCRYPTION_KEY` (64 hex = 32 bytes)
- [ ] إعداد Redis على Upstash وضبط `REDIS_URL`
- [ ] ضبط `NEXTAUTH_URL` على URL الإنتاج
- [ ] ضبط `NEXT_PUBLIC_APP_URL` على URL الإنتاج
- [ ] ضبط `PAYMOB_ALLOWED_IPS` بنطاقات IP الحالية من Paymob
- [ ] ضبط `AUDIT_LOG_TTL_SECONDS=7776000` (90 يوم)
- [ ] تحديث `Dockerfile` LABEL بـ URL مستودعك الفعلي
- [ ] تشغيل `npm run build` للتحقق من عدم وجود أخطاء
