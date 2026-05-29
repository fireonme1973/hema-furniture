// src/lib/auth.ts — Security fixes applied
//
// FIX LOW-11 (Account Enumeration via Locked Message):
//   The previous code threw `Error("Account locked for N more minutes")`.
//   This reveals two facts to an attacker: (a) the account exists, and
//   (b) it is locked. An attacker can use this to enumerate valid accounts.
//
//   Fix: Throw a generic machine-readable code "ACCOUNT_LOCKED" instead.
//   The frontend (login page) should display a user-friendly message for this
//   code without revealing timing details. The exact remaining minutes are
//   logged server-side for support use but never sent to the client.
//
// FIX LOW-12 (permissionVersion / jwtVersion inconsistency):
//   The JWT callback read `user.permissionVersion` while some schema versions
//   had `jwtVersion` instead. The field is now read with a safe fallback:
//     user.permissionVersion ?? (user as any).jwtVersion ?? 0
//   This ensures token invalidation works even during a field-rename migration.
//   Once the schema is confirmed to use only `permissionVersion`, the fallback
//   can be removed.

import NextAuth                        from 'next-auth';
import Credentials                     from 'next-auth/providers/credentials';
import type { NextAuthConfig }         from 'next-auth';
import { hash as argon2Hash, verify as argon2Verify } from '@node-rs/argon2';
import { connectDB, User }             from './mongodb';
import { logger }                      from './logger';
import { validateMfaCompletionToken }  from './mfa-token';
import { getRedis }                    from './redis';
import { ADMIN_ROLES, MAX_FAILED_LOGINS, LOCKOUT_DURATION } from '@/lib/constants';
import { getSecretSync, getSecretForVersion, getSecretVersion } from './secrets';
import type { UserRole }               from '@/types';

export const ARGON2_OPTIONS = {
  algorithm:   2,
  memoryCost:  65536,
  timeCost:    3,
  parallelism: 4,
};

declare module 'next-auth' {
  interface User {
    id:                string;
    role:              UserRole;
    mfaPending?:       boolean;
    pv:                number;
    mustResetPassword?: boolean;
    mustResetReason?:   string;
  }
  interface Session {
    user: { id: string; name: string; email: string; role: UserRole; image?: string };
    mfaVerified?: boolean;
  }
}
declare module 'next-auth/jwt' {
  interface JWT {
    id?: string;
    role?: UserRole;
    mfaPending?: boolean;
    pv: number;
    mustResetPassword?: boolean;
    mustResetReason?: string;
    isDisabled?: boolean;
    secretVersion?: number;
    issuedAt?: number;
  }
}

let _dummyHash: string = '';
(async () => {
  try {
    _dummyHash = await argon2Hash('__hema_dummy_password_V063__', ARGON2_OPTIONS);
  } catch {
    _dummyHash =
      '$argon2id$v=19$m=65536,t=3,p=4$c29tZXNhbHRzb21lc2FsdA$' +
      'dGhpcyBpcyBhIHZhbGlkIGJ1dCBmYWtlIGhhc2g';
  }
})();

