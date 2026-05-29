# Hemaxxx5 — Code Quality Improvements

> بدون تغيير البنية الأساسية (Architecture, API contracts, DB schema, test structure)

## الإصلاحات المطبّقة

### ١. إزالة `any` — typed interfaces
| الملف | قبل | بعد |
|---|---|---|
| `admin/reviews/route.ts` | `(r: any)`, `(p: any)` × 6 | `ReviewLean`, `ProductLean` interfaces + helper functions |
| `admin/notifications/route.ts` | `(o: any)`, `(p: any)` × 5 | `OrderLean`, `ProductLean` interfaces |
| `admin/export-products/route.ts` | `(p: any)` × 4 | `ProductLean` interface |
| `hooks/useCartSync.ts` | `product as any` | `product as IProduct` (type already existed) |

### ٢. إزالة `!` Non-null assertions
| الملف | قبل | بعد |
|---|---|---|
| `api/v1/reviews/route.ts` | `session!.user.id` × 4 | Early guard → `const userId = session.user.id` |
| `api/v1/orders/[id]/route.ts` | `session!.user.id/role` × 3 | Early guard → `actorId`, `actorRole` vars |
| `api/auth/mfa/verify/route.ts` | `user.mfaBackupCodes!` × 2 | Safe `?? []` + temp variable |
| `api/paymob/callback/route.ts` | `order!.orderNumber` | `order?.orderNumber` |
| `lib/db/schemas/audit.schema.ts` | `batch.at(-1)!._id` | `batch.at(-1)?._id ?? lastId` |
| `lib/cache.ts` | `_byTag.get(t)!.add(key)` | `(_byTag.get(t) ?? new Set()).add(key)` |

### ٣. Silent `.catch(() => {})` → logged catches
| الملف | السياق |
|---|---|
| `services/order.service.ts` | COD confirmation email |
| `services/user.service.ts` | Password reset email |
| `app/api/auth/register/route.ts` | Welcome + verification emails |
| `app/api/v1/orders/[id]/refund/route.ts` | Paymob lock revert + refund email |
| `application/use-cases/InitiatePaymentUseCase.ts` | paymentFailed + adminPaymentAlert emails |

> ملاحظة: `argon2Verify(...).catch(() => {})` في forgot-password **مُبقى عمداً** — هو timing-attack mitigation ويجب ألا يكسر flow.

### ٤. Dynamic imports غير ضرورية → static imports
| الملف | قبل | بعد |
|---|---|---|
| `admin/audit-logs/route.ts` | `(await import('@/lib/api')).err(...)` × 2 | `import { err }` static + direct call |
| `api/v1/users/route.ts` | `(await import('@/lib/api')).err(...)` × 1 | `import { err }` static + direct call |

### ما لم يتغير (عمداً)
- بنية المجلدات والـ Domain/Application/Infrastructure layers
- جميع API contracts والـ response shapes
- Mongoose schemas والـ DB indexes
- Test files
- middleware.ts `globalThis as any` — ضروري لـ Edge runtime state
- `argon2Verify(...).catch(() => {})` في forgot-password — timing mitigation مقصود
- Dynamic imports في middleware, redis, secrets, queue — lazy loading مشروع
