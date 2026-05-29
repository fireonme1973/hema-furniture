// src/lib/mongodb.ts — Hemaxxx1
//
// ARCH-FIX (Hemaxxx1): This file was a 1000+ line "God File" containing all schemas,
// all models, connection logic, counters, and audit helpers in one place.
//
// It has been decomposed into focused single-responsibility modules:
//   src/lib/db/connection.ts          — Mongoose connection, global plugin, Counter, nextSeq
//   src/lib/db/schemas/user.schema.ts    — User model + role/roles sync fix
//   src/lib/db/schemas/product.schema.ts — Product model + brand index fix
//   src/lib/db/schemas/order.schema.ts   — Order model + PII encryption hooks
//   src/lib/db/schemas/review.schema.ts  — Review model
//   src/lib/db/schemas/coupon.schema.ts  — Coupon model
//   src/lib/db/schemas/audit.schema.ts   — AuditLog + integrity functions (paginated)
//   src/lib/db/schemas/misc.schema.ts    — NewsletterSubscriber, Category
//
// This barrel file re-exports everything for full backward compatibility.
// All existing import paths (import { User } from '@/lib/mongodb') continue to work.

export { connectDB, Counter, nextSeq }                       from '@/lib/db/connection';
export type { IProduct }                                      from '@/lib/db/schemas/product.schema';
export { Product }                                            from '@/lib/db/schemas/product.schema';
export type { IUser, UserRole }                               from '@/lib/db/schemas/user.schema';
export { User }                                               from '@/lib/db/schemas/user.schema';
export type { IOrder, IOrderItem }                            from '@/lib/db/schemas/order.schema';
export { Order }                                              from '@/lib/db/schemas/order.schema';
export type { IReview }                                       from '@/lib/db/schemas/review.schema';
export { Review }                                             from '@/lib/db/schemas/review.schema';
export type { ICoupon }                                       from '@/lib/db/schemas/coupon.schema';
export { Coupon }                                             from '@/lib/db/schemas/coupon.schema';
export type { IAuditLog }                                     from '@/lib/db/schemas/audit.schema';
export {
  AuditLog, SecretRotationAuditLog,
  createAuditLogEntry, verifyAuditLogIntegrity,
  computeAuditChainHash, computeAuditHmac,
}                                                             from '@/lib/db/schemas/audit.schema';
export { NewsletterSubscriber, Category }                     from '@/lib/db/schemas/misc.schema';
