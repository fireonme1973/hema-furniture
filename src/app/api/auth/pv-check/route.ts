// src/app/api/auth/pv-check/route.ts — Hemaxxx16
// Internal-only endpoint used by src/middleware.ts (Edge Runtime) to check
// whether the JWT's permissionVersion (pv) still matches the value in MongoDB.
//
// Middleware cannot import Mongoose directly (Edge Runtime restriction), so it
// delegates the DB look-up to this Node.js runtime route via an internal fetch.
//
// Security: requests must include the x-internal-secret header matching
// INTERNAL_API_SECRET env var. Without it the endpoint returns 401.
// This prevents external callers from probing user permission versions.
//
// CRIT-01 FIX: Replaced direct string comparison with timingSafeCompare to
// prevent timing oracle attacks on INTERNAL_API_SECRET.
// MED-06 FIX: Added MongoDB ObjectId validation for userId to prevent
// malformed inputs from causing DB errors that could leak stack traces.
//
// SEC-FIX-01 (Hemaxxx16): FAIL-CLOSED on DB unavailability.
//   Previous behaviour: DB unreachable → { valid: true } (fail-open).
//   This allowed stale/revoked permissions to remain active indefinitely
//   during any DB outage, negating the purpose of the permission-version check.
//   Fix: DB unreachable → { valid: false, reason: 'db_unavailable' } (fail-closed).
//   Callers (middleware) should treat this as an invalid session and redirect
//   to sign-in. A brief outage causes re-login; a long outage signals a real
//   infrastructure problem that should be surfaced — not silently bypassed.
//
// SEC-FIX-02 (Hemaxxx16): User not found → fail-closed.
//   Previous behaviour: user not in DB → { valid: true } (fail-open).
//   A deleted user's JWT would remain valid until expiry.
//   Fix: user not found → { valid: false, reason: 'user_not_found' }.

import { NextRequest, NextResponse } from 'next/server';
import crypto                        from 'crypto';
import mongoose                      from 'mongoose';
import { connectDB, User }           from '@/lib/mongodb';

export const runtime = 'nodejs';

/**
 * Constant-time string comparison using crypto.timingSafeEqual.
 * Pads both strings to a fixed 512-byte buffer so that length differences
 * do not leak information through timing side-channels.
 */
function timingSafeCompare(a: string, b: string): boolean {
  // Allocate fixed-size buffers — this hides length differences from timing.
  const bufA = Buffer.alloc(512);
  const bufB = Buffer.alloc(512);
  bufA.write(a, 0, 'utf8');
  bufB.write(b, 0, 'utf8');
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  // ── Internal-only guard (CRIT-01 FIX: timing-safe comparison) ─────────
  const internalSecret = process.env.INTERNAL_API_SECRET;
  const provided       = req.headers.get('x-internal-secret');

  if (!internalSecret || !provided || !timingSafeCompare(provided, internalSecret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // ── Parse body ────────────────────────────────────────────────────────
  let userId: string;
  let pv: number;
  try {
    const body = await req.json() as { userId?: unknown; pv?: unknown };

    // MED-06 FIX: Validate userId is a valid MongoDB ObjectId to prevent
    // malformed inputs from causing DB errors that could leak stack traces.
    if (
      typeof body.userId !== 'string' ||
      !mongoose.Types.ObjectId.isValid(body.userId) ||
      typeof body.pv !== 'number'
    ) {
      return NextResponse.json({ error: 'Bad request' }, { status: 400 });
    }

    userId = body.userId;
    pv     = body.pv;
  } catch {
    return NextResponse.json({ error: 'Bad request' }, { status: 400 });
  }

  // ── DB check ──────────────────────────────────────────────────────────
  // SEC-FIX-01 (Hemaxxx16): FAIL-CLOSED — DB unavailable means we cannot
  // verify permissions. Returning { valid: true } would allow stale/revoked
  // JWTs to remain active during an outage, defeating the pv-check mechanism.
  // Callers must treat { valid: false } as an invalid session → redirect to
  // sign-in. This is the safe default: a brief re-login is preferable to
  // undetected privilege escalation or stale permission grants.
  try {
    await connectDB();
    const dbUser = await User.findById(userId).select('permissionVersion').lean().exec();

    // SEC-FIX-02 (Hemaxxx16): User not found → fail-closed.
    // A deleted user's JWT must not be treated as valid.
    if (!dbUser || typeof dbUser.permissionVersion !== 'number') {
      return NextResponse.json({ valid: false, reason: 'user_not_found' });
    }

    const dbPv = dbUser.permissionVersion as number;
    return NextResponse.json({ valid: dbPv === pv });
  } catch {
    // SEC-FIX-01 (Hemaxxx16): DB unreachable → fail-closed.
    // Do NOT return { valid: true } — that would silently bypass the
    // permission-version check and allow revoked tokens to stay active.
    return NextResponse.json({ valid: false, reason: 'db_unavailable' }, { status: 503 });
  }
}