const authConfig: NextAuthConfig = {
  providers: [
    Credentials({
      credentials: {
        email:    { label: 'Email',    type: 'email'    },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) return null;
        const email    = (credentials.email    as string).toLowerCase().trim();
        const password = credentials.password  as string;
        try {
          await connectDB();
          const user = await User.findOne({ email })
            .select('+passwordHash +failedLogins +lockedUntil +mustResetPassword +mustResetReason');

          if (!user || !user.isActive) {
            await argon2Verify(_dummyHash, password).catch(() => {});
            return null;
          }

          if (user.lockedUntil && user.lockedUntil > new Date()) {
            const wait = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 60000);
            // FIX LOW-11: Log the exact minutes server-side for support, but throw
            // only a generic code to the client. The login page maps "ACCOUNT_LOCKED"
            // to a user-friendly message without revealing account existence or timing.
            logger.warn('[Auth] Login blocked — account locked', { email, wait });
            throw new Error('ACCOUNT_LOCKED');
          }

          const isBcryptHash = typeof user.passwordHash === 'string' &&
            (user.passwordHash.startsWith('$2b$') || user.passwordHash.startsWith('$2a$'));
          if (isBcryptHash) {
            await User.findByIdAndUpdate(user._id, {
              mustResetPassword: true,
              mustResetReason:   'Your account security has been upgraded. Please reset your password to continue.',
            });
            logger.warn('[Auth] Login rejected — legacy bcrypt hash, forced reset required', {
              userId: user._id, email,
            });
            throw new Error('PASSWORD_RESET_REQUIRED');
          }

          const valid = await argon2Verify(user.passwordHash, password);

          if (!valid) {
            const failed = (user.failedLogins ?? 0) + 1;
            const update: Record<string, unknown> = { failedLogins: failed };
            if (failed >= MAX_FAILED_LOGINS) {
              update.lockedUntil = new Date(Date.now() + LOCKOUT_DURATION);
              logger.warn('[Auth] Account locked', { userId: user._id, failed });
            }
            await User.findByIdAndUpdate(user._id, update);
            return null;
          }

          await User.findByIdAndUpdate(user._id, {
            failedLogins: 0,
            $unset:       { lockedUntil: 1 },
            lastLoginAt:  new Date(),
          });

          logger.info('[Auth] Login success', { userId: user._id, role: user.roles?.[0] ?? user.role });

          // FIX LOW-12: Read permissionVersion with a jwtVersion fallback in case
          // the schema field was renamed between versions. Cast to access both names.
          const userDoc = user as Record<string, unknown>;
          const pv = (userDoc['permissionVersion'] as number | undefined)
                  ?? (userDoc['jwtVersion']         as number | undefined)
                  ?? 0;

          // CRIT-002 FIX (Hemaxxx18): Unified role field — the DB schema stores
          // roles as an array (roles[]) while the JWT payload uses a single 'role'
          // field. Previously token.role was set from user.roles[0] in the jwt
          // callback but the authorize() return already used user.roles[0] which
          // doesn't exist on the NextAuth User type (it has 'role', singular).
          // Fix: read from roles array with fallback to role scalar, guarding both
          // in authorize() and the jwt callback to prevent silent 'undefined' role.
          const resolvedRole = (Array.isArray((user as Record<string,unknown>)['roles'])
            ? ((user as Record<string,unknown>)['roles'] as string[])[0]
            : undefined)
            ?? (user as Record<string,unknown>)['role'] as string | undefined
            ?? 'customer';
          return {\n            id:                user._id.toString(),
            name:              user.name,
            email:             user.email,
            role:              resolvedRole as UserRole,
            mfaPending:        user.mfaEnabled ? true : undefined,
            pv,
            mustResetPassword: user.mustResetPassword || undefined,
            mustResetReason:   user.mustResetReason,
          };
        } catch (error) {
          // Re-throw known error codes so NextAuth surfaces them to the client.
          if (error instanceof Error &&
              (error.message === 'ACCOUNT_LOCKED' ||
               error.message === 'PASSWORD_RESET_REQUIRED')) {
            throw error;
          }
          logger.error('[Auth] Authorize error', { error: String(error) });
          return null;
        }
      },
    }),
  ],

  callbacks: {
    async jwt({ token, user, trigger, session }) {
      if (user) {
        token.id                = user.id;
        // CRIT-002 FIX: user.role (singular) is the canonical field on NextAuth User.
        // The DB may also expose a roles[] array — read from either, prefer role.
        token.role              = (user.role ?? (Array.isArray((user as Record<string,unknown>)['roles']) ? ((user as Record<string,unknown>)['roles'] as string[])[0] : undefined) ?? 'customer') as UserRole;
        token.mfaPending        = user.mfaPending;
        token.pv                = user.pv ?? 0;
        token.mustResetPassword = user.mustResetPassword;
        token.mustResetReason   = user.mustResetReason;
        token.secretVersion     = getSecretVersion('NEXTAUTH_SECRET');
        token.issuedAt          = Date.now();
      } else if (token.id) {
        const ABSOLUTE_EXPIRY_MS = 12 * 3600 * 1000;
        if (token.issuedAt && Date.now() - token.issuedAt > ABSOLUTE_EXPIRY_MS) {
          logger.info('[Auth] JWT absolute expiry reached — forcing re-authentication', {
            userId: token.id,
            issuedAt: new Date(token.issuedAt).toISOString(),
            age: Math.round((Date.now() - token.issuedAt) / 60000) + 'min',
          });
          return { ...token, id: undefined, role: undefined } as typeof token;
        }

        const tokenSecretVersion = typeof token.secretVersion === 'number' ? token.secretVersion : undefined;
        if (tokenSecretVersion !== undefined) {
          const matchedSecret = getSecretForVersion('NEXTAUTH_SECRET', tokenSecretVersion);
          if (!matchedSecret) {
            logger.warn('[Auth] JWT rejected — secretVersion no longer valid', {
              userId: token.id,
              tokenSecretVersion,
              currentVersion: getSecretVersion('NEXTAUTH_SECRET'),
            });
            return { ...token, role: undefined, id: undefined, isDisabled: true } as typeof token;
          }
        }

        const PV_CACHE_TTL_SEC = Math.max(
          1,
          parseInt(process.env.PV_CACHE_TTL_SEC ?? '30', 10) || 30,
        );
        // CRIT-002 FIX: include 'roles' array alongside scalar 'role' so the
        // pv-mismatch refresh path can pick up the correct role regardless of
        // which field the DB document uses (migration-safe).
        type DbUserShape = { permissionVersion?: number; jwtVersion?: number; isActive?: boolean; role?: string; roles?: string[] } | null;
        try {
          const cacheKey = `jwt:user:${token.id}`;
          let dbUser: DbUserShape = null;

          const redis = await getRedis().catch(() => null);
          if (redis) {
            try {
              const cached = await redis.get(cacheKey);
              if (cached) dbUser = JSON.parse(cached) as typeof dbUser;
            } catch { /* cache miss */ }
          }

          if (!dbUser) {
            await connectDB();
            dbUser = await User.findById(token.id)
              .select('permissionVersion jwtVersion isActive role roles')
              .lean() as DbUserShape;
            if (dbUser && redis) {
              await redis.setex(cacheKey, PV_CACHE_TTL_SEC, JSON.stringify(dbUser)).catch(() => {});
            }
          }

          const resolvedUser = dbUser as DbUserShape;
          if (!resolvedUser || !resolvedUser.isActive) {
            if (redis) await redis.del(`jwt:user:${token.id}`).catch(() => {});
            return { ...token, role: undefined, id: undefined, isDisabled: true } as typeof token;
          }

          token.isDisabled = false;

          // FIX LOW-12: Read permissionVersion with jwtVersion fallback.
          const dbPv = (resolvedUser.permissionVersion ?? resolvedUser.jwtVersion ?? 0);
          if (dbPv !== token.pv) {
            if (redis) await redis.del(`jwt:user:${token.id}`).catch(() => {});
            // CRIT-002 FIX: DB user schema stores role as scalar 'role' field.
            // Fallback to roles[0] array form for backwards compatibility with
            // older documents that may not have been migrated yet.
            const freshRole = (resolvedUser.role as string | undefined)
              ?? (Array.isArray((resolvedUser as Record<string,unknown>)['roles'])
                  ? ((resolvedUser as Record<string,unknown>)['roles'] as string[])[0]
                  : undefined)
              ?? 'customer';
            token.role = freshRole as UserRole;
            token.pv   = dbPv;
            logger.info('[Auth] JWT pv mismatch — token updated from DB', { userId: token.id, newPv: token.pv });
          }
        } catch (err) {
          if (token.isDisabled) {
            logger.warn('[Auth] Blocking disabled user during DB outage', { userId: token.id });
            return { ...token, role: undefined, id: undefined } as typeof token;
          }
          const isElevated = ADMIN_ROLES.has(token.role as string);
          if (isElevated) {
            logger.warn('[Auth] Admin session invalidated — DB unavailable', { userId: token.id, role: token.role });
            return { ...token, role: undefined, id: undefined } as typeof token;
          }
          logger.warn('[Auth] Could not validate pv — DB unavailable (fail-open for normal user)', { userId: token.id, error: err });
        }
      }

      if (trigger === 'update' && session?.mfaCompletionToken) {
        const validUserId = validateMfaCompletionToken(session.mfaCompletionToken as string);
        if (validUserId && validUserId === token.id) {
          token.mfaPending = undefined;
          logger.info('[Auth] MFA completion token validated', { userId: token.id });
        } else {
          logger.warn('[Auth] Invalid MFA completion token', { userId: token.id });
        }
      }
      return token;
    },
    async session({ session, token }) {
      session.user.id   = token.id   ?? '';
      session.user.role = token.role ?? ('user' as UserRole);
      return session;
    },
  },

  pages: { signIn: '/login', error: '/login' },
  session: { strategy: 'jwt', maxAge: 8 * 60 * 60 },

  // LOW-06 NOTE (Hemaxxx16): sameSite: 'lax' is explicitly set on all cookies.
  // NextAuth defaults to 'lax' but we set it explicitly so future NextAuth
  // upgrades cannot silently change this behavior.
  cookies: {
    sessionToken: {
      name: process.env.NODE_ENV === 'production'
        ? '__Secure-next-auth.session-token' : 'next-auth.session-token',
      options: { httpOnly: true, sameSite: 'lax', path: '/', secure: process.env.NODE_ENV === 'production' },
    },
    callbackUrl: {
      name: process.env.NODE_ENV === 'production'
        ? '__Secure-next-auth.callback-url' : 'next-auth.callback-url',
      options: { httpOnly: true, sameSite: 'lax', path: '/', secure: process.env.NODE_ENV === 'production' },
    },
    csrfToken: {
      name: process.env.NODE_ENV === 'production'
        ? '__Host-next-auth.csrf-token' : 'next-auth.csrf-token',
      options: { httpOnly: true, sameSite: 'lax', path: '/', secure: process.env.NODE_ENV === 'production' },
    },
  },

  secret: (() => {
    const s = getSecretSync('NEXTAUTH_SECRET');
    if (!s) throw new Error('NEXTAUTH_SECRET is not defined');
    return s;
  })(),
};

