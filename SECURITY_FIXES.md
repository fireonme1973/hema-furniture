# Security Fixes — HemaV100

تقرير الإصلاحات المطبقة على كل الثغرات المُبلَّغ عنها.

---

## كيفية التطبيق

ضع كل ملف من `security-fixes/` في مكانه المقابل داخل مشروعك:

| ملف الإصلاح | الوجهة |
|---|---|
| `src/lib/field-encryption.ts` | `src/lib/field-encryption.ts` |
| `src/lib/email.ts` | `src/lib/email.ts` |
| `src/lib/auth.ts` | `src/lib/auth.ts` |
| `src/lib/rate-limit.ts` | `src/lib/rate-limit.ts` |
| `src/app/api/v1/orders/claim/[token]/route.ts` | `src/app/api/v1/orders/claim/[token]/route.ts` |
| `src/app/api/v1/admin/seed/route.ts` | `src/app/api/v1/admin/seed/route.ts` |
| `next.config.js` | `next.config.js` |

---

## الثغرات المُصلحة

### 🔴 HIGH — تشفير PII اختياري في الإنتاج (FIX HIGH-1)
**ملف:** `src/lib/field-encryption.ts`

**المشكلة:** `encryptField()` كانت تحفظ البيانات كـ plaintext مع warning فقط لو `ORDER_ENCRYPTION_KEY` مش متحطة.

**الإصلاح:** في production، ترمي `Error` فوراً بدلاً من الإكمال — التطبيق يفشل بصوت عالٍ بدل ما يحفظ PII بدون حماية. في development/test، يستمر الـ fallback لتسهيل البيئة المحلية.

---

### 🔴 HIGH — XSS بالاعتماد على Convention فقط (FIX HIGH-3)
**ملف:** `src/lib/email.ts`

**المشكلة:** الـ `s()` كانت مجرد convention — نسيانها على أي قيمة يفتح XSS.

**الإصلاح:** تم إضافة **branded type** `SafeHtml`. الدالة `s()` الآن ترجع `SafeHtml` وليس `string`، وكل parameter في templates تقبل `SafeHtml` فقط. نسيان `s()` على أي قيمة هو **TypeScript compile error** الآن، مش مجرد lint warning.

---

### 🔴 HIGH — Race Condition في SMTP Singleton (FIX MED-4 / HIGH-4)
**ملف:** `src/lib/email.ts`

**المشكلة:** طلبات متزامنة تستدعي `getTransporter()` وهو null كانت تبني transports متعددة.

**الإصلاح:** تم إضافة **promise mutex** — كل الطلبات المتزامنة تنتظر نفس الـ in-flight promise بدل ما تبني كل منها transport خاص بها.

---

### 🟠 MEDIUM — SHA-256 بدون Salt لـ Claim Token (FIX MED-6)
**ملف:** `src/app/api/v1/orders/claim/[token]/route.ts`

**المشكلة:** `createHash('sha256').update(token)` — اتسراب قاعدة البيانات يسمح بـ brute-force.

**الإصلاح:** تم استبدالها بـ `HMAC-SHA256(secret, token)` — بدون الـ secret key، اتسراب الداتابيز لا يكفي لعمل brute-force.

**⚠️ Migration مطلوب — خطوات التطبيق بالترتيب:**

**المشكلة التقنية:** لا يمكن تحويل الـ SHA-256 المخزون مباشرة إلى HMAC لأن الـ hash دالة اتجاه واحد — الـ token الأصلي غير موجود في الداتابيز. لذا استخدمنا نهج **dual-format transition**.

**الخطوات:**

1. **شغّل Migration Script (stamp step)** مباشرة بعد الـ deployment:
   ```bash
   MONGODB_URI="mongodb+srv://..." node scripts/migrate-claim-token-hashes.mjs
   ```
   يضيف `claimTokenHashV: 1` على كل الـ records القديمة (SHA-256).

2. **ابدل ملف الـ route** بـ `route-dual-format.ts` (مش `route.ts`) خلال فترة الـ transition — يدعم كلا الـ formats.

3. **حدّث `POST /api/v1/orders/route.ts`** لاستخدام `hashClaimToken()` و `claimTokenHashV: 2` للـ orders الجديدة:
   ```ts
   - const claimTokenHash = createHash('sha256').update(claimToken).digest('hex');
   + import { hashClaimToken } from './claim/[token]/route';
   + const claimTokenHash = hashClaimToken(claimToken, secret);
   // عند إنشاء الأوردر:
   - { claimTokenHash }
   + { claimTokenHash, claimTokenHashV: 2 }
   ```

