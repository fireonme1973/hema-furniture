/**
 * __tests__/unit/v094-bug-fixes.test.ts
 *
 * Unit / source-scan tests covering all ten bug fixes in v0.94.0.
 * Tests that require real DB / Redis / network calls are mocked with Jest.
 */

import * as fs   from 'fs';
import * as path from 'path';

// ─── Source snapshots (static analysis) ──────────────────────────────────────

const AUTH_SRC     = fs.readFileSync(path.resolve(__dirname, '../../src/lib/auth.ts'), 'utf-8');
const MW_SRC       = fs.readFileSync(path.resolve(__dirname, '../../src/middleware.ts'), 'utf-8');
const QUEUE_SRC    = fs.readFileSync(path.resolve(__dirname, '../../src/lib/queue.ts'), 'utf-8');
const REVIEWS_SRC  = fs.readFileSync(path.resolve(__dirname, '../../src/app/api/v1/reviews/route.ts'), 'utf-8');
const CALLBACK_SRC = fs.readFileSync(path.resolve(__dirname, '../../src/app/api/paymob/callback/route.ts'), 'utf-8');
const REFUND_SRC   = fs.readFileSync(path.resolve(__dirname, '../../src/app/api/v1/orders/[id]/refund/route.ts'), 'utf-8');
const CRON_SRC     = fs.readFileSync(path.resolve(__dirname, '../../src/app/api/cron/cleanup/route.ts'), 'utf-8');
const WISHLIST_SRC = fs.readFileSync(path.resolve(__dirname, '../../src/app/api/v1/users/wishlist/route.ts'), 'utf-8');
const ENV_SRC      = fs.readFileSync(path.resolve(__dirname, '../../src/lib/env/index.ts'), 'utf-8');
const CB_SRC       = fs.readFileSync(path.resolve(__dirname, '../../src/lib/circuit-breaker/index.ts'), 'utf-8');

// ─── BUG-01: SameSite=Lax for Paymob 3DS ────────────────────────────────────

describe('BUG-01 — NextAuth session cookies use sameSite: lax', () => {
  it('sessionToken cookie is lax', () => {
    // The fix replaces all three strict settings with lax
    // There should be no sameSite: 'strict' for session/callback/csrf token cookies
    // (the CSRF double-submit cookie set in middleware remains strict — different section)
    expect(AUTH_SRC).toContain("sameSite: 'lax'");
  });

  it('does NOT set sameSite strict on any NextAuth session cookie', () => {
    // Extract only the cookies config block to avoid false-positives from comments
    const cookiesBlock = AUTH_SRC.slice(AUTH_SRC.indexOf('cookies: {'), AUTH_SRC.indexOf('secret:'));
    expect(cookiesBlock).not.toContain("sameSite: 'strict'");
  });

  it('all three cookie definitions use lax', () => {
    const cookiesBlock = AUTH_SRC.slice(AUTH_SRC.indexOf('cookies: {'), AUTH_SRC.indexOf('secret:'));
    const laxCount = (cookiesBlock.match(/sameSite: 'lax'/g) ?? []).length;
    expect(laxCount).toBe(3);
  });

  it('has a comment explaining the Paymob 3DS redirect flow justification', () => {
    expect(AUTH_SRC).toMatch(/3DS|3D.Secure|paymob.*redirect|redirect.*paymob/i);
  });
});

// ─── BUG-02: CSP frame-src + frame-ancestors ────────────────────────────────

describe('BUG-02 — CSP includes Paymob frame-src and frame-ancestors', () => {
  it('CSP frame-src allows accept.paymob.com', () => {
    expect(MW_SRC).toContain('frame-src https://accept.paymob.com');
  });

  it('CSP includes frame-ancestors self (clickjacking prevention)', () => {
    expect(MW_SRC).toContain("frame-ancestors 'self'");
  });
});

// ─── BUG-03: pv-check structured error + Redis cache ────────────────────────

