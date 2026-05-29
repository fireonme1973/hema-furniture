# Hema Furniture — ملخص المشروع

## ما تم إنجازه

### 1. تثبيت وتشغيل المشروع
- استخراج ملفات المشروع من الـ ZIP وتسجيله كـ artifact في Replit
- تثبيت جميع الـ dependencies بما فيها `mongodb-memory-server` (MongoDB 7.0.14) و `@node-rs/argon2` وغيرها
- تكوين workflow خاص بالمشروع (`artifacts/hema: web`)

### 2. إصلاح تعارض مسار `/api`
**المشكلة**: المنتجات لم تظهر في المتجر لأن الـ proxy كان يوجّه طلبات `/api` إلى Express API server بدلاً من Next.js.

**الحل**:
- أضفنا `/api` لمسارات artifact الـ Hema في `artifact.toml`
- أزلنا `/api` من artifact الـ Express API server (أصبح `paths = []`)

### 3. قاعدة بيانات دائمة (Persistent MongoDB)
**المشكلة**: كانت البيانات تُمسح عند كل إعادة تشغيل لأن `mongodb-memory-server` يستخدم مجلداً مؤقتاً.

**الحل** (في `dev-server.mjs`):
- تمرير `dbPath: '/home/runner/workspace/.mongodb-data'` لـ MongoMemoryServer
- استخدام `doCleanup: false` عند الإغلاق لحفظ البيانات
- الـ seeding يعمل فقط إذا كانت قاعدة البيانات فارغة

**النتيجة**: البيانات تبقى محفوظة بين كل restart.

### 4. إصلاح CSP وأمان الـ headers
**المشكلة**: لم يكن المستخدم يستطيع الدخول للوحة الإدارة — صفحة تسجيل الدخول تبقى في دوامة لا نهائية.

**السبب الجذري**: في `src/middleware.ts`:
- `script-src 'nonce-xxx' 'strict-dynamic'` — يحجب سكريبتات Next.js dev runtime (hot reload, error overlay) التي لا تحمل الـ nonce، مما يمنع React من التحميل ويبقى `useSession()` في حالة loading للأبد.
- `X-Frame-Options: DENY` — يمنع iframe الـ Replit preview من عرض التطبيق.
- `Cross-Origin-Opener-Policy/Embedder-Policy` — يكسر سياق الـ iframe في dev.

**الحل** (في `src/middleware.ts`):
```
// Development
script-src 'self' 'unsafe-inline' 'unsafe-eval' https://va.vercel-scripts.com

// Production (unchanged - secure)
script-src 'self' 'nonce-xxx' 'strict-dynamic'
```
- `X-Frame-Options: SAMEORIGIN` (بدلاً من DENY)
- COOP/COEP headers مُعطّلة في dev فقط

### 5. لوحة الإدارة (Admin Dashboard)
اكتشفنا أن لوحة الإدارة كانت موجودة بالكامل في كود المشروع الأصلي. بعد إصلاح مشكلة CSP أصبحت تعمل بشكل كامل.

## بيانات الدخول

| | |
|---|---|
| **المدير** | `admin@hemafurniture.com` |
| **كلمة المرور** | `Admin@Hema2025!` |

## الصفحات الرئيسية

| الصفحة | الوصف |
|--------|-------|
| `/` | الصفحة الرئيسية |
| `/shop` | متجر المنتجات (10 منتجات) |
| `/admin` | لوحة الإدارة |
| `/admin/products` | إدارة المنتجات |
| `/admin/orders` | إدارة الطلبات |
| `/admin/users` | إدارة العملاء |
| `/admin/coupons` | أكواد الخصم |
| `/login` | تسجيل الدخول |

## الملفات المهمة

| الملف | الوصف |
|-------|-------|
| `dev-server.mjs` | يشغّل MongoDB مع تخزين دائم، يزرع البيانات إذا كانت فارغة، ثم يشغّل Next.js |
| `src/middleware.ts` | حماية المسارات، CSP، CSRF، CORS |
| `src/lib/mongodb.ts` | نماذج Mongoose وإعداد الاتصال بقاعدة البيانات |
| `src/lib/auth.ts` | إعداد NextAuth (credentials provider, JWT) |
| `.env.local` | متغيرات البيئة للتطوير |
| `.mongodb-data/` | ملفات قاعدة البيانات الدائمة (WiredTiger) |

## التقنيات المستخدمة

- **Next.js 15** + **React 19** + **TypeScript 5.9**
- **MongoDB** عبر `mongodb-memory-server` (persistent WiredTiger)
- **Mongoose** — ODM مع compound indexes وtext search
- **NextAuth v5** — credentials provider, JWT, Argon2id hashing
- **Tailwind CSS 3** + **SWR** + **Framer Motion**
- **pnpm workspaces** + **Node.js 24**