4. **بعد 7+ أيام** (لما كل الـ tokens القديمة تنتهي)، شغّل الـ cleanup step:
   ```bash
   MONGODB_URI="mongodb+srv://..." node scripts/migrate-claim-token-hashes.mjs --expire
   ```
   يمسح كل الـ SHA-256 hashes القديمة المنتهية.

5. **بعد الـ cleanup**، ابدل `route-dual-format.ts` بـ `route.ts` (HMAC-only).

---

### 🟠 MEDIUM — In-Memory Rate Limit Fallback غير موزع (FIX MED-8)
**ملف:** `src/lib/rate-limit.ts`

**المشكلة:** لو Redis وقع، كل instance عنده counter منفصل — الحماية تتعطل فعلياً.

**الإصلاح:**
1. **Log واضح** بـ `RATE_LIMIT_DEGRADED` marker في كل مرة يحصل fallback (مرة كل دقيقة).
2. في production، الـ fallback limit يُخفَّض لـ **25%** من الـ max المُضبوط، لأن مع N instances يكون الإجمالي N×25% — أقرب للحد الأصلي. يمكن تعطيل هذا بـ `RATE_LIMIT_PERMISSIVE_FALLBACK=true`.
3. Log تعافي Redis عند عودته.

---

### 🟠 MEDIUM — Admin Seed Route في Production (FIX MED-9)
**ملف:** `src/app/api/v1/admin/seed/route.ts`

**المشكلة:** Route موجود في production مع مجرد check على `ALLOW_SEED`.

**الإصلاح:**
1. **404 بدل 403** لو `ALLOW_SEED` مش مضبوط — يمنع enumeration.
2. في production مع `ALLOW_SEED=true`، يتطلب header إضافي `x-seed-admin-key` مطابق لـ `SEED_ADMIN_KEY` env var — second factor مستقل.
3. كل execution يُسجَّل في audit log.

**متغيرات البيئة الجديدة:**
```
SEED_ADMIN_KEY=<random-secret>   # مطلوب فقط لو ALLOW_SEED=true في production
```

---

### 🟡 LOW — Error Messages تكشف Account Existence (FIX LOW-11)
**ملف:** `src/lib/auth.ts`

**المشكلة:** `"Account locked for N more minutes"` يكشف للمهاجم إن الحساب موجود ومقفول.

**الإصلاح:** رمي `Error('ACCOUNT_LOCKED')` فقط — كود generic. الـ login page تعرض رسالة ودّية للمستخدم. الدقائق المتبقية تُسجَّل server-side للـ support فقط.

**لازم تحدّث login page** لعرض رسالة مناسبة لـ `ACCOUNT_LOCKED` code.

---

### 🟡 LOW — permissionVersion / jwtVersion Inconsistency (FIX LOW-12)
**ملف:** `src/lib/auth.ts`

**المشكلة:** الكود كان يقرأ `user.permissionVersion` بينما بعض نسخ الـ schema فيها `jwtVersion`.

**الإصلاح:** تم إضافة fallback آمن: `permissionVersion ?? jwtVersion ?? 0` في كلا المكانين (authorize + jwt callback). الـ schema في V100 فيها `permissionVersion` وهو consistent، لكن الـ fallback يحمي من أي migration مستقبلي.

---

### 🟡 LOW — Replit Dev Domains Wildcard في كل البيئات (FIX LOW-13)
**ملف:** `next.config.js`

**المشكلة:** `['*.riker.replit.dev', '*.replit.dev']` كانت تُضاف حتى لو `REPLIT_DEV_DOMAIN` مش متحط، يعني في staging cross-origin requests من أي Replit subdomain مقبولة.

**الإصلاح:** الـ wildcard fallback محصور في `NODE_ENV === 'development'` فقط. في production/staging بدون `REPLIT_DEV_DOMAIN`، القائمة فارغة.

---

## الثغرات التي تم التحقق منها (مُصلحة مسبقاً في V100)

| # | الثغرة | الحالة |
|---|---|---|
| HIGH-2 | JWT Secret Versioning — `getSecretForVersion()` يرفض tokens منتهية الصلاحية | ✅ مُصلحة في V061 |
| MED-5 | Edge Rate Limit per-instance — Redis handles distributed limiting per-route | ✅ موثقة في middleware.ts |
| MED-7 | CSP unsafe-inline في style-src — موثقة مع justification (Radix UI) | ✅ موثقة في V072 |
| LOW-10 | Backup بدون Encryption — `BACKUP_ENCRYPTION_KEY` required, exit 1 if missing | ✅ مُصلحة في V063 |
| LOW-14 | lean() + Decrypt يدوي — pattern موثق، decryptOrdersPII helper موجود | ✅ Design limitation موثق |
| LOW-15 | Cron Route — Timing-safe token + IP allowlist | ✅ مُصلحة في V069 |
