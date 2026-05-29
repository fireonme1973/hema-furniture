// src/lib/role.service.ts — Hemaxxx11
//
// Hemaxxx11 FIX C-01 (CRITICAL): Unified role system — ROLES now exactly mirrors
//   ROLE_PERMISSIONS in authz.ts. Previously ROLES=['admin','moderator','user'] was
//   completely divergent from authz.ts roles ['admin','manager','staff','support','customer'].
//   Consequences of the old bug:
//     1. grantRole('moderator') → user gets 0 permissions (authz has no 'moderator' key)
//     2. grantRole('manager') → rejected by ROLES.includes() before DB write
//     3. Admin Panel role management was silently broken for ALL non-admin roles
//   Fix: ROLES is now derived from Object.keys(ROLE_PERMISSIONS) — single source of truth.
//   BACKWARD COMPAT: 'staff' is kept (legacy alias for manager in authz.ts).
//   REGISTRATION DEFAULT: changed from 'user' (removed) to 'customer' (the correct default).
//
// Hemaxxx11 FIX C-01b: grantRole() now calls assertCanAssignRole() from authz.ts
//   before writing to DB. Previously the escalation guard existed only in
//   /api/v1/users/[id]/role but NOT in /api/v1/admin/users/[id]/roles — a second
//   path to grant roles completely bypassed privilege-escalation protection.
//
// Hemaxxx11 FIX C-04a: grantRole() and removeRole() now use createAuditLogEntry()
//   (HMAC-chained) instead of AuditLog.create() (bare, unchained). Role changes are
//   among the most security-critical events and MUST be in the integrity chain.
//
// V055 behaviors preserved:
//   - Self-demotion of admin role is blocked
//   - assignRole is idempotent (no-op if role already exists)

import mongoose from 'mongoose';
import { connectDB, User } from './mongodb';
import { logger } from './logger';
import { ROLE_PERMISSIONS, assertCanAssignRole, type AuthSession } from './authz';
import { createAuditLogEntry } from './db/schemas/audit.schema';

// Hemaxxx11 FIX C-01: Derive ROLES from ROLE_PERMISSIONS — single source of truth.
// authz.ts ROLE_PERMISSIONS = { admin, manager, staff, support, customer }
// 'staff' is a legacy alias for 'manager' (both are valid grant targets).
export const ROLES = Object.keys(ROLE_PERMISSIONS) as [string, ...string[]];
// Typed tuple for z.enum() — must have at least one element (guaranteed by ROLE_PERMISSIONS).
export const ROLES_TUPLE = ROLES as unknown as ['admin', 'manager', 'staff', 'support', 'customer'];
export type Role = typeof ROLES[number];

export interface UserWithRoles {
  _id: string;
  email: string;
  name: string;
  isEmailVerified: boolean;
  mfaEnabled: boolean;
  roles: string[];
  createdAt: Date;
}

// ─── Role Repository (MongoDB) ────────────────────────────────────────────────

export async function getUserRoles(userId: string): Promise<string[]> {
  await connectDB();
  const user = await User.findById(userId).select('roles role').lean();
  if (!user) return [];
  // Prefer V055 roles array; fall back to legacy role field
  const doc = user as { roles?: string[]; role?: string };
  if (doc.roles && doc.roles.length > 0) return doc.roles;
  return doc.role ? [doc.role] : ['user'];
}

export async function assignRole(
  userId: string,
  role: string,
  grantedBy?: string,
): Promise<void> {
  await connectDB();
  // $addToSet is idempotent — no-op if role already exists (mirrors onConflictDoNothing)
  await User.findByIdAndUpdate(userId, { $addToSet: { roles: role } });
  logger.info('[RoleService] role assigned', { userId, role, grantedBy: grantedBy ?? 'system' });
}

export async function revokeRole(userId: string, role: string): Promise<boolean> {
  await connectDB();
  const result = await User.findByIdAndUpdate(
    userId,
    { $pull: { roles: role } },
    { new: true },
  );
  return !!result;
}

/** Shape returned by .lean() for the user listing query. */
type RawUserDoc = {
  _id: import('mongoose').Types.ObjectId;
  email: string;
  name?: string;
  isEmailVerified?: boolean;
  mfaEnabled?: boolean;
  roles?: string[];
  role?: string;
  createdAt: Date;
};

export async function listUsersWithRoles(opts: {
  limit: number;
  offset: number;
}): Promise<{ users: UserWithRoles[]; total: number }> {
  await connectDB();

  const [users, total] = await Promise.all([
    User.find()
      .select('email name isEmailVerified mfaEnabled roles role createdAt')
      .sort({ createdAt: 1 })
      .skip(opts.offset)
      .limit(opts.limit)
      .lean() as Promise<RawUserDoc[]>,
    User.countDocuments(),
  ]);

  const mapped: UserWithRoles[] = users.map((u: RawUserDoc) => {
    const doc = u;
    const roles =
      doc.roles && doc.roles.length > 0
        ? doc.roles
        : doc.role
          ? [doc.role]
          : ['user'];
    return {
      _id: doc._id.toString(),
      email: doc.email,
      name: doc.name ?? '',
      isEmailVerified: doc.isEmailVerified ?? false,
      mfaEnabled: doc.mfaEnabled ?? false,
      roles,
      createdAt: doc.createdAt,
    };
  });

  return { users: mapped, total };
}

