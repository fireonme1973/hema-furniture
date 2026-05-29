# Hemaxxx11 — تقرير التغييرات

> **الإصدار:** 1.5.0 (Hemaxxx11)
> **تاريخ الإصدار:** 2026-05-26
> **المرجع:** Hemaxxx10
> **الثغرات المُصلَحة:** C-01 · C-02 · C-03 · C-04

---

## ملخص الإصلاحات

| # | الثغرة | الملفات المتأثرة | الخطورة | الحالة |
|---|--------|-----------------|---------|--------|
| C-01 | ازدواجية نظام الأدوار: `role.service.ts` vs `authz.ts` | `role.service.ts` · `admin/users/[id]/roles/route.ts` | 🔴 حرجة | ✅ مُصلَح |
| C-01b | `grantRole()` يفتقر لحارس privilege escalation | `role.service.ts` | 🔴 عالية | ✅ مُصلَح |
| C-02 | MFA redirect بدون locale prefix | `middleware.ts` | 🟠 متوسطة | ✅ مُصلَح |
| C-03 | `save-project` يُسرّب الكود المصدري + قاعدة البيانات | `api/admin/save-project/route.ts` | 🔴 حرجة | ✅ مُصلَح |
| C-04 | 8 مسارات تكتب AuditLog مباشرة خارج سلسلة HMAC | `authz.ts` · `role.service.ts` · `users/[id]/route.ts` · `users/[id]/role/route.ts` · `orders/[id]/refund/route.ts` · `orders/[id]/route.ts` | 🔴 عالية | ✅ مُصلَح |
| C-04b | `persistDenial` يبتلع أخطاء `emitDenialAlert` بصمت | `authz.ts` | 🟠 متوسطة | ✅ مُصلَح |

---

## تفاصيل الإصلاحات

### C-01 — ازدواجية نظام الأدوار (حرجة) 🔴

**الملفات:** `src/lib/role.service.ts` · `src/app/api/v1/admin/users/[id]/roles/route.ts`

**المشكلة:**
```
role.service.ts  → ROLES = ['admin', 'moderator', 'user']
authz.ts         → ROLE_PERMISSIONS = { admin, manager, staff, support, customer }
```
النتائج العملية:
- `grantRole('moderator')` → المستخدم يُحفظ في DB لكن لا يحصل على أي صلاحية (غير موجود في ROLE_PERMISSIONS)
- `grantRole('manager')` → يُرفض بـ 422 قبل الوصول للـ DB (ليس في ROLES القديم)
- إدارة الأدوار عبر Admin Panel معطلة كلياً بصمت منذ V055

**الإصلاح:**
```typescript
// قديم (مكسور):
export const ROLES = ['admin', 'moderator', 'user'] as const;

// جديد (مصدر واحد للحقيقة):
export const ROLES = Object.keys(ROLE_PERMISSIONS); // ['admin','manager','staff','support','customer']
export const ROLES_TUPLE = ROLES as unknown as ['admin','manager','staff','support','customer'];
```
- `assignDefaultRole()` مُحدَّث من `'user'` → `'customer'` (الدور الصحيح في authz.ts)
- `z.enum(ROLES_TUPLE)` في الـ route يتحقق من نفس القائمة

---

### C-01b — `grantRole()` بدون حارس privilege escalation (عالية) 🔴

**الملف:** `src/lib/role.service.ts`

**المشكلة:**
- `/api/v1/users/[id]/role` (PATCH): يستدعي `assertCanAssignRole()` ✅
- `/api/v1/admin/users/[id]/roles` (POST): **لا يستدعيها** ❌

أي admin يمكنه استخدام المسار الثاني لمنح `admin` لنفسه أو لأي مستخدم دون قيد.