describe('BUG-03 — pv-check uses Sentry and Redis short-circuit cache', () => {
  it('forwards errors to Sentry instead of bare console.warn', () => {
    expect(MW_SRC).toContain('Sentry.captureException');
    expect(MW_SRC).toContain("component: 'middleware-pv-check'");
  });

  it('does not use bare console.warn for pv-check failures', () => {
    // The old line was: console.warn('[middleware] pv check: internal fetch failed')
    expect(MW_SRC).not.toContain("console.warn('[middleware] pv check");
  });

  it('caches valid pv results in Redis with 30 s TTL', () => {
    expect(MW_SRC).toMatch(/redis.*set.*pv:|pv:.*redis.*set/i);
    expect(MW_SRC).toContain("'EX', 30");
  });

  it('reads pv result from Redis cache before HTTP fetch', () => {
    expect(MW_SRC).toMatch(/redis.*get.*pv:|cached.*pv/i);
  });

  it('skips the pv-check when x-pv-checked header is present', () => {
    expect(MW_SRC).toContain('x-pv-checked');
  });
});

// ─── BUG-04: Redis-backed retry queue ────────────────────────────────────────

describe('BUG-04 — email retry queue persists to Redis when QStash absent', () => {
  it('defines the Redis retry sorted-set key', () => {
    expect(QUEUE_SRC).toContain('hema:email:retry');
  });

  it('defines the dead-letter sorted-set key', () => {
    expect(QUEUE_SRC).toContain('hema:email:dlq');
  });

  it('uses ZADD to persist retry jobs', () => {
    expect(QUEUE_SRC).toContain('redis.zadd');
  });

  it('reads due jobs with ZRANGEBYSCORE', () => {
    expect(QUEUE_SRC).toContain('zrangebyscore');
  });

  it('removes processed jobs with ZREM', () => {
    expect(QUEUE_SRC).toContain('redis.zrem');
  });

  it('moves exhausted jobs to DLQ instead of silently dropping', () => {
    expect(QUEUE_SRC).toContain('REDIS_DLQ_KEY');
    // DLQ path uses zadd, not just a log + discard
    const dlqSection = QUEUE_SRC.slice(QUEUE_SRC.indexOf('REDIS_DLQ_KEY'));
    expect(dlqSection).toMatch(/zadd.*dlq|dlq.*zadd/i);
  });

  it('falls back to in-memory queue when Redis is also unavailable', () => {
    // The in-memory _queue array must still exist as a last-resort fallback
    expect(QUEUE_SRC).toContain('const _queue: RetryEntry[]');
  });
});

// ─── BUG-05: Rating aggregation only on approval ────────────────────────────

describe('BUG-05 — product rating not recalculated on unapproved review POST', () => {
  it('POST handler does not run aggregation pipeline immediately', () => {
    // Find the POST handler body (between export const POST and the closing rate-limit comment)
    const postStart = REVIEWS_SRC.indexOf('export const POST');
    const postSection = REVIEWS_SRC.slice(postStart);
    // $avg/$group must not appear as actual code (only allowed in comments)
    // Strip single-line comments then check for $avg / $group
    const codeOnly = postSection.replace(/\/\/[^\n]*/g, '');
    expect(codeOnly).not.toContain('$avg');
    expect(codeOnly).not.toContain('$group');
  });

  it('admin PATCH route still runs aggregation on approval', () => {
    const adminSrc = fs.readFileSync(
      path.resolve(__dirname, '../../src/app/api/v1/admin/reviews/[id]/route.ts'),
      'utf-8',
    );
    expect(adminSrc).toContain('$avg');
    expect(adminSrc).toContain('avgRating');
  });

  it('POST handler returns 201 without triggering Product update', () => {
    const postSection = REVIEWS_SRC.slice(REVIEWS_SRC.indexOf('export const POST'));
    // Product.findByIdAndUpdate should not appear in the POST handler
    expect(postSection).not.toContain('Product.findByIdAndUpdate');
  });
});

// ─── BUG-06: Paymob IP ranges ────────────────────────────────────────────────

