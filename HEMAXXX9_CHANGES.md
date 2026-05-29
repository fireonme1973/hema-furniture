# Hemaxxx9 — تقرير التغييرات

> **الإصدار:** 1.2.0 (Hemaxxx9)
> **تاريخ الإصدار:** 2026-05-26
> **المرجع:** Hemaxxx8_Analysis_1779783380261.md
> **المنهج:** تطبيق جميع إصلاحات التقرير التحليلي على نسخة Hemaxxx8

---

## ملخص الإصلاحات المطبّقة

| # | الإصلاح | الملف | الخطورة | الحالة |
|---|---------|-------|---------|--------|
| 1 | إضافة `ORDER_ENCRYPTION_KEY` لقائمة `REQUIRED_IN_PRODUCTION` | `src/lib/secrets.ts` | 🔴 حرجة | ✅ مُصلَح |
| 2 | إضافة التحقق من `ORDER_ENCRYPTION_KEY` في مخطط Zod | `src/lib/env/index.ts` | 🔴 حرجة | ✅ مُصلَح |
| 3 | حذف `lang` و `toggleLang` من `useUIStore` | `src/store/cartStore.ts` | 🔴 عالية | ✅ مُصلَح |
| 4 | تنبيه عند بدء التشغيل إذا كان `next-auth` في مرحلة beta | `src/instrumentation.ts` | 🔴 عالية | ✅ مُصلَح |
| 5 | إضافة `style-src-attr 'none'` في CSP | `src/middleware.ts` | 🟠 متوسطة | ✅ مُصلَح |
| 6 | إنشاء مكون `ErrorBoundary` للمكونات الحرجة | `src/components/ui/ErrorBoundary.tsx` | 🟠 متوسطة | ✅ مُصلَح (جديد) |
| 7 | إضافة `rateLimitStrict()` للمسارات الحساسة | `src/lib/rate-limit.ts` | 🟠 متوسطة | ✅ مُصلَح |
| 8 | إضافة TTL index على `claimTokenHash` (7 أيام) | `src/lib/db/schemas/order.schema.ts` | 🟡 منخفضة | ✅ مُصلَح |
| 9 | إضافة صلاحية `export:data` مستقلة عن `read:analytics` | `src/lib/authz.ts` | 🟡 منخفضة | ✅ مُصلَح |
| 10 | تحديث endpoint التصدير لاستخدام `export:data` | `src/app/api/admin/export/route.ts` | 🟡 منخفضة | ✅ مُصلَح |
| 11 | تشديد فحص بيئة التطوير في CSP لمنع تسرب `unsafe-eval` | `src/middleware.ts` | 🟡 منخفضة | ✅ مُصلَح |
| 12 | إضافة `Content-Length` header في دالة `ok()` | `src/lib/api.ts` | 🟡 منخفضة | ✅ مُصلَح |
| 13 | تسخين `ORDER_ENCRYPTION_KEY` في ذاكرة التخزين المؤقت عند بدء التشغيل | `src/instrumentation.ts` | 🔴 حرجة | ✅ مُصلَح |

---

## تفاصيل الإصلاحات

### 1 + 2 + 13 — `ORDER_ENCRYPTION_KEY` (حرجة)

**الملفات:** `src/lib/secrets.ts`, `src/lib/env/index.ts`, `src/instrumentation.ts`

- أضيف `ORDER_ENCRYPTION_KEY` إلى `REQUIRED_IN_PRODUCTION` في `secrets.ts`
- أضيف تحقق Zod يفرض طول 64 حرف hex (32 bytes) في بيئة الإنتاج
- أضيف تسخين المفتاح في `instrumentation.ts` عند بدء التشغيل

### 3 — حذف `lang` من `useUIStore` (عالية)

**الملف:** `src/store/cartStore.ts`

