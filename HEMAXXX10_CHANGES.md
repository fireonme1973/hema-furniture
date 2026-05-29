# Hemaxxx10 — تقرير التغييرات

> **الإصدار:** 1.4.0 (Hemaxxx10)
> **تاريخ الإصدار:** 2026-05-26
> **المرجع:** XXX_INTL_MIGRATED_V1 (Hemaxxx9 + هجرة next-intl)
> **المنهج:** تحليل نقاط الضعف الكاملة بعد هجرة INTL وإصلاحها

---

## ملخص نقاط الضعف المكتشفة والمُصلَحة

| # | الإصلاح | الملف | الخطورة | الحالة |
|---|---------|-------|---------|--------|
| 1 | إضافة `NextIntlClientProvider` في الـ root layout | `src/app/layout.tsx` | 🔴 حرجة | ✅ مُصلَح |
| 2 | إصلاح قراءة اللغة من `NEXT_LOCALE` بدلاً من `hema-lang` (محذوف) | `src/app/layout.tsx` | 🔴 عالية | ✅ مُصلَح |
| 3 | إصلاح تطابق المسارات المحمية مع بادئة اللغة في Middleware | `src/middleware.ts` | 🔴 عالية | ✅ مُصلَح |
| 4 | إصلاح تطابق `AUTH_PATHS` مع بادئة اللغة | `src/middleware.ts` | 🔴 عالية | ✅ مُصلَح |
| 5 | إصلاح `MFA_ALLOWED` مع بادئة اللغة | `src/middleware.ts` | 🟠 متوسطة | ✅ مُصلَح |
| 6 | إصلاح روابط إعادة التوجيه لتتضمن بادئة اللغة | `src/middleware.ts` | 🟠 متوسطة | ✅ مُصلَح |

---

## تفاصيل الإصلاحات

### 1 — `NextIntlClientProvider` مفقود (حرجة) 🔴

**الملف:** `src/app/layout.tsx`

**المشكلة:**
هجرة INTL استبدلت `useUIStore().lang` بـ `useLocale()` من `next-intl` في 10 ملفات. لكن `useLocale()` يتطلب وجود `NextIntlClientProvider` في شجرة مكونات React. لم يُضَف هذا الـ Provider قط.

**النتيجة:** خطأ runtime في أول زيارة لأي صفحة:
```
Error: Missing NextIntlClientProvider
```
يؤثر على: `Navbar`, `HomePage`, `WishlistPage`, `LoginPage`, جميع صفحات admin.

**الإصلاح:**
```tsx
// في layout.tsx (Server Component):
import { NextIntlClientProvider } from 'next-intl';
import { getLocale, getMessages } from 'next-intl/server';

// داخل RootLayout:
const locale   = await getLocale();
const messages = await getMessages();

return (
  <NextIntlClientProvider locale={locale} messages={messages}>
    <Providers ...>
      {children}
    </Providers>
  </NextIntlClientProvider>
);
```

---

### 2 — قراءة Cookie `hema-lang` المحذوف (عالية) 🔴

**الملف:** `src/app/layout.tsx`

**المشكلة:**
`layout.tsx` كان يقرأ `hema-lang` cookie لتحديد لغة الـ Server-Side Render:
```typescript
const rawLang = cookieStore.get('hema-lang')?.value ?? 'en';
```
لكن هجرة INTL (Hemaxxx9 FIX-3) حذفت كتابة هذا الـ cookie من `LangSync` في `providers.tsx`.
النتيجة: `hema-lang` لا يُكتب أبدًا → `rawLang` دائمًا `'en'` → الصفحة تُرسَل بـ LTR حتى لو المستخدم يزور `/ar/`.

**الإصلاح:**
```typescript
// قديم (مكسور):
const rawLang = cookieStore.get('hema-lang')?.value ?? 'en';
const lang    = rawLang === 'ar' ? 'ar' : 'en';

// جديد (صحيح):
const locale = await getLocale();  // يقرأ من NEXT_LOCALE cookie أو URL prefix
const lang   = locale;
```

---

### 3 + 4 — مسارات الحماية لا تتطابق مع بادئة اللغة (عالية) 🔴

**الملف:** `src/middleware.ts`

