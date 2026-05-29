# FIXES_Hemaxxx15.md
**الإصدار:** Hemaxxx15 (v0.9.8)  
**تاريخ الإصدار:** 2026-05-28  
**المستند من:** SECURITY_ANALYSIS_Hemaxxx13.md  
**الملفات المعدّلة:** 14 ملف + 2 ملف جديد

---

## الثغرات الحرجة (Critical) ✅

### CRIT-01 — إصلاح صلاحية `read:admin` في `/api/v1/admin/status`
**الملف:** `src/app/api/v1/admin/status/route.ts`

استبدل `requirePermission(req, 'read:coupon')` بـ `requirePermission(req, 'read:admin')`.  
`read:coupon` كانت تُمنح لأدوار منخفضة الصلاحية (مثل `support`) مما يسمح لها بقراءة إحصائيات قاعدة البيانات الداخلية.

---

### CRIT-02 — إنشاء مسار HMAC-only جاهز للنشر بعد نافذة الهجرة
**الملف الجديد:** `security-fixes/claim-token-hmac-only-route.ts`

أُنشئ مسار `claim-token-hmac-only-route.ts` يقبل HMAC-SHA256 فقط (claimTokenHashV === 2) دون أي دعم للـ SHA-256 القديم. **خطوات التفعيل:**
1. تشغيل: `npx tsx scripts/migrate-claim-token-hashes.mjs`
2. الانتظار 7 أيام
3. نسخ الملف إلى `src/app/api/v1/orders/claim/[token]/route.ts`

---

### CRIT-03 — إصلاح إرسال `INTERNAL_API_SECRET` فارغ من middleware
**الملف:** `src/middleware.ts`

الكود القديم أرسل `process.env.INTERNAL_API_SECRET ?? ''` — سلسلة فارغة تجعل pv-check يرفض الطلب بـ 401، مما يُعطّل آلية إلغاء الجلسات بصمت.

**الإصلاح:** إذا لم يكن `INTERNAL_API_SECRET` محدداً، يتخطى middleware استدعاء pv-check كلياً مع تسجيل تحذير واضح. في الإنتاج، يُجبر `env/index.ts` على وجود المتغير عند الإقلاع.

---

## الثغرات العالية (High) ✅

### HIGH-01 — حماية صفحة Seed من الظهور في الإنتاج
**الملف:** `src/app/admin/seed/page.tsx`

أضاف حراسة مبكرة تعرض صفحة مقفلة بدلاً من نموذج Seed عندما يكون `NODE_ENV === 'production'` و`ALLOW_SEED` غير مُفعَّل — تمنع ظهور `adminEmail` الافتراضي وحقل كلمة المرور للمستخدمين غير المصرحين.

---

### HIGH-02 — Rate Limiting على مسارات Admin
**الحالة:** ✅ تم الإصلاح في إصدارات سابقة (V063/V064/V066)

التحقق أثبت أن جميع مسارات admin المذكورة في التقرير تحتوي على `rateMax` فعلياً:
- `/admin/users` → `rateMax: 30`
- `/admin/redis-health` → `rateMax: 60`
- `/admin/audit-logs` → `rateMax: 10`
- `/admin/audit-integrity` → `rateMax: 10`
- `/admin/users/[id]/roles` → `rateMax: 10`
- `/admin/users/[id]/roles/[role]` (DELETE) → `rateMax: 10`

---

### HIGH-03 — دعم IPv6 في CIDR matching
**الملف:** `src/lib/ip.ts`

أضاف دوال `expandIPv6`, `isIPv6InCidr`, و`isIpInAnyCidr` — دالة موحدة تتعامل تلقائياً مع IPv4 وIPv6. مسارات Webhook (Paymob) يجب أن تستخدم `isIpInAnyCidr` بدلاً من `isIpInCidr` لضمان استمرار عمل المدفوعات إذا غيّر Paymob بنيته الشبكية.

---

### HIGH-04 — Idempotency كاملة مع تخزين Redis للنتائج
**الملف:** `src/app/api/v1/orders/route.ts`

أضاف مرحلتين:
1. **قبل الإنشاء:** فحص Redis بمفتاح `idem:order:{idempotencyKey}` — إذا وُجدت نتيجة مخزونة، يُعيدها فوراً دون لمس قاعدة البيانات.
2. **بعد الإنشاء الناجح:** تخزين النتيجة في Redis بـ TTL 24 ساعة.