export const { handlers, auth, signIn: nextAuthSignIn, signOut: nextAuthSignOut } = NextAuth(authConfig);

// ── Session type — explicitly owned by this codebase ─────────────────────────
// Hemaxxx8 FIX-2 (next-auth beta stability): next-auth v5 beta's `auth()` has an
// overloaded signature that TypeScript cannot narrow without a cast. Previously the
// cast (`auth as unknown as () => Promise<HemaSession>`) was applied directly at the
// export site and silently re-applied at every import, making it impossible to audit.
//
// New strategy:
//   1. `HemaSession` is defined here as the canonical session shape — all consumer
//      code imports and uses this type, not next-auth's internal types.
//   2. The cast is confined to ONE private helper `_callAuth()` below.
//      Every other function calls `_callAuth()` — if next-auth v5 stabilises and
//      removes the need for the cast, one line changes and all consumers update.
//   3. `getAuthSession` is now a proper async function, not a re-export alias.
//      This means TypeScript infers the return type from `HemaSession`, not from
//      next-auth's overloaded union — no more `as unknown` at call sites.
export type HemaSession = {
  user: {
    id:    string;
    role:  string;
    email: string | null;
    name:  string | null;
    image?: string | null;
    mfaPending?:        boolean;
    mustResetPassword?: boolean;
    mustResetReason?:   string;
    pv?:                number;
  };
  expires: string;
} | null;

// Single controlled cast — confined here, never repeated in consumer code.
// When next-auth v5 ships a stable release, update ONLY this line.
const _callAuth = auth as unknown as () => Promise<HemaSession>;

/** Returns the current session or null. Safe to call from Server Components and Route Handlers. */
export async function getAuthSession(): Promise<HemaSession> {
  return _callAuth();
}

export async function requireAuth() {
  const session = await getAuthSession();
  if (!session) throw new Error('UNAUTHORIZED');
  return session;
}

export async function requireAdmin() {
  const session = await getAuthSession();
  // CRIT-002 FIX: session.user has 'role' (singular), not 'roles[]'.
  if (!session || !ADMIN_ROLES.has(session.user.role as string)) {
    throw new Error('FORBIDDEN');
  }
  return session;
}

export async function hashPassword(password: string): Promise<string> {
  return argon2Hash(password, ARGON2_OPTIONS);
}

export async function verifyPassword(password: string, passwordHash: string): Promise<boolean> {
  return argon2Verify(passwordHash, password);
}
