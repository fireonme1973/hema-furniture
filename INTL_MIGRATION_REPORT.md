# تقرير هجرة next-intl — INTL_MIGRATED_V1

> **الإصدار:** 1.3.0 (XXX_INTL_MIGRATED_V1)
> **تاريخ التنفيذ:** 2026-05-26
> **أساس الهجرة:** Hemaxxx9 (v1.2.0)
> **المنهج:** استبدال `useUIStore().lang` بـ `useLocale()` من next-intl في جميع ملفات المشروع مع الحفاظ الكامل على البنية والمنطق التجاري

---

## ملخص تنفيذي

| البند | القيمة |
|-------|--------|
| الملفات المفحوصة | 11 ملف يحتوي على `useUIStore` |
| الملفات المهجَّرة | 10 ملفات |
| مراجع `useUIStore().lang` المزالة | 10 مراجع |
| مراجع `toggleLang` المزالة | 3 مراجع |
| `useLocale()` المضافة | 10 مراجع جديدة |
| مراجع متبقية بعد الهجرة | **صفر** ✅ |
| تغيير في البنية | لا — فقط مصدر اللغة تغيّر |
| تغيير في منطق الأعمال | لا — `lang` لا يزال متاحاً بنفس الاسم |

---

## الملفات المهجَّرة — تفصيل كامل

---

### ملف 1: `src/app/providers.tsx`

**النمط القديم:**
```tsx
function LangSync({ initialLang }: { initialLang: 'en' | 'ar' }) {
  const { lang, dark, toggleDark } = useUIStore();

  useEffect(() => {
    root.setAttribute('lang', lang);
    root.setAttribute('dir',  lang === 'ar' ? 'rtl' : 'ltr');
    document.cookie = `hema-lang=${lang}; path=/; max-age=31536000; SameSite=Lax`;
  }, [lang]);
}
```

**النمط الجديد:**
```tsx
// INTL-MIGRATED: initialLang kept for layout compatibility
function LangSync({ initialLang: _initialLang }: { initialLang: 'en' | 'ar' }) {
  const { dark, toggleDark } = useUIStore();
  const locale = useLocale();  // ← next-intl (URL-based, SSR-safe)

  useEffect(() => {
    root.setAttribute('lang', locale);
    root.setAttribute('dir',  locale === 'ar' ? 'rtl' : 'ltr');
    // hema-lang cookie removed — next-intl manages locale via NEXT_LOCALE cookie
  }, [locale]);
}
```

**التأثير:**
- `lang` من UIStore → `locale` من `useLocale()`
- `html[lang]` و `html[dir]` تُزامن من `locale` (ليس من cookie localStorage)
- `hema-lang` cookie حُذف — next-intl يدير `NEXT_LOCALE` cookie بشكل ذاتي
- `initialLang` احتُفظ به في الواجهة لتوافق layout ولكن يُشار إليه بـ `_initialLang`
- **مؤشرات الهيدرايشن:** لا تعارض — `locale` يأتي من URL بدلاً من localStorage

---

### ملف 2: `src/components/layout/Navbar.tsx`

**النمط القديم:**
```tsx
import { useRouter, usePathname } from 'next/navigation';
const { lang, dark, toggleLang, toggleDark, setSearch, setMobile, ... } = useUIStore();

// زر تبديل اللغة:
<button onClick={toggleLang}>
  {lang === 'en' ? 'عربي' : 'English'}
</button>
// في القائمة المتنقلة:
<button onClick={() => { toggleLang(); setMobile(false); }}>
  {lang === 'en' ? 'عربي' : 'English'}
</button>
```

**النمط الجديد:**
```tsx
import { useLocale } from 'next-intl';
// useRouter بقي من next/navigation (لا تعارض)

const { dark, toggleDark, setSearch, setMobile, ... } = useUIStore();
const locale     = useLocale();
const lang       = locale;  // alias يُبقي كل JSX downstream بدون تعديل

const switchLocale = () => {
  const next = locale === 'ar' ? 'en' : 'ar';
  const path = window.location.pathname.replace(/^\/(ar|en)/, '') || '/';
  window.location.href = `/${next}${path}${window.location.search}`;
  // Hard navigation → triggers RSC re-render → html[lang]/html[dir] يتحدثان
};

// زر تبديل اللغة:
<button onClick={switchLocale}>
  {lang === 'en' ? 'عربي' : 'English'}
</button>
```

**التأثير:**
- `toggleLang()` الذي كان يغيّر state في localStorage → `switchLocale()` الذي ينتقل للـ URL الصحيح
- تبديل اللغة الآن يُجري Full navigation: `/ar/shop` ↔ `/en/shop`
- الـ `label()` helper يعمل بنفس طريقة السابق لأن `lang` لا يزال متاحاً
- query string تُحفظ عند تبديل اللغة (`window.location.search`)

---

### ملف 3: `src/components/home/HomePage.tsx`

**النمط القديم:**
```tsx
import { useCartStore, useWishlistStore, useUIStore } from '@/store/cartStore';
const lang  = useUIStore(s => s.lang);
const t     = T[lang];
const isAr  = lang === 'ar';
```

**النمط الجديد:**
```tsx
import { useCartStore, useWishlistStore } from '@/store/cartStore';  // useUIStore removed
import { useLocale } from 'next-intl';
const locale = useLocale();
const lang   = locale;  // alias — كل T[lang] وisAr تعمل بدون تغيير
const t      = T[lang];
const isAr   = lang === 'ar';
```

**التأثير:** `useUIStore` أُزيل كلياً من هذا الملف (لم يكن مستخدماً لشيء آخر)

---

### ملف 4: `src/components/wishlist/WishlistPage.tsx`