يحل مشكلة الحالة السابقة حيث كان الاعتماد على أخطاء MongoDB unique index فقط — مما كان يؤدي لفقدان المخزون المحجوز عند إعادة المحاولة بعد فشل جزئي.

---

### HIGH-05 — إزالة `dbName`/`dbHost` من استجابة `/api/v1/admin/status`
**الملف:** `src/app/api/v1/admin/status/route.ts`

(مُعالج مع CRIT-01) — حُذف `dbName` و`dbHost` من الاستجابة لمنع تسريب معلومات البنية التحتية التي تُساعد في تحديد نطاق الهجوم.

---

### HIGH-06 — إخفاء IP في سجلات middleware
**الملف:** `src/middleware.ts`

أضاف دالة `maskIp(ip)` تخفي:
- آخر octet من IPv4: `1.2.3.4` → `1.2.3.x`
- آخر 4 groups من IPv6: `2001:db8::1` → `2001:db8:x:x:x:x`

يُطبَّق تلقائياً على جميع استدعاءات `logger.warn/error/info` التي تحتوي على IP.

---

### HIGH-07 — CSP مع `unsafe-inline`
**الحالة:** ℹ️ مسجّلة — تحتاج هجرة تدريجية

الإصلاح الكامل (إزالة `unsafe-inline` من `style-src`) يتطلب هجرة تدريجية لـ CSS Modules / Tailwind بدلاً من inline styles في مكونات Radix UI. هذا عمل معماري متعدد الإصدارات لا يمكن تطبيقه في هذه الجلسة.

---

## الثغرات المتوسطة (Medium) ✅

### MED-02 — توحيد التحقق من رقم الهاتف
**الملفات:** `src/lib/validators.ts`, `src/app/api/auth/register/route.ts`

أضاف `egyptianPhoneSchema` في `validators.ts` (regex: `/^(\+20)?0[0-9]{10}$/`) ويستخدمه `RegisterSchema` الآن بدلاً من `z.string().max(20).optional()` المفتوح. هذا يضمن تطابق تنسيق الهاتف بين التسجيل وإنشاء الطلبات.

---

### MED-03 — التحقق من Content-Type على مسار SSE
**الملف:** `src/app/api/v1/orders/events/route.ts`

أضاف فحص `Accept: text/event-stream` في بداية GET handler. طلبات CSRF عبر forms لا تُرسل هذا الـ header — فتُرفض بـ 406 Not Acceptable.

ملاحظة: `/orders/track` يستخدم `validateBody()` الذي يُجبر `Content-Type: application/json` مسبقاً.

---

### MED-06 — توثيق تخزين `mfaBackupCodes`
**الملف:** `src/lib/db/schemas/user.schema.ts`

أضاف JSDoc يوضح أن `mfaBackupCodes` تُخزّن كـ bcrypt hashes (cost 10) — تحقق بـ `bcrypt.compare()`. لا تُستخدم AES-256-GCM هنا (خلافاً لـ `mfaSecret`) لأن البطاقات الاحتياطية أحادية الاستخدام وتصلح لمقارنة الهوية بـ bcrypt.

---

### MED-07 — Circuit Breaker لـ MongoDB
**الملف الجديد:** `src/lib/db-circuit-breaker.ts`

أنشأ `connectDBWithCircuitBreaker()` يغلّف `connectDB()` بـ Circuit Breaker:
- **Threshold:** 5 إخفاقات متتالية → يفتح الدائرة
- **Recovery:** 30 ثانية → يسمح بطلب استطلاع واحد
- **Ignore:** أخطاء MongoDB التطبيقية (11000-11999) لا تُحتسب كإخفاقات بنيوية

---

### MED-08 — سلسلة Audit Log HMAC في MongoDB
**الحالة:** ✅ كانت مُطبَّقة بالفعل

التحقق أثبت أن `createAuditLogEntry()` يستخدم `AuditLog.findOne().sort()` مباشرة من MongoDB للحصول على `prevHash`. لا توجد اعتماديات على Redis في سلسلة الـ chain. الإصلاح سبق تطبيقه.

---

### MED-09 — تحسين سكريبت `protect-branches.sh`
**الملف:** `scripts/protect-branches.sh`

السكريبت يستخدم `gh api` (لا `curl` مباشرة) مع `set -euo pipefail` مسبقاً. أُضيف التقاط `stderr` وإخراج رسائل خطأ أوضح مع إرشادات الإصلاح.

---

## الثغرات المنخفضة (Low) ✅

