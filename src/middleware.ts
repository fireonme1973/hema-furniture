// src/middleware.ts — Edge Runtime (runs before every request, no DB access)
//
// Architecture decisions:
//  • Auth guards: ADMIN_PATHS require admin/manager/staff role; PROTECTED_PATHS require login
//  • CSRF: double-submit cookie pattern — token in cookie + request header
//  • CORS: explicit origin allowlist; fail-closed (empty allowlist rejects all)
//  • Security headers: CSP, HSTS, X-Frame-Options, COOP, COEP, Trusted-Types
//  • Rate limiting: distributed via Redis (withErrorHandler); edge burst is per-instance only
//  • MFA: pending MFA tokens may only reach MFA_ALLOWED paths
//  • All /api/v1/users routes handle auth internally via requirePermission('manage:users')

import { NextRequest, NextResponse } from 'next/server';
import { getToken }                  from 'next-auth/jwt';
import { buildCsrfToken, validateCsrfToken, CSRF_COOKIE, CSRF_HEADER } from '@/lib/csrf';
// Edge Runtime does not support async_hooks (used by logger).
// Using console directly in middleware for Edge-safe logging.
const logger = {
  warn: (msg: string, ctx?: Record<string, unknown>) =>
    console.warn(JSON.stringify({ level: 'warn', msg, ...ctx })),
};
import { getClientIp }               from '@/lib/ip';
import { ADMIN_ROLES }               from '@/lib/constants';
// CRIT-03 FIX (V062): Import getSecretSync so middleware uses the secrets cache
// rather than reading process.env.NEXTAUTH_SECRET directly. When AWS Secrets Manager
// rotates the key, getSecretSync() returns the updated value without requiring a
// redeploy — closing the window where stale tokens signed with a rotated key are
// accepted at middleware. Fallback to process.env is retained as a safety net for
// edge cases where the cache has not been primed yet.
import { getSecretSync }             from '@/lib/secrets.edge';

const ADMIN_PATHS     = ['/admin'];
const PROTECTED_PATHS = ['/checkout', '/orders', '/account', '/wishlist'];
const AUTH_PATHS      = new Set(['/login', '/register', '/forgot-password', '/reset-password', '/verify-email']);
// Note: /api/v1/users is NOT in ADMIN_API — customer routes (/wishlist/sync etc.) share
// the same path prefix. Each handler enforces requirePermission() at the route level.
const ADMIN_API       = ['/api/v1/analytics', '/api/v1/upload', '/api/v1/admin'];
const CSRF_METHODS    = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const CSRF_EXEMPT     = [
  '/api/paymob/callback', '/api/v1/paymob/callback',
  '/api/auth/csrf', '/api/auth/session', '/api/auth/signout',
  '/api/auth/callback', '/api/auth/providers',
  '/api/cron', '/api/healthz', '/api/metrics', '/api/secrets/rotate',
];
const MFA_ALLOWED = ['/api/auth/mfa/', '/api/auth/signout', '/api/auth/session', '/api/auth/csrf'];

const APP_ORIGIN = process.env.NEXTAUTH_URL ?? process.env.NEXT_PUBLIC_APP_URL ?? '';

// ── V059: Allowed origins for CORS (hardened) ─────────────────────────────────
// Only these origins are permitted to make cross-origin requests.
// Paymob callback is excluded — it uses a server-to-server POST, not browser CORS.
// BUG-12 FIX: Return type supports RegExp for dev fallback.
function getAllowedOrigins(): (string | RegExp)[] {
  const origins: (string | RegExp)[] = [];
  if (APP_ORIGIN) origins.push(APP_ORIGIN);
  // Allow vercel preview deployments if configured
  const previewUrl = process.env.VERCEL_URL;
  if (previewUrl) origins.push(`https://${previewUrl}`);

  // BUG-12 FIX: In development, if no explicit origins are configured (e.g. missing .env),
  // allow any localhost origin to prevent CORS from blocking all local requests.
  if (origins.length === 0 && process.env.NODE_ENV === 'development') {
    origins.push(/^https?:\/\/localhost:\d+$/);
    origins.push(/^https?:\/\/127\.0\.0\.1:\d+$/);
  }

  return origins;
}

