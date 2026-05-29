// src/app/api/v1/admin/users/[id]/roles/route.ts — Hemaxxx11
// Hemaxxx11 FIX C-01: Updated to use unified ROLES_TUPLE from role.service.ts
//   (now derived from ROLE_PERMISSIONS in authz.ts — single source of truth).
//   Body now accepts: 'admin' | 'manager' | 'staff' | 'support' | 'customer'
//   instead of the old broken 'admin' | 'moderator' | 'user'.
// Hemaxxx11 FIX C-01b: grantorSession is now passed to grantRole() so that
//   assertCanAssignRole() runs inside the service layer too (defense-in-depth).
// CRIT-001 FIX (V069): requirePermission('change:role') — preserved.
// V064 FIX-CRIT-03: rateMax:10/60s — preserved.

import { NextRequest } from 'next/server';
import { z } from 'zod';
import { ok, err, withErrorHandler, validateBody, getIP, validateObjectId } from '@/lib/api';
import { requirePermission } from '@/lib/authz';
import { grantRole, RoleError, ROLES_TUPLE } from '@/lib/role.service';

type Ctx = { params: { id: string } };

// Hemaxxx11 FIX C-01: z.enum requires a non-empty tuple — ROLES_TUPLE is typed as such.
const RoleBodySchema = z.object({
  role: z.enum(ROLES_TUPLE),
});

export const POST = withErrorHandler(async (req: NextRequest, ctx: unknown) => {
  const { params } = ctx as Ctx;

  const idErr = validateObjectId(params.id);
  if (idErr) return idErr;

  const authz = await requirePermission(req, 'change:role');
  if (!authz.ok) return authz.response;

  const v = await validateBody(req, RoleBodySchema);
  if ('error' in v) return v.error;

  try {
    await grantRole(params.id, v.data.role, {
      grantedBy:      authz.session.user.id,
      // Hemaxxx11 FIX C-01b: pass session so assertCanAssignRole runs in service layer.
      grantorSession: authz.session,
      ipAddress:      getIP(req),
      userAgent:      req.headers.get('user-agent') ?? undefined,
    });
    return ok({ message: `Role "${v.data.role}" granted to user ${params.id}` });
  } catch (e) {
    if (e instanceof RoleError) {
      return err(e.message, e.statusCode, e.code);
    }
    throw e;
  }
}, { rateMax: 10, rateWindow: 60 });