describe('BUG-06 — PAYMOB_ALLOWED_IPS required in production', () => {
  it('callback route throws in production when PAYMOB_ALLOWED_IPS is absent', () => {
    expect(CALLBACK_SRC).toContain("throw new Error");
    expect(CALLBACK_SRC).toContain('PAYMOB_ALLOWED_IPS');
    expect(CALLBACK_SRC).toMatch(/production.*throw|throw.*production/i);
  });

  it('env schema makes PAYMOB_ALLOWED_IPS required in production', () => {
    expect(ENV_SRC).toMatch(/PAYMOB_ALLOWED_IPS.*production|production.*PAYMOB_ALLOWED_IPS/);
    expect(ENV_SRC).toContain('PAYMOB_ALLOWED_IPS is REQUIRED in production');
  });

  it('isPaymobIp calls getPaymobAllowedRanges (no stale reference in code)', () => {
    // Strip single-line comments then verify the undefined function is not called
    const codeOnly = CALLBACK_SRC.replace(/\/\/[^\n]*/g, '');
    expect(codeOnly).not.toContain('getPaymobAllowedIPs()');
    expect(codeOnly).toContain('getPaymobAllowedRanges()');
  });
});

// ─── BUG-07: Refund idempotency ──────────────────────────────────────────────

describe('BUG-07 — refund endpoint is idempotent via atomic status update', () => {
  it('uses findOneAndUpdate with paymentStatus: paid condition', () => {
    expect(REFUND_SRC).toContain("paymentStatus: 'paid'");
    expect(REFUND_SRC).toContain('findOneAndUpdate');
  });

  it('sets paymentStatus to refund_pending atomically before calling Paymob', () => {
    expect(REFUND_SRC).toContain("paymentStatus: 'refund_pending'");
  });

  it('returns 409 when refund already initiated', () => {
    expect(REFUND_SRC).toContain("'Refund already initiated for this order', 409");
  });

  it('reverts to paid when Paymob call fails', () => {
    expect(REFUND_SRC).toContain("paymentStatus: 'paid'");
    // Should appear in catch/error blocks — count occurrences (initial claim + reverts)
    const paidReverts = (REFUND_SRC.match(/paymentStatus.*'paid'/g) ?? []).length;
    expect(paidReverts).toBeGreaterThanOrEqual(2); // at least the condition + one revert
  });

  it('sets paymentStatus to refunded on success', () => {
    expect(REFUND_SRC).toContain("paymentStatus:  'refunded'");
  });
});

// ─── BUG-08: Cron endpoint IP allowlisting ───────────────────────────────────

describe('BUG-08 — cron endpoint has IP allowlisting and vercel.json', () => {
  it('vercel.json exists at project root', () => {
    const vercelJsonPath = path.resolve(__dirname, '../../vercel.json');
    expect(fs.existsSync(vercelJsonPath)).toBe(true);
    const json = JSON.parse(fs.readFileSync(vercelJsonPath, 'utf-8')) as { crons?: Array<{ path: string; schedule: string }> };
    expect(json.crons).toBeDefined();
    expect(json.crons?.some(c => c.path === '/api/cron/cleanup')).toBe(true);
  });

  it('cron route reads VERCEL_CRON_IPS env var for allowed ranges', () => {
    expect(CRON_SRC).toContain('VERCEL_CRON_IPS');
  });

  it('isAuthorized performs an IP check in production mode', () => {
    expect(CRON_SRC).toContain("process.env.NODE_ENV === 'production'");
    // IP check must happen inside isAuthorized (not just as a log)
    expect(CRON_SRC).toContain('_isIpInCidr');
  });

  it('rejects request when IP cannot be determined in production', () => {
    expect(CRON_SRC).toContain('Cannot determine caller IP');
  });

  it('still validates Bearer token with timingSafeEqual', () => {
    expect(CRON_SRC).toContain('timingSafeEqual');
    expect(CRON_SRC).toContain('CRON_SECRET');
  });
});

// ─── BUG-09: Wishlist atomic toggle ──────────────────────────────────────────