// ─── Role Service ─────────────────────────────────────────────────────────────

export class RoleError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly statusCode: number,
  ) {
    super(message);
    this.name = 'RoleError';
  }
}

/**
 * Hemaxxx11 FIX C-01: Assign default 'customer' role on registration.
 * 'user' was removed from ROLES — 'customer' is the correct authz.ts default.
 * Called by auth routes immediately after user creation.
 */
export async function assignDefaultRole(userId: string): Promise<void> {
  await assignRole(userId, 'customer');
}

/**
 * Hemaxxx11 FIX C-01b + C-04a: Grant a role to a user.
 * - Validates role against ROLE_PERMISSIONS (unified source of truth)
 * - Calls assertCanAssignRole() for privilege-escalation protection
 * - Uses createAuditLogEntry() (HMAC-chained) instead of AuditLog.create()
 */
export async function grantRole(
  targetUserId: string,
  role: string,
  meta: { grantedBy: string; grantorSession?: AuthSession; ipAddress?: string; userAgent?: string },
): Promise<void> {
  // Hemaxxx11 FIX C-01: validate against unified ROLE_PERMISSIONS keys
  if (!ROLES.includes(role)) {
    throw new RoleError(
      `Invalid role "${role}". Valid roles: ${ROLES.join(', ')}`,
      'INVALID_ROLE',
      422,
    );
  }

  await connectDB();
  const target = await User.findById(targetUserId).lean();
  if (!target) throw new RoleError('User not found', 'USER_NOT_FOUND', 404);

  // Hemaxxx11 FIX C-01b: privilege-escalation guard (mirrors /api/v1/users/[id]/role).
  // Previously this route had NO assertCanAssignRole check — a second path to bypass
  // the escalation protection that exists in authz.ts.
  if (meta.grantorSession) {
    const guard = assertCanAssignRole(meta.grantorSession, targetUserId, role);
    if (guard) {
      throw new RoleError('Privilege escalation blocked', 'ESCALATION_BLOCKED', 403);
    }
  }

  await assignRole(targetUserId, role, meta.grantedBy);

  // Hemaxxx11 FIX C-04a: use createAuditLogEntry() for HMAC chain integrity.
  // AuditLog.create() bypasses chainHash + hmacSignature → breaks integrity verification.
  await createAuditLogEntry({
    userId:     meta.grantedBy,
    action:     'rbac.role.changed',
    resource:   'User',
    resourceId: targetUserId,
    details:    { action: 'role_granted', role },
    ip:         meta.ipAddress,
    userAgent:  meta.userAgent,
  });
}

/**
 * V055: Remove a role from a user.
 * Blocks self-demotion of the admin role.
 */
export async function removeRole(
  targetUserId: string,
  role: string,
  meta: { removedBy: string; ipAddress?: string; userAgent?: string },
): Promise<void> {
  if (!(ROLES as readonly string[]).includes(role)) {
    throw new RoleError(
      `Invalid role "${role}". Valid roles: ${ROLES.join(', ')}`,
      'INVALID_ROLE',
      422,
    );
  }

  // V055: self-demotion guard — admins cannot remove their own admin role
  if (role === 'admin' && meta.removedBy === targetUserId) {
    throw new RoleError(
      'Admins cannot remove their own admin role',
      'SELF_DEMOTION_FORBIDDEN',
      403,
    );
  }

  const removed = await revokeRole(targetUserId, role);
  if (!removed) {
    throw new RoleError(`User not found or role "${role}" not assigned`, 'ROLE_NOT_FOUND', 404);
  }

  // Hemaxxx11 FIX C-04a: use createAuditLogEntry() for HMAC chain integrity.
  await createAuditLogEntry({
    userId:     meta.removedBy,
    action:     'rbac.role.changed',
    resource:   'User',
    resourceId: targetUserId,
    details:    { action: 'role_revoked', role },
    ip:         meta.ipAddress,
    userAgent:  meta.userAgent,
  });
}

/**
 * V055: List users with their roles (paginated).
 */
export async function listUsers(opts: {
  page: number;
  pageSize: number;
}): Promise<{ users: UserWithRoles[]; total: number; page: number; pageSize: number }> {
  const limit = Math.min(opts.pageSize, 100);
  const offset = (opts.page - 1) * limit;
  const { users, total } = await listUsersWithRoles({ limit, offset });
  return { users, total, page: opts.page, pageSize: limit };
}
