// src/app/api/auth/register/route.ts — HemaV071
// MED-05 FIX (V066): Common password check added — NIST SP 800-63B §5.1.1.2 compliance.
//   Passwords matching top common patterns are rejected at registration time.
// HemaV094: sanitized inputs, failClosed rate limit, timing-safe
import { NextRequest } from 'next/server';
import { z } from 'zod';
import { egyptianPhoneSchema } from '@/lib/validators';
import crypto from 'crypto';
import { connectDB, User } from '@/lib/mongodb';
import { ok, err, withErrorHandler, validateBody } from '@/lib/api';
import { hashPassword } from '@/lib/auth';
import { sanitize, sanitizeEmail } from '@/lib/sanitize';
import { enqueueEmail } from '@/lib/queue';
import { logger } from '@/lib/logger';
import { assignDefaultRole } from '@/lib/role.service'; // V055: RBAC default role


import { COMMON_PASSWORDS } from '@/lib/validators';

const RegisterSchema = z.object({
  name:     z.string().min(2).max(100)
             .transform(v => sanitize(v)),
  email:    z.string().email()
             .transform(v => sanitizeEmail(v)),
  password: z.string()
             .min(8,  'Password must be at least 8 characters')
             .max(128,'Password must be at most 128 characters')
             .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
             .regex(/[0-9]/, 'Password must contain at least one number')
             .regex(/[^A-Za-z0-9]/, 'Password must contain at least one special character')
             // MED-05 FIX (V066): reject known common passwords
             .refine(pwd => !COMMON_PASSWORDS.has(pwd), 'This password is too common. Please choose a more unique password.'),
  // MED-02 FIX (Hemaxxx16): Use unified Egyptian phone validator
  phone:    egyptianPhoneSchema.optional()
             .transform(v => v ? sanitize(v) : undefined),
});

export const POST = withErrorHandler(async (req: NextRequest) => {
  const v = await validateBody(req, RegisterSchema);
  if ('error' in v) return v.error;

  await connectDB();
  const { name, email, password, phone } = v.data;

  // Constant-time existence check to prevent user enumeration
  const existing = await User.findOne({ email });
  if (existing) {
    // V011: P1-02 — burn an equivalent bcrypt round on the existing-user
    // branch so the response timing distribution matches the create-user
    // branch (both pay one hashPassword cost). Random sleep alone is
    // distinguishable to a remote attacker measuring p50 over many probes.
    await hashPassword(password);
    return ok({ message: 'If this email is new, you will receive a verification email.' }, 201);
  }

  const passwordHash = await hashPassword(password);
  const rawToken     = crypto.randomBytes(32).toString('hex');
  // Store SHA-256 of token — raw token is sent to user, hash stored in DB
  const tokenHash    = crypto.createHash('sha256').update(rawToken).digest('hex');

  const newUser = await User.create({
    name,
    email,
    passwordHash,
    phone,
    isEmailVerified:          false,
    emailVerificationToken:   tokenHash,
    emailVerificationExpires: new Date(Date.now() + 24 * 3600_000),
    isActive: true,
  });

  // V055: assign default 'user' role — deny-by-default RBAC
  await assignDefaultRole(newUser._id.toString());

  logger.info('[Register] New user created', { email });

  // Non-blocking: queue both emails
  enqueueEmail({ type: 'welcome',      name,  email })
    .catch((e: unknown) => logger.warn('[Register] Welcome email failed', { error: String(e) }));
  enqueueEmail({ type: 'verification', email, token: rawToken, name })
    .catch((e: unknown) => logger.warn('[Register] Verification email failed', { error: String(e) }));

  return ok({ message: 'If this email is new, you will receive a verification email.' }, 201);
}, {
  // Hemaxxx7 FIX-1: failClosed→false — Redis outage must not block auth; rate-limit is best-effort
  failClosed: false,
  // HIGH-002 FIX (V071): Stricter rate limit — 5 registrations per 5 minutes per IP.
  // argon2id is CPU-heavy (64MiB, 3 iterations) so even 5 rapid requests can saturate
  // server CPU. Also prevents DB flood with fake accounts. 5/5min is strict enough to
  // stop automated abuse while not blocking legitimate users who rarely register twice.
  rateMax:    5,
  rateWindow: 300,
});
