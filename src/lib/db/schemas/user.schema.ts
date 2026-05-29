// src/lib/db/schemas/user.schema.ts — Hemaxxx16
// ARCH-02 FIX (Hemaxxx16): Completed migration from role/roles duality to roles[] only.
//   - Removed the deprecated `role` (String) field from schema and IUser interface.
//   - All RBAC consumers must use roles[0] for the primary role or roles[] for multi-role.
//   - Removed the pre-save sync hook — no longer needed without `role` field.
//   - Added DB migration script: scripts/migrate-role-to-roles.ts
//     Run ONCE on the existing collection to backfill any documents that still have
//     a `role` field without a matching `roles` array (safety net for old documents).
//   - JWT/session consumers updated: auth.ts reads roles[0] instead of role.
//   This eliminates the silent data-corruption risk in the pre-save hook and removes
//   the dual-source-of-truth confusion that caused inconsistent RBAC reads.

import mongoose from 'mongoose';

export type UserRole = 'customer' | 'admin' | 'staff' | 'manager' | 'support';

const VALID_ROLES: UserRole[] = ['admin', 'manager', 'staff', 'support', 'customer'];

export interface IUser {
  _id: mongoose.Types.ObjectId;
  name: string;
  email: string;
  phone?: string;
  passwordHash?: string;
  /** Source of truth for RBAC. Always contains at least one role. Use roles[0] for primary role. */
  roles: UserRole[];
  avatar?: string;
  addresses: Array<{
    _id: mongoose.Types.ObjectId;
    label: string;
    street?: string;
    city?: string;
    governorate?: string;
    isDefault: boolean;
  }>;
  wishlist: mongoose.Types.ObjectId[];
  cart: Array<{ productId: mongoose.Types.ObjectId; quantity: number; selectedColor?: string }>;
  isEmailVerified: boolean;
  emailVerificationToken?: string;
  emailVerificationExpires?: Date;
  passwordResetToken?: string;
  passwordResetExpires?: Date;
  mfaEnabled: boolean;
  mfaSecret?: string;
  /**
   * SEC-FIX-04 (Hemaxxx16): mfaBackupCodes are stored as argon2id hashes
   * (memoryCost=64MiB, timeCost=3, parallelism=4) — matching the password-hashing
   * policy (SECURITY.md). The previous comment incorrectly stated bcrypt cost 10;
   * the actual implementation (mfa/setup/route.ts) has used hashPassword() →
   * argon2Hash since V039 HIGH-01. This comment is corrected accordingly.
   *
   * Enrollment: hashPassword(rawCode) — see src/app/api/auth/mfa/setup/route.ts
   * Verification: verifyPassword(providedCode, storedHash) — see src/app/api/auth/mfa/verify/route.ts
   * These are NOT encrypted with AES-256-GCM (unlike mfaSecret) because:
   *   - They are one-time-use and consumed on first match
   *   - argon2id provides sufficient protection for short high-entropy secrets
   * If storage format changes, bump the user.schema version and migrate.
   */
  mfaBackupCodes?: string[];
  mfaFailedAttempts?: number;
  isActive: boolean;
  failedLogins: number;
  lockedUntil?: Date;
  lastLoginAt?: Date;
  permissionVersion: number;
  mustResetPassword: boolean;
  mustResetReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

const AddressSchema = new mongoose.Schema({
  label:       { type: String, default: 'Home' },
  street:      String,
  city:        String,
  governorate: String,
  isDefault:   { type: Boolean, default: false },
}, { _id: true });

const UserSchema = new mongoose.Schema({
  name:          { type: String, required: true, trim: true },
  email:         { type: String, required: true, unique: true, lowercase: true, trim: true },
  phone:         { type: String },
  passwordHash:  { type: String, required: true, select: false },
  // ARCH-02 FIX (Hemaxxx16): `role` field removed. roles[] is the single source of truth.
  // Always has at least one entry. Use roles[0] for the primary/highest role.
  roles: { type: [String], enum: VALID_ROLES, default: ['customer'] },
  avatar:        String,
  addresses:     [AddressSchema],
  wishlist:      [{ type: mongoose.Schema.Types.ObjectId, ref: 'Product' }],
  cart: [{
    productId:     { type: mongoose.Schema.Types.ObjectId, ref: 'Product' },
    quantity:      { type: Number, default: 1 },
    selectedColor: String,
  }],
  isEmailVerified:          { type: Boolean, default: false },
  emailVerificationToken:   { type: String, select: false, index: true, sparse: true },
  emailVerificationExpires: { type: Date, select: false },
  passwordResetToken:   { type: String, select: false, index: true, sparse: true },
  passwordResetExpires: { type: Date, select: false },
  mfaEnabled:        { type: Boolean, default: false },
  mfaSecret:         { type: String, select: false },
  mfaBackupCodes:    { type: [String], select: false },
  mfaFailedAttempts: { type: Number, default: 0, select: false },
  isActive:          { type: Boolean, default: true },
  failedLogins:      { type: Number, default: 0 },
  lockedUntil:       { type: Date },
  lastLoginAt:       Date,
  permissionVersion: { type: Number, default: 0 },
  mustResetPassword: { type: Boolean, default: false, index: true },
  mustResetReason:   { type: String, default: '' },
}, { timestamps: true });

// Performance indexes
UserSchema.index({ email: 1 });
UserSchema.index({ 'roles': 1 }); // for admin queries filtering by role

export const User = (mongoose.models['User'] || mongoose.model<IUser>('User', UserSchema)) as mongoose.Model<IUser>;