describe('BUG-09 — wishlist toggle uses a single aggregation pipeline update', () => {
  it('uses an aggregation pipeline array in findOneAndUpdate', () => {
    // Pipeline update syntax: second arg is an array
    expect(WISHLIST_SRC).toContain('$cond');
    expect(WISHLIST_SRC).toContain('$concatArrays');
    expect(WISHLIST_SRC).toContain('$filter');
  });

  it('does not perform a second findOneAndUpdate call (no $pull operation)', () => {
    // The old implementation had a second findOneAndUpdate with a $pull operator.
    // The new implementation has only one findOneAndUpdate call.
    // Count findOneAndUpdate calls in the POST handler body
    const postSection = WISHLIST_SRC.slice(WISHLIST_SRC.indexOf('export const POST'));
    const callCount = (postSection.match(/findOneAndUpdate/g) ?? []).length;
    expect(callCount).toBe(1);
  });

  it('does not compare wishlist array lengths to determine add vs remove', () => {
    // Old code did: if (pulled.wishlist.length < addRes.wishlist.length)
    // The new code uses .some() with .equals() — no length comparison
    const postSection = WISHLIST_SRC.slice(WISHLIST_SRC.indexOf('export const POST'));
    expect(postSection).not.toContain('.length <');
    expect(postSection).not.toContain('< addRes.wishlist');
  }),

  it('determines added flag by checking result wishlist membership', () => {
    expect(WISHLIST_SRC).toContain('.equals(productOid)');
  });

  it('returns wishlist and added flag', () => {
    expect(WISHLIST_SRC).toContain('added');
    expect(WISHLIST_SRC).toContain('wishlist');
  });
});

// ─── BUG-10: Circuit breaker Redis-backed state ───────────────────────────────

describe('BUG-10 — circuit breaker state is backed by Redis', () => {
  it('reads circuit state from Redis before running the guarded function', () => {
    expect(CB_SRC).toContain('readRedisState');
  });

  it('writes circuit state to Redis when state changes', () => {
    expect(CB_SRC).toContain('writeRedisState');
  });

  it('uses namespaced Redis keys for state, failures, and nextAttempt', () => {
    expect(CB_SRC).toContain('circuit:');
    expect(CB_SRC).toContain(':state');
    expect(CB_SRC).toContain(':failures');
  });

  it('falls back to in-memory when Redis is unavailable', () => {
    // readRedisState returns null on error and the caller uses in-memory stats
    expect(CB_SRC).toContain('return null; // non-critical — fall back to in-memory');
  });
});

// ─── Integration: enqueueEmail Redis retry (BUG-04) ─────────────────────────

describe('BUG-04 — enqueueEmail: Redis retry queue integration (mocked)', () => {
  const mockZadd  = jest.fn().mockResolvedValue(1);
  const mockGet   = jest.fn();
  const mockRedis = { zadd: mockZadd, get: mockGet, status: 'ready' };

  beforeEach(() => {
    jest.resetModules();
    jest.mock('@/lib/redis', () => ({ getRedis: jest.fn().mockResolvedValue(mockRedis) }));
    jest.mock('@/lib/email', () => ({
      sendWelcomeEmail:       jest.fn().mockRejectedValue(new Error('SMTP down')),
      sendOrderConfirmation:  jest.fn(),
      sendVerificationEmail:  jest.fn(),
      sendPasswordReset:      jest.fn(),
      sendPaymentFailedEmail: jest.fn(),
      sendAdminPaymentAlert:  jest.fn(),
      sendRefundEmail:        jest.fn(),
    }));
    jest.mock('@/lib/logger', () => ({ logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() } }));
    delete process.env.QSTASH_TOKEN;
    mockZadd.mockClear();
  });

  it('persists retry job to Redis sorted set when direct send fails', async () => {
    const { enqueueEmail } = await import('@/lib/queue');
    await enqueueEmail({ type: 'welcome', name: 'Test', email: 't@t.com' });
    // scheduleRetry is called with attempt=0 — it must ZADD to the Redis sorted set
    // Allow a tick for async scheduleRetry to execute
    await new Promise(r => setTimeout(r, 10));
    expect(mockZadd).toHaveBeenCalledWith(
      'hema:email:retry',
      expect.any(Number),
      expect.stringContaining('"type":"welcome"'),
    );
  });
});