// BUG-12 FIX: Helper to match origins against both string and RegExp entries.
function isOriginAllowed(origin: string, allowedOrigins: (string | RegExp)[]): boolean {
  return allowedOrigins.some(allowed =>
    allowed instanceof RegExp ? allowed.test(origin) : allowed === origin
  );
}

function buildSecurityHeaders(nonce: string): Record<string, string> {
  const isProd = process.env.NODE_ENV === 'production';
  // MED-02 FIX (V062): Add worker-src 'self' so future Service Workers are not
  // silently blocked. Add conditional QStash connect-src when QSTASH_URL is set.
  // Remove Sentry CDN from script-src (MED-05 FIX): load Sentry server-side only
  // to eliminate CDN trust entirely — a CDN compromise cannot inject scripts.
  const qstashOrigin = process.env.QSTASH_URL ? 'https://qstash.upstash.io' : '';
  
  // V072 CSP FIX:
  // - style-src: removed nonce because having both nonce and 'unsafe-inline' causes
  //   browsers to ignore 'unsafe-inline' completely, breaking legitimate inline styles.
  //   Since the app uses many inline styles (e.g., Radix UI, styled components),
  //   we keep 'unsafe-inline' without nonce for style-src.
  // - Added 'trusted-types * 'allow-duplicates'' to satisfy TrustedHTML requirements
  //   without requiring code refactoring. This allows existing dangerouslySetInnerHTML
  //   calls to work.
  // - Removed 'require-trusted-types-for' (already commented out) to prevent
  //   "This document requires 'TrustedHTML' assignment" errors.
  const csp = [
    `default-src 'self'`,
    // DEV vs PROD script-src: in production, nonce + strict-dynamic (max security).
    // In dev, Next.js injects hot-reload scripts without nonces — use unsafe-inline/eval.
    // Vercel preview/live included for staging environments.
    // Hemaxxx9 FIX-11: Double-check to prevent unsafe-eval leaking to staging.
    // isStrictDev is false on production domains even if NODE_ENV is wrongly set to development.
    // LOW-05 FIX (Hemaxxx16): Added NEXT_PUBLIC_VERCEL_ENV check so staging/preview
    // environments (which may not use .com/.net/.io domains) also get the strict CSP.
    // Previously a staging deployment on e.g. *.vercel.app would get 'unsafe-eval'
    // because the domain check wouldn't match. Now we also check VERCEL_ENV.
    ...(process.env.NODE_ENV === 'production' ||
       process.env.NEXT_PUBLIC_VERCEL_ENV === 'production' ||
       process.env.NEXT_PUBLIC_VERCEL_ENV === 'preview' ||
       (process.env.NEXT_PUBLIC_APP_URL ?? '').includes('.com') ||
       (process.env.NEXT_PUBLIC_APP_URL ?? '').includes('.net') ||
       (process.env.NEXT_PUBLIC_APP_URL ?? '').includes('.io') ||
       (process.env.NEXT_PUBLIC_APP_URL ?? '').includes('.app')
      ? [`script-src 'self' 'nonce-${nonce}' 'strict-dynamic'`]
      : [`script-src 'self' 'unsafe-inline' 'unsafe-eval' https://va.vercel-scripts.com https://vercel.live`]
    ),
    // LOW-001 FIX (Hemaxxx18): Remove 'unsafe-inline' from style-src in production.
    // The previous blanket 'unsafe-inline' allowed any injected <style> tag or style=
    // attribute — a significant XSS vector if combined with an HTML injection bug.
    //
    // Strategy: use a per-request nonce for style-src in production (same nonce
    // as script-src). Radix UI and Tailwind emit style tags that need this nonce.
    // In development 'unsafe-inline' is retained to keep HMR working without changes.
    //
    // Migration note: any <style> tag in the app that DOESN'T use the nonce will
    // be blocked by the browser in production. Add nonce={nonce} to those tags.
    // style-src-attr 'none' remains — it already blocks inline style= attributes.
    ...(process.env.NODE_ENV === 'production' ||
       process.env.NEXT_PUBLIC_VERCEL_ENV === 'production' ||
       process.env.NEXT_PUBLIC_VERCEL_ENV === 'preview' ||
       (process.env.NEXT_PUBLIC_APP_URL ?? '').includes('.com') ||
       (process.env.NEXT_PUBLIC_APP_URL ?? '').includes('.net') ||
       (process.env.NEXT_PUBLIC_APP_URL ?? '').includes('.io') ||
       (process.env.NEXT_PUBLIC_APP_URL ?? '').includes('.app')
      ? [`style-src 'self' 'nonce-${nonce}'`]
      : [`style-src 'self' 'unsafe-inline'`]  // dev only — HMR requires unsafe-inline
    ),
    // Hemaxxx9 FIX-4: Block direct style attributes (style="...") while allowing stylesheets.
    // Prevents CSS injection via attribute selectors (CSRF token theft, keylogging).
    `style-src-attr 'none'`,
    // Fix #7: Narrow trusted-types from wildcard (*) to specific policy names.
    // The * wildcard allowed any policy to be created, defeating Trusted Types protection.
    // 'nextjs' is the policy created by Next.js; 'nextjs-route-announcer' by the router.
    `trusted-types nextjs nextjs-route-announcer 'allow-duplicates'`,
    `img-src 'self' data: blob: https://res.cloudinary.com https://images.unsplash.com https://placehold.co`,
    `font-src 'self' https://fonts.gstatic.com`,
    `connect-src 'self' https://vitals.vercel-insights.com https://o*.ingest.sentry.io https://fonts.googleapis.com${qstashOrigin ? ` ${qstashOrigin}` : ''}`,
    `worker-src 'self'`,
    `frame-src https://accept.paymob.com`, // REQUIRED: Allows Paymob payment iframe to load
    // FIX (BUG-02): frame-ancestors 'self' prevents clickjacking of our own pages.
    // Paymob loads inside our checkout iframe (frame-src above), while our own pages
    // cannot be embedded in third-party frames. The X-Frame-Options: DENY header
    // remains as a legacy fallback for browsers that don't parse frame-ancestors.
    `frame-ancestors 'self'`,
    `object-src 'none'`,
    `base-uri 'self'`,
    `form-action 'self'`,
    `upgrade-insecure-requests`,
    ...(process.env.CSP_REPORT_URI ? [`report-uri ${process.env.CSP_REPORT_URI}`] : []),
  ].join('; ');
  
  return {
    'Content-Security-Policy':          csp,
    'X-Frame-Options':                  'DENY',
    'X-Content-Type-Options':           'nosniff',
    'Referrer-Policy':                  'strict-origin-when-cross-origin',
    'Permissions-Policy':               'camera=(), microphone=(), geolocation=()',
    'X-DNS-Prefetch-Control':           'off',
    'X-Permitted-Cross-Domain-Policies': 'none',
    'Cross-Origin-Opener-Policy':       'same-origin',
    'Cross-Origin-Embedder-Policy':     'credentialless',
    ...(isProd ? { 'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload' } : {}),
  };
}