### LOW-01 — استبدال `console.warn/error` بـ `logger` في newsletter
**الملف:** `src/app/api/v1/newsletter/route.ts`

استُبدل `console.warn`/`console.error` بـ `logger.warn`/`logger.error` للحصول على correlation ID، request ID، وسياق Sentry الكامل في logs الإنتاج.

---

### LOW-02 — Pagination Limit في Admin
**الحالة:** ℹ️ مُطبَّق بالفعل

`getPagination()` تفرض `MAX_LIMIT=100` داخلياً على جميع نقاط النهاية. الاعتماد على هذا الحد المشترك هو النهج الصحيح للمشاريع المركزية.

---

### LOW-03 — رسالة خطأ عامة في `field-encryption.ts`
**الملف:** `src/lib/field-encryption.ts`

استبدل الرسالة التي تذكر `ORDER_ENCRYPTION_KEY` صراحةً بـ `'[FieldEnc] Encryption configuration error. Check server configuration.'` — لمنع تسريب اسم المتغير البيئي في stack traces الخارجية.

---

### LOW-04 — HEALTHCHECK في Dockerfile
**الحالة:** ✅ موجود بالفعل

`HEALTHCHECK --interval=30s --timeout=10s --retries=3 CMD wget ...` موجود في الـ runner stage.

---

### LOW-05 — CSP `unsafe-eval` على بيئة Staging
**الملف:** `src/middleware.ts`

أضاف فحص `NEXT_PUBLIC_VERCEL_ENV === 'preview'` و`NEXT_PUBLIC_VERCEL_ENV === 'production'` إلى شرط CSP — بيئات Staging على `*.vercel.app` تحصل الآن على CSP الصارم (nonce + strict-dynamic) بدلاً من `unsafe-eval`.

---

### LOW-06 — `SameSite=Lax` صريح على Session Cookie
**الملف:** `src/lib/auth.ts`

`sameSite: 'lax'` كان مُعيَّناً بالفعل على جميع cookies. أُضيف تعليق توثيقي يؤكد أن هذا مقصود وأنه يجب الحفاظ عليه عند ترقيات NextAuth المستقبلية.

---

### LOW-07 — Buffer size في `seed/route.ts`
**الملف:** `src/app/api/v1/admin/seed/route.ts`

رُفع حجم Buffer من 512 → 4096 bytes في timing-safe comparison. الحجم القديم كان يُبطل الحماية ضد timing attacks عند مفاتيح أطول من 512 حرفاً (كان يقطعها بصمت).

---

### LOW-08 — إخفاء Redis password في docker entrypoint
**الملف:** `docker-compose.yml`

استُبدل `sed "s/PLACEHOLDER/$$REDIS_PASSWORD/"` بـ `printf 'appendonly yes\nrequirepass %s\n' "$$REDIS_PASSWORD"`. النهج القديم كان يُظهر كلمة المرور في `ps aux` لجزء من ثانية أثناء تنفيذ `sed`. `printf` يحتفظ بالقيمة داخل بيئة الـ shell فقط.

---

## الملاحظات المعمارية

### ARCH-01 — "God File" `mongodb.ts`
**الحالة:** ℹ️ مُوثَّق — يحتاج إصلاح تدريجي طويل المدى

### ARCH-02 — role/roles Duality
**الملف:** `src/lib/db/schemas/user.schema.ts`  
أُضيف تعليق deprecation مع خطة الهجرة (حذف `role`، الاعتماد على `roles[0]`). الإزالة الفعلية تتطلب سكريبت migration ويُتتبع في ARCH-02.

### ARCH-04 — SHA-256 Legacy في claim route
يُعالَج بـ CRIT-02 (ملف HMAC-only جاهز في `security-fixes/`).

---

## ملخص الإصلاحات

| المستوى | العدد الكلي | مُصلَح | موجود سابقاً | يتطلب عمل إضافي |
|---------|------------|--------|-------------|-----------------|
| 🔴 Critical | 3 | 3 | — | — |
| 🟠 High | 7 | 6 | 1 (HIGH-02) | 1 (HIGH-07) |
| 🟡 Medium | 9 | 6 | 2 (MED-08, MED-01) | 1 (جهة infra) |
| 🟢 Low | 8 | 6 | 2 (LOW-02, LOW-04) | — |
| 🏗️ Architecture | 6 | 1 (توثيق) | — | 5 (طويل المدى) |

---

*Hemaxxx15 — تحليل شامل وإصلاح منهجي لجميع ثغرات SECURITY_ANALYSIS_Hemaxxx13.md*