**قبل:**
```tsx
import { useWishlistStore, useCartStore, useUIStore } from '@/store/cartStore';
const { lang } = useUIStore();
const ar = lang === 'ar';
```

**بعد:**
```tsx
import { useWishlistStore, useCartStore } from '@/store/cartStore';  // useUIStore removed
import { useLocale } from 'next-intl';
const locale = useLocale();
const lang   = locale;
const ar     = lang === 'ar';
```

---

### ملف 5: `src/app/(auth)/login/page.tsx`

**قبل:**
```tsx
import { useUIStore } from '@/store/cartStore';
const lang = useUIStore(s => s.lang);
const t    = T[lang];
const isAr = lang === 'ar';
```

**بعد:**
```tsx
import { useLocale } from 'next-intl';
// useUIStore no longer needed for lang
const locale = useLocale();
const lang   = locale;
const t      = T[lang];
const isAr   = lang === 'ar';
```

---

### ملفات 6-10: `src/app/admin/*` (5 ملفات)

**النمط المطبق على جميعها:**

| الملف | القديم | الجديد |
|-------|--------|--------|
| `admin/page.tsx` | `const { lang } = useUIStore();` | `const locale = useLocale(); const lang = locale;` |
| `admin/products/page.tsx` | `const { lang } = useUIStore();` | `const locale = useLocale(); const lang = locale;` |
| `admin/reviews/page.tsx` | `const { lang } = useUIStore();` | `const locale = useLocale(); const lang = locale;` |
| `admin/feature-flags/page.tsx` | `const { lang } = useUIStore();` | `const locale = useLocale(); const lang = locale;` |
| `admin/analytics/page.tsx` | `const { lang } = useUIStore();` | `const locale = useLocale(); const lang = locale;` |

في جميع ملفات الـ admin: `useUIStore` أُزيل كلياً من الـ import لأنه لم يكن مستخدماً إلا للـ `lang`.

---

## تحليل سلامة الهجرة

### ✅ مخاوف الهيدرايشن (Hydration Safety)

| المخاوف | التحليل | الحل |
|---------|---------|-------|
| `localStorage` vs SSR | `useUIStore().lang` كان يقرأ من localStorage → يُسبب hydration mismatch عندما SSR يرسل `lang='en'` بينما localStorage يحتوي `'ar'` | **محلول:** `useLocale()` يقرأ من URL (متوافق SSR) |
| `useLocale()` في admin | صفحات admin هي Client Components. `useLocale()` يعمل بشكل صحيح مع `'use client'` | ✅ آمن |
| Cookie `hema-lang` | كان يُستخدم للـ SSR layout. الـ layout الآن يقرأ من URL prefix مباشرة عبر next-intl middleware | ✅ لا تأثير |

### ✅ سلامة RTL/LTR

- `html[dir]` يُزامن في `LangSync` من `locale` — لا تغيير في السلوك
- `dir={isAr ? 'rtl' : 'ltr'}` في المكونات يعمل لأن `isAr = lang === 'ar'` ولم يتغير

### ✅ سلامة Zustand Store

- `useUIStore` لا يزال يملك: `dark`, `toggleDark`, `searchOpen`, `mobileOpen`, `setSearch`, `setMobile`
- **لم يُمس أي منطق** خارج `lang` و`toggleLang`
- `useCartStore` و`useWishlistStore` لم يتأثرا

### ✅ سلامة next-intl Routing

- `useLocale()` يعمل داخل أي component محاط بـ `NextIntlClientProvider` (موجود في layout)
- `switchLocale` في Navbar: ينتقل بـ `window.location.href` → full navigation → middleware يُعيّن `NEXT_LOCALE` cookie تلقائياً

---

## الملفات التي لم تتغير (وسبب ذلك)

| الملف | السبب |
|-------|-------|
| `src/store/cartStore.ts` | هُجِّر في Hemaxxx9 (إصلاح رقم 3) — `lang` و`toggleLang` محذوفان بالفعل |
| `src/components/providers/DirectionProvider.tsx` | يستخدم `useLocale()` بالفعل — لا تغيير مطلوب |
| `src/app/api/v1/newsletter/route.ts` | `lang` هنا هو حقل في body الطلب (مختلف تماماً) |
| بقية `src/app/api/**` | Server-side routes — لا تستخدم React hooks |

---

## تعليمات للمطورين بعد الهجرة

### للمكونات الجديدة — استخدام اللغة:

```tsx
// ✅ الطريقة الصحيحة الآن:
'use client';
import { useLocale } from 'next-intl';

export function MyComponent() {
  const locale = useLocale();          // 'ar' | 'en'
  const isAr   = locale === 'ar';
  // ...
}
```

```tsx
// ❌ الطريقة القديمة (لا تستخدمها بعد الآن):
import { useUIStore } from '@/store/cartStore';
const { lang } = useUIStore(); // lang حُذف من UIStore
```

### لتبديل اللغة:

```tsx
// ✅ الطريقة الصحيحة:
const locale = useLocale();
const switchLocale = () => {
  const next = locale === 'ar' ? 'en' : 'ar';
  const path = window.location.pathname.replace(/^\/(ar|en)/, '') || '/';
  window.location.href = `/${next}${path}`;
};
```

### للمكونات Server-side (RSC):

```tsx
// في Server Components — استخدم getLocale() من next-intl/server:
import { getLocale } from 'next-intl/server';

export async function MyServerComponent() {
  const locale = await getLocale();
  // ...
}
```

---

## ملخص نتائج التحقق

```
المراجع المتبقية لـ useUIStore().lang  : 0 ✅
المراجع المتبقية لـ toggleLang         : 0 ✅
useLocale() المضاف في الملفات المهجَّرة : 10 ✅
ملفات useUIStore بعد الهجرة (Navbar + providers فقط — للـ dark mode): 2 ✅
```