**المشكلة:**
```typescript
// Before: pathname = '/ar/checkout' — لا يتطابق مع '/checkout'!
const isProtected = PROTECTED_PATHS.some(p => pathname.startsWith(p));

// Before: pathname = '/ar/login' — AUTH_PATHS.has('/ar/login') = false!
if (AUTH_PATHS.has(pathname) && token) { ... }
```

تعني هذه الثغرة:
- مستخدم غير مسجل يزور `/ar/checkout` → يصل للصفحة بدون مصادقة ✗
- مستخدم مسجل يزور `/ar/login` → لا يُعاد توجيهه ✗

**الإصلاح:**
```typescript
// Hemaxxx10: استخراج بادئة اللغة وتطبيعها
const LOCALE_PREFIX_RE = /^\/(ar|en)(\/|$)/;
const localeMatch = pathname.match(LOCALE_PREFIX_RE);
const detectedLocale = localeMatch ? localeMatch[1] : 'ar';
const normalizedPathname = localeMatch
  ? pathname.replace(LOCALE_PREFIX_RE, localeMatch[2] === '/' ? '/' : '') || '/'
  : pathname;

// Now: normalizedPathname = '/checkout' ← يتطابق صح!
const isProtected = PROTECTED_PATHS.some(p => normalizedPathname.startsWith(p));
const isAdminPage = ADMIN_PATHS.some(p => normalizedPathname.startsWith(p));
if (AUTH_PATHS.has(normalizedPathname) && token) { ... }
```

---

### 5 — `MFA_ALLOWED` لا يتطابق مع بادئة اللغة (متوسطة) 🟠

**الملف:** `src/middleware.ts`

**المشكلة:**
```typescript
// Before: pathname = '/ar/api/auth/mfa/...' ← لن يتطابق
const allowed = MFA_ALLOWED.some(p => pathname.startsWith(p));
```
ملاحظة: `/api/` لا تحمل بادئة اللغة في الواقع، لكن صفحات `/ar/login?mfa=pending` التي تُضاف مستقبلاً كانت ستُصاب بالمشكلة.

**الإصلاح:**
```typescript
// Hemaxxx10: فحص المسار الأصلي والمُطبَّع معاً
const allowed = MFA_ALLOWED.some(p => normalizedPathname.startsWith(p))
             || MFA_ALLOWED.some(p => pathname.startsWith(p));
```

---

### 6 — روابط إعادة التوجيه بدون بادئة اللغة (متوسطة) 🟠

**الملف:** `src/middleware.ts`

**المشكلة:**
```typescript
// Before: مستخدم على /ar/checkout يُعاد توجيهه إلى /login (بدون /ar)
return NextResponse.redirect(new URL('/login?callbackUrl=...', req.url));
```
يُسبب تجربة مستخدم سيئة: المستخدم يزور صفحة عربية ثم يُعاد توجيهه لصفحة login بدون لغة محددة.

**الإصلاح:**
```typescript
// Hemaxxx10: حساب بادئة اللغة المناسبة
const localePrefix = localeMatch ? `/${detectedLocale}` : '';

// إعادة التوجيه مع البادئة:
return NextResponse.redirect(new URL(`${localePrefix}/login?callbackUrl=...`, req.url));
// مثال: /ar/checkout → /ar/login?callbackUrl=%2Far%2Fcheckout
```

---

## ما لم يتغير

| البند | السبب |
|-------|-------|
| منطق الأعمال | لم تُمس أي قواعد أعمال |
| هيكل ملفات API | لا تأثير لهجرة INTL على Server Routes |
| إعدادات next-intl | `routing.ts`, `request.ts`, `navigation.ts` صحيحة منذ Hemaxxx1 |
| إعدادات next.config.js | `createNextIntlPlugin` مُعرَّف صح |
| مكونات UI | جميع المكونات تعمل بعد إضافة Provider |

---

## إحصائيات

- **ملفات مُعدَّلة:** 2
- **إصلاحات حرجة/عالية:** 4
- **إصلاحات متوسطة:** 2
- **ثغرات أمنية مُغلَقة:** 2 (تخطي مصادقة عبر locale URL)
- **أعطال runtime مُصلَحة:** 1 (NextIntlClientProvider مفقود)