- حُذف `lang: 'en' | 'ar'` من واجهة `UIStore`
- حُذف `toggleLang: () => void` من الواجهة والتطبيق
- حُذف `lang` من `partialize` في localStorage
- **الاستبدال:** استخدم `useLocale()` من `next-intl` في المكونات

> ⚠️ **ملاحظة للمطورين:** أي مكون يستخدم `useUIStore().lang` يجب تحديثه:
> ```typescript
> // قديم:
> const { lang } = useUIStore();
> // جديد:
> import { useLocale } from 'next-intl';
> const locale = useLocale();
> ```

### 4 — تنبيه `next-auth` beta (عالية)

**الملف:** `src/instrumentation.ts`

- أضيف فحص إصدار `next-auth` عند بدء التشغيل
- يُطبع تحذير واضح في السجل إذا كان الإصدار يحتوي على "beta"

### 5 + 11 — تشديد CSP (متوسطة + منخفضة)

**الملف:** `src/middleware.ts`

- أضيف `style-src-attr 'none'` لمنع حقن CSS عبر `style="..."` مباشرة
- شُدِّد فحص بيئة التطوير ليراعي أسماء النطاقات الإنتاجية

### 6 — `ErrorBoundary` (متوسطة)

**ملف جديد:** `src/components/ui/ErrorBoundary.tsx`

- مكون React class component جاهز للاستخدام
- يدعم `fallback` مخصص و `onError` callback
- لفّ المكونات الحرجة به:
  ```tsx
  <ErrorBoundary fallback={<div>خطأ في التحميل</div>}>
    <NotificationBell />
  </ErrorBoundary>
  ```

### 7 — `rateLimitStrict()` (متوسطة)

**الملف:** `src/lib/rate-limit.ts`

- دالة جديدة تعمل بمبدأ "fail-closed" — تحجب الطلبات عند انقطاع Redis بدلاً من الاحتياطي في الذاكرة
- استخدمها في مسارات تسجيل الدخول وإنشاء الطلبات الحساسة

### 8 — TTL index على `claimTokenHash` (منخفضة)

**الملف:** `src/lib/db/schemas/order.schema.ts`

- أضيف فهرس TTL بمدة 7 أيام على `claimTokenHash`
- يتوافق مع مدة صلاحية JWT الخاصة بالطلبات المجهولة
- الفهرس `sparse: true` يتجاهل الطلبات بدون token

### 9 + 10 — صلاحية `export:data` (منخفضة)

**الملفات:** `src/lib/authz.ts`, `src/app/api/admin/export/route.ts`

- أضيفت صلاحية `export:data` منفصلة في قائمة الصلاحيات
- صلاحية admin فقط (عبر `[...PERMISSIONS]`)
- تحديث endpoint `/api/admin/export` لاستخدام `export:data` بدلاً من `read:analytics`

### 12 — `Content-Length` (منخفضة)

**الملف:** `src/lib/api.ts`

- دالة `ok()` تحسب الآن `Content-Length` وتضيفه للـ headers
- يسمح بتتبع التقدم في نقل البيانات الكبيرة

---

## ما لم يتغير

| # | السبب |
|---|-------|
| نقطة الضعف 9 (Analytics pagination) | التحليلات تستخدم `range=7d\|30d\|90d` بالفعل — مُصلَحة مسبقاً |
| نقطة الضعف 10 (Email Worker) | يتطلب إضافة `vercel.json` و endpoint جديد — يُنصح به كمرحلة مستقلة |
| المخاوف الهندسية (تقسيم الملفات) | تغييرات بنيوية كبيرة تتطلب مرحلة منفصلة |
| اختبارات الوحدة الجديدة | خارج نطاق هذا الإصدار |

---

## إحصائيات

- **ملفات مُعدَّلة:** 7
- **ملفات جديدة:** 1 (`ErrorBoundary.tsx`)
- **إصلاحات حرجة/عالية:** 4
- **إصلاحات متوسطة:** 3
- **إصلاحات منخفضة:** 5