**الإصلاح:**
```typescript
// في grantRole() — service layer:
if (meta.grantorSession) {
  const guard = assertCanAssignRole(meta.grantorSession, targetUserId, role);
  if (guard) throw new RoleError('Privilege escalation blocked', 'ESCALATION_BLOCKED', 403);
}
// في route.ts — تمرير session:
await grantRole(params.id, v.data.role, {
  grantedBy:      authz.session.user.id,
  grantorSession: authz.session, // ← جديد
  ...
});
```

---

### C-02 — MFA redirect بدون locale prefix (متوسطة) 🟠

**الملف:** `src/middleware.ts` (السطر 304)

**المشكلة:**
```typescript
// قديم: مستخدم على /ar/checkout → /login?mfa=pending (خطأ)
return NextResponse.redirect(new URL('/login?mfa=pending', req.url));
```

**الإصلاح:**
```typescript
// جديد: /ar/checkout → /ar/login?mfa=pending ✅
return NextResponse.redirect(new URL(`${localePrefix}/login?mfa=pending`, req.url));
```

---

### C-03 — `save-project` يُسرّب الكود + DB (حرجة) 🔴

**الملف:** `src/app/api/admin/save-project/route.ts`

**المشكلة:**
الـ endpoint يُنشئ ZIP يحتوي:
- جميع ملفات الكود المصدري (بما فيها منطق الأمان)
- `db-export.json` (نسخة كاملة من MongoDB مع PII)
- اسم ملف ثابت `HemaFinalX_1779137304810.zip` يُسرّب الاسم الداخلي

اختراق حساب admin واحد = تسريب كامل للمشروع والبيانات.

**الإصلاح:**
الـ ZIP الجديد يحتوي فقط:
```
package.json          ← manifest الاعتماديات (لا secrets)
package-lock.json     ← lock file
VERSION               ← رقم الإصدار
public/               ← ملفات ثابتة فقط
logs/                 ← بيانات تشغيلية (إن وُجدت)
```
لا كود مصدري. لا DB dump. اسم ملف ديناميكي بـ timestamp.

---

### C-04 — سلسلة HMAC مكسورة في 8 مسارات (عالية) 🔴

**الملفات المُصلَحة:**

| الملف | الحدث | الحالة |
|-------|-------|--------|
| `authz.ts` → `persistDenial()` | `rbac.denied` | ✅ |
| `role.service.ts` → `grantRole()` | `rbac.role.changed` (grant) | ✅ |
| `role.service.ts` → `removeRole()` | `rbac.role.changed` (revoke) | ✅ |
| `users/[id]/route.ts` → block/unblock | `user.block / user.unblock` | ✅ |
| `users/[id]/route.ts` → delete | `user.delete` | ✅ |
| `users/[id]/role/route.ts` → PATCH | `user.role.change` | ✅ |
| `orders/[id]/refund/route.ts` → refund | `order.refunded` | ✅ |
| `orders/[id]/route.ts` → cancel | `order.cancelled` | ✅ |

**التغيير في كل ملف:**
```typescript
// قديم (خارج السلسلة):
AuditLog.create({ ... }).catch(...);

// جديد (داخل سلسلة HMAC):
void createAuditLogEntry({ ... });
// createAuditLogEntry() تحسب chainHash + hmacSignature + seq تلقائياً
```

### C-04b — `.catch(() => {})` الصامت في `persistDenial`

```typescript
// قديم (يبتلع الأخطاء بصمت):
void emitDenialAlert(details).catch(() => {});

// جديد (يُسجّل التحذير):
void emitDenialAlert(details).catch((e: unknown) =>
  logger.warn('[authz] emitDenialAlert failed — burst-detection alert dropped', { error: String(e) })
);
```

---

## التأثير التراكمي

بعد Hemaxxx11، نظام الـ AuditLog مكتمل السلسلة:
- `verifyAuditLogIntegrity()` تغطي الآن **جميع** الأحداث الحساسة
- أي تلاعب بسجلات الرفض أو تغيير الأدوار أو العمليات المالية سيُكتشف
- إدارة الأدوار في Admin Panel تعمل بشكل صحيح لأول مرة منذ V055