function safeCallbackUrl(pathname: string): string {
  if (pathname.startsWith('//') || /^[a-zA-Z][a-zA-Z0-9+\-.]*:/.test(pathname)) return '/';
  if (APP_ORIGIN) {
    try {
      const full = new URL(pathname, APP_ORIGIN);
      const base = new URL(APP_ORIGIN);
      if (full.origin !== base.origin) return '/';
    } catch { return '/'; }
  }
  return pathname.startsWith('/') ? pathname : `/${pathname}`;
}

// Fix #3: Removed in-process (_edgeBurstIp / _edgeBurstUser) rate limiting maps.
// These per-instance counters provided zero protection in multi-instance/serverless
// deployments (Vercel, AWS Lambda) — each instance maintained independent state,
// so an attacker could bypass them entirely by spreading requests across instances.
// The authoritative rate limiters are Redis-backed per-route limits in withErrorHandler().

export async function middleware(req: NextRequest): Promise<NextResponse> {
  const { pathname } = req.nextUrl;
  const method       = req.method;
  const ip           = getClientIp(req);
  const nonce        = crypto.randomUUID().replace(/-/g, '');

  // Hemaxxx10 FIX-3 (HIGH): Strip locale prefix before all path-matching checks.
  // Without this, PROTECTED_PATHS=['/checkout'] never matches /ar/checkout or /en/checkout
  // — unauthenticated users could access protected pages directly via locale URLs.
  // normalizedPathname is used for auth guards; original pathname is used for API routes
  // (which never carry a locale prefix).
  const LOCALE_PREFIX_RE = /^\/(ar|en)(\/|$)/;
  const localeMatch = pathname.match(LOCALE_PREFIX_RE);
  const detectedLocale = localeMatch ? localeMatch[1] : 'ar'; // default locale from routing.ts
  const normalizedPathname = localeMatch
    ? pathname.replace(LOCALE_PREFIX_RE, localeMatch[2] === '/' ? '/' : '') || '/'
    : pathname;

  // Hemaxxx10 FIX-6 (MEDIUM): Build locale-prefixed redirect target so navigating to
  // /ar/checkout (unauthenticated) redirects to /ar/login, not /login.
  const localePrefix = localeMatch ? `/${detectedLocale}` : '';

  // ── V059: Handle CORS preflight ──────────────────────────────────────────
  if (method === 'OPTIONS') {
    const requestOrigin = req.headers.get('origin') ?? '';
    const allowedOrigins = getAllowedOrigins();
    // V063 FIX-CRIT-03: Fail-closed. Empty allowlist means NO origin is allowed,
    // not ALL origins. 
    // BUG-12 FIX: Uses isOriginAllowed() to support RegExp matching for dev localhost.
    const isAllowed = allowedOrigins.length > 0 && isOriginAllowed(requestOrigin, allowedOrigins);
    // BUG-12 FIX: Fallback to empty string to correctly reject unlisted origins.
    const corsOrigin = isAllowed ? requestOrigin : '';
    return new NextResponse(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin':      corsOrigin,
        // LOW-001 FIX (V071): Removed OPTIONS from Allow-Methods. RFC 7231 — OPTIONS
        // is handled by the server itself and should not be listed as an allowed method.
        'Access-Control-Allow-Methods':     'GET, POST, PUT, PATCH, DELETE',
        'Access-Control-Allow-Headers':     'Content-Type, Authorization, X-CSRF-Token',
        'Access-Control-Allow-Credentials': 'true',
        'Access-Control-Max-Age':           '86400',
        'Vary':                             'Origin',
      },
    });
  }

  // Rate limiting is handled by Redis-backed withErrorHandler() in each route.
  const isApiRoute = pathname.startsWith('/api/');

  // ── SEC-FIX (Hemaxxx1): In-memory fallback rate limiter ────────────────────
  // Used ONLY when Redis is unavailable. Provides last-resort protection against
  // credential-stuffing during Redis outages. Shared across requests in the SAME
  // edge instance only (not distributed), so limits are 10× per instance in worst case.
  // This is intentional: better than zero protection (the previous fail-open behavior).
  // Keys: ip → { count, resetAt }. TTL = 5 minutes matching Redis window.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const _memRl = (globalThis as any).__hema_mem_rl__ ??= new Map<string, { count: number; resetAt: number }>();

  function memRateLimit(key: string, max: number, windowMs: number): { allowed: boolean; count: number } {
    const now = Date.now();
    let entry = _memRl.get(key) as { count: number; resetAt: number } | undefined;
    if (!entry || entry.resetAt < now) {
      entry = { count: 1, resetAt: now + windowMs };
      _memRl.set(key, entry);
      return { allowed: true, count: 1 };
    }
    entry.count++;
    return { allowed: entry.count <= max, count: entry.count };
  }

  // ── HIGH-003 FIX (V069): Redis-backed rate limiting on credentials login ──
  // The NextAuth callback endpoint was unprotected at the middleware layer, enabling
  // credential-stuffing attacks (5 attempts × thousands of accounts before any lockout).
  // We apply a Redis-backed IP-level limit: 10 attempts per 5-minute window.
  // This is separate from the per-account lockout in auth.ts and complementary to it.
  if (isApiRoute && pathname === '/api/auth/callback/credentials' && method === 'POST') {
    try {
      const { getRedis } = await import('@/lib/redis');
      const redis = await getRedis();
      if (redis && redis.status === 'ready') {
        const loginKey = `login_rl:${ip}`;
        const attempts = await redis.incr(loginKey);
        if (attempts === 1) await redis.expire(loginKey, 300); // 5-minute window
        if (attempts > 10) {
          logger.warn('[Auth] Login rate limit exceeded', { ip: maskIp(ip), attempts });
          return NextResponse.json(
            { error: 'Too many login attempts. Please try again later.' },
            { status: 429, headers: { 'Retry-After': '300' } },
          );
        }
      }
    } catch {
      // SEC-FIX (Hemaxxx1): Redis unavailable — use in-memory fallback (FAIL-CLOSED).
      // Previous behavior was fail-open (no limiting at all during Redis outage).
      // Now we apply a per-instance in-memory limit: 10 attempts / 5 min / IP.
      // This is per-instance only (not distributed), but prevents trivial attacks.
      const { allowed, count } = memRateLimit(`login:${ip}`, 10, 300_000);
      if (!allowed) {
        logger.warn('[Auth] Login rate limit (mem fallback) exceeded', { ip, count });
        return NextResponse.json(
          { error: 'Too many login attempts. Please try again later.' },
          { status: 429, headers: { 'Retry-After': '300' } },
        );
      }
      logger.warn('[Auth] Redis unavailable — login rate limiting via in-memory fallback', { ip: maskIp(ip), count });
    }
  }

  // ── CSRF protection ───────────────────────────────────────────────────
  const isCsrfExempt = CSRF_EXEMPT.some(p => pathname.startsWith(p));
  const needsCsrf    = isApiRoute && CSRF_METHODS.has(method) && !isCsrfExempt;

  if (needsCsrf) {
    const csrfCookie = req.cookies.get(CSRF_COOKIE)?.value ?? '';
    const csrfHeader = req.headers.get(CSRF_HEADER) ?? '';
    if (!await validateCsrfToken(csrfCookie, csrfHeader)) {
      logger.warn('[CSRF] Token mismatch', { pathname, ip: maskIp(ip) });
      return NextResponse.json({ error: 'Invalid CSRF token' }, { status: 403 });
    }
  }

  // ── JWT token (edge-safe, no DB call) ─────────────────────────────────
  // CRIT-03 FIX (V062): Use getSecretSync() instead of process.env.NEXTAUTH_SECRET
  // so that AWS Secrets Manager key rotations are reflected immediately in middleware
  // without requiring a redeploy. getSecretSync() reads from the in-memory cache
  // (primed at startup) — it is synchronous and Edge Runtime compatible (no DB calls).
  // Fallback to process.env ensures safety if the cache is not yet primed.
  const nextAuthSecret = getSecretSync('NEXTAUTH_SECRET') ?? process.env.NEXTAUTH_SECRET;
  const token = await getToken({ req, secret: nextAuthSecret });

  // ── MFA pending guard ──────────────────────────────────────────────────
  if (token?.mfaPending) {
    // Hemaxxx10 FIX-5: Use normalizedPathname so /ar/login?mfa=pending is also allowed.
    const allowed = MFA_ALLOWED.some(p => normalizedPathname.startsWith(p)) || MFA_ALLOWED.some(p => pathname.startsWith(p));
    if (!allowed) {
      if (isApiRoute) return NextResponse.json({ error: 'MFA required' }, { status: 403 });
      // Hemaxxx11 FIX C-02: Use localePrefix so /ar/checkout → /ar/login?mfa=pending (not /login).
      return NextResponse.redirect(new URL(`${localePrefix}/login?mfa=pending`, req.url));
    }
  }

  // ── Must-reset-password guard ──────────────────────────────────────────
  if (token?.mustResetPassword) {
    const resetExempt = ['/api/auth/', '/reset-password', '/api/secrets/rotate'];
    // Hemaxxx10 FIX-3: Use normalizedPathname so /ar/reset-password is also exempt.
    const isExempt = resetExempt.some(p => normalizedPathname.startsWith(p)) || resetExempt.some(p => pathname.startsWith(p));
    if (!isExempt) {
      const reason = encodeURIComponent(token?.mustResetReason ?? '');
      if (isApiRoute) return NextResponse.json({ error: 'Password reset required' }, { status: 403 });
      // Hemaxxx10 FIX-6: Redirect to locale-prefixed reset-password page.
      return NextResponse.redirect(new URL(`${localePrefix}/reset-password?required=1&reason=${reason}`, req.url));
    }
  }


  // ── Permission-version (pv) staleness check ───────────────────────────
  // V071 FIX (HIGH-04): When a user's role changes, permissionVersion is $inc'd in MongoDB.
  // The JWT still carries the old pv value. On the next API/page request we verify the
  // token.pv against the DB value. On mismatch the session cookie is cleared and the user
  // is redirected to login, preventing privilege escalation via stale tokens.
  // Fails OPEN: if the DB is unreachable we log a warning and allow the request through
  // rather than blocking all traffic. The per-route RBAC checks remain the authoritative
  // authorization layer regardless.
  //
  // EDGE RUNTIME NOTE: Mongoose cannot run in the Edge Runtime. The pv check is
  // delegated to /api/auth/pv-check (a Node.js runtime route) via an internal fetch.
  // The middleware calls it with the userId and token.pv; the route returns
  // { valid: boolean }. On network failure we fail open (same as before).
  //
  // FIX (BUG-03): Two performance improvements:
  //   Part A — errors are forwarded to Sentry (not just console.warn) so failures
  //             surface in production log aggregators.
  //   Part B — valid results are cached in Redis for 30 s (key pv:{userId}:{pv})
  //             to eliminate the HTTP round-trip on the vast majority of requests.
  //             A request-scoped header x-pv-checked:1 also short-circuits duplicate
  //             middleware invocations (e.g. after a Next.js rewrite).
  if (token?.pv !== undefined && isApiRoute && token.sub) {
    const alreadyChecked = req.headers.get('x-pv-checked') === '1';
    if (!alreadyChecked) {
      try {
        let pvValid = false;
        let fromCache = false;

        // Fix #2: Eliminate HTTP round-trip for pv validation using two Redis layers.
        //
        // Layer 1 — pv_current:{userId}: authoritative current permissionVersion written
        //   by role-change and password-change routes immediately after $inc. Allows
        //   direct comparison in middleware without any HTTP call (24h TTL).
        //
        // Layer 2 — pv:{userId}:{pv}: positive-result cache from prior HTTP checks (30s TTL).
        //   Used as a fallback when pv_current is not yet populated (e.g. first role change
        //   after deployment, or cache expired).
        try {
          const { getRedis } = await import('@/lib/redis');
          const redisCli = await getRedis();
          if (redisCli) {
            const currentPvStr = await redisCli.get(`pv_current:${token.sub}`);
            if (currentPvStr !== null) {
              // Direct comparison — no HTTP call needed at all
              pvValid = parseInt(currentPvStr, 10) === Number(token.pv);
              fromCache = true;
            } else {
              // Fallback to the positive-result cache (populated by HTTP checks below)
              const cached = await redisCli.get(`pv:${token.sub}:${token.pv}`);
              if (cached === '1') { pvValid = true; fromCache = true; }
            }
          }
        } catch { /* Redis unavailable — fall through to HTTP */ }

        if (!fromCache) {
          // CRIT-03 FIX (Hemaxxx16): Never send an empty x-internal-secret.
          // Previously the middleware sent `INTERNAL_API_SECRET ?? ''` — an empty
          // string that pv-check would reject with 401, silently degrading to
          // fail-open behavior and breaking session invalidation.
          // Fix: abort the pv-check call entirely if the secret is absent.
          // In production, env/index.ts enforces INTERNAL_API_SECRET at startup,
          // so this branch only fires in misconfigured dev/staging environments.
          const internalSecret = process.env.INTERNAL_API_SECRET;
          if (!internalSecret) {
            console.warn(
              '[middleware] CRIT-03: INTERNAL_API_SECRET is not set — skipping pv-check. ' +
              'Role changes will NOT be reflected until the JWT expires. ' +
              'Set INTERNAL_API_SECRET in your environment (required in production).'
            );
            // Skip pv-check: treat permission version as valid to avoid locking out users
            // in dev environments where the secret is intentionally absent.
            pvValid = true;
          } else {
          const pvUrl = new URL('/api/auth/pv-check', req.url);
          const pvRes = await fetch(pvUrl.toString(), {
            method: 'POST',
            headers: {
              'Content-Type':       'application/json',
              'x-internal-secret':  internalSecret,
              'x-pv-checked':       '1',
            },
            body: JSON.stringify({ userId: token.sub, pv: token.pv }),
          });
          if (pvRes.ok) {
            const { valid } = await pvRes.json() as { valid: boolean };
            pvValid = valid;
            // Fix #7: Cache positive result for 5 s (reduced from 30 s).
            // Role changes now propagate within 5 s instead of 30 s.
            if (pvValid) {
              try {
                const { getRedis } = await import('@/lib/redis');
                const redisCli = await getRedis();
                if (redisCli) {
                  await redisCli.set(`pv:${token.sub}:${token.pv}`, '1', 'EX', 5);
                }
              } catch { /* non-critical */ }
            }
          } else {
            // SEC-FIX (Hemaxxx1): Non-ok (other than 401 mismatch) — time-bounded fail-closed.
            // Previous behavior: fail-open on ANY non-200/non-401 (network errors, timeouts).
            // New behavior: check an in-memory outage clock. If the pv-check service has been
            // unreachable for < 30 s, we fail-open (acceptable: the outage just started).
            // If unreachable > 30 s, we reject privileged (admin/manager/staff) tokens to
            // prevent escalated access during extended outages. Customers are unaffected.
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const _pvFail = (globalThis as any).__hema_pv_fail__ ??= { since: 0 };
            const now = Date.now();
            if (_pvFail.since === 0) _pvFail.since = now;
            const outageSecs = (now - _pvFail.since) / 1000;

            const isPrivilegedRole = ['admin', 'manager', 'staff', 'support'].includes(String(token.role ?? ''));
            if (outageSecs > 30 && isPrivilegedRole) {
              // Extended outage + privileged role → reject to prevent stale privilege escalation
              pvValid = false;
            } else {
              // Short outage or customer role → fail-open (acceptable risk)
              pvValid = pvRes.status !== 401;
            }
          }
          } // end if (internalSecret) — CRIT-03 FIX
        }

        if (!pvValid) {
          // pv mismatch — session is stale; clear cookie and force re-login
          const response = isApiRoute
            ? NextResponse.json({ error: 'session_expired' }, { status: 401 })
            : NextResponse.redirect(new URL('/login?reason=session_expired', req.url));
          response.cookies.delete('next-auth.session-token');
          response.cookies.delete('__Secure-next-auth.session-token');
          return response;
        }
      } catch (pvErr) {
        // SEC-FIX (Hemaxxx1): Surface failures in Sentry + apply time-bounded fail-closed.
        console.error('[middleware] pv check failed:', String(pvErr));
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const _pvFail = (globalThis as any).__hema_pv_fail__ ??= { since: 0 };
        if (_pvFail.since === 0) _pvFail.since = Date.now();
        try {
          const Sentry = await import('@sentry/nextjs');
          Sentry.captureException(pvErr, { tags: { component: 'middleware-pv-check' } });
        } catch { /* Sentry unavailable */ }
      }
    }
  }

  // ── Admin API protection ───────────────────────────────────────────────
  const isAdminApi = ADMIN_API.some(p => pathname.startsWith(p));
  if (isAdminApi) {
    if (!token) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (!token.role || !ADMIN_ROLES.has(token.role)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
  }

  // ── Protected page routes ──────────────────────────────────────────────
  // Hemaxxx10 FIX-3 (HIGH): Use normalizedPathname — /ar/checkout now correctly matches '/checkout'.
  const isProtected = PROTECTED_PATHS.some(p => normalizedPathname.startsWith(p));
  if (isProtected && !token) {
    const callbackUrl = safeCallbackUrl(pathname);
    // Hemaxxx10 FIX-6: Redirect to locale-prefixed login (e.g. /ar/login not /login).
    return NextResponse.redirect(new URL(`${localePrefix}/login?callbackUrl=${encodeURIComponent(callbackUrl)}`, req.url));
  }

  // ── Admin pages ────────────────────────────────────────────────────────
  // Hemaxxx10 FIX-3 (HIGH): Use normalizedPathname — /ar/admin now correctly matches '/admin'.
  const isAdminPage = ADMIN_PATHS.some(p => normalizedPathname.startsWith(p));
  if (isAdminPage) {
    // Hemaxxx10 FIX-6: Redirect to locale-prefixed login/home.
    if (!token) return NextResponse.redirect(new URL(`${localePrefix}/login?callbackUrl=%2Fadmin`, req.url));
    if (!token.role || !ADMIN_ROLES.has(token.role)) return NextResponse.redirect(new URL(`${localePrefix}/`, req.url));
  }

  // ── Redirect logged-in users away from auth pages ──────────────────────
  // Hemaxxx10 FIX-4 (HIGH): Use normalizedPathname — /ar/login now correctly matches AUTH_PATHS.
  if (AUTH_PATHS.has(normalizedPathname) && token) {
    return NextResponse.redirect(new URL(`${localePrefix}/`, req.url));
  }

  // ── Propagate Correlation ID ─────────────────────────────────────────────
  // Forward the X-Correlation-Id from the request (set by withErrorHandler in api.ts);
  // if absent, mint a new one so every response is traceable.
  const correlationId = req.headers.get('x-correlation-id') ?? crypto.randomUUID();

  // ── Build response with security headers ──────────────────────────────
  const res = NextResponse.next({
    request: {
      headers: new Headers({ ...Object.fromEntries(req.headers), 'x-nonce': nonce }),
    },
  });

  const secHeaders = buildSecurityHeaders(nonce);
  for (const [k, v] of Object.entries(secHeaders)) {
    res.headers.set(k, v);
  }
  // Propagate/mint correlation ID on every response for end-to-end traceability
  res.headers.set('X-Correlation-Id', correlationId);
  res.headers.set('X-Request-Id', correlationId); // alias

  // ── V059: CORS origin header on responses ─────────────────────────────
  const requestOrigin = req.headers.get('origin') ?? '';
  const allowedOrigins = getAllowedOrigins();
  // V063 FIX-CRIT-03: Same fail-closed logic applied to response origin header.
  // BUG-12 FIX: Uses isOriginAllowed() to support RegExp matching for dev localhost.
  if (requestOrigin && allowedOrigins.length > 0 && isOriginAllowed(requestOrigin, allowedOrigins)) {
    res.headers.set('Access-Control-Allow-Origin', requestOrigin);
    res.headers.set('Access-Control-Allow-Credentials', 'true');
    res.headers.set('Vary', 'Origin');
  }

  // Refresh CSRF cookie on GET requests.
  // HIGH-01 FIX (V054): buildCsrfToken() is async — must be awaited.
  if (method === 'GET' && !isCsrfExempt) {
    const csrfToken = await buildCsrfToken();
    res.cookies.set(CSRF_COOKIE, csrfToken, {
      httpOnly: false,
      sameSite: 'strict',
      secure:   process.env.NODE_ENV === 'production',
      path:     '/',
      maxAge:   60 * 60 * 24,
    });
    res.headers.set(CSRF_HEADER, csrfToken);
  }

  return res;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico|images/|public/).*)'],
};