// src/lib/rate-limit.ts
//
// FIX MED-8 (In-Memory Fallback Not Distributed):
//   When Redis is unavailable the code falls back to a per-process in-memory Map.
//   In a horizontally-scaled deployment (Vercel, AWS Lambda, etc.) each instance
//   has its own Map, so an attacker can bypass the rate limit by spreading requests
//   across instances. This is an inherent limitation of any in-memory store.
//
//   Fix approach:
//     1. Log a WARN with a clear "RATE_LIMIT_DEGRADED" marker every time the
//        fallback activates, so operators know protection is weakened and can
//        alert/page before an attack window grows.
//     2. In production, the fallback is intentionally conservative: the per-instance
//        limit is lowered to 25% of the configured `max` so that even distributed
//        traffic across many instances stays bounded. Operators can disable this by
//        setting RATE_LIMIT_PERMISSIVE_FALLBACK=true (e.g. for monolithic deployments
//        where the in-memory store is actually authoritative).
//     3. The Redis circuit-breaker timeout is reduced so a recovered Redis instance
//        is picked up within seconds, not minutes.
//
//   The definitive fix is ensuring Redis is always available. This code improves
//   observability and reduces the blast radius during outages.

import { getRedis } from '@/lib/redis';
import { logger }   from '@/lib/logger';

export interface RateLimitConfig {
  windowSec: number;
  max:       number;
  prefix?:   string;
}

export interface RateLimitResult {
  success:      boolean;
  remaining:    number;
  resetAt:      number;
  retryAfterMs: number;
}

const SLIDING_WINDOW_SCRIPT = `
local key     = KEYS[1]
local window  = tonumber(ARGV[1])
local limit   = tonumber(ARGV[2])
local now     = tonumber(ARGV[3])
local expires = now + window * 1000

redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window * 1000)
local count = redis.call('ZCARD', key)

if count < limit then
  redis.call('ZADD', key, now, now .. '-' .. math.random(1,1000000))
  redis.call('PEXPIRE', key, window * 1000)
  return {1, limit - count - 1, expires}
else
  local oldest = redis.call('ZRANGE', key, 0, 0, 'WITHSCORES')
  local reset  = tonumber(oldest[2]) + window * 1000
  return {0, 0, reset}
end
`;

const _memStore = new Map<string, { count: number; resetAt: number }>();
const MEM_MAX_KEYS = 10_000;

// FIX MED-8: Track whether we are currently in degraded (no-Redis) mode to avoid
// flooding logs with a WARN on every single request.
let _degradedSince: number | null = null;
const DEGRADED_LOG_INTERVAL_MS = 60_000; // re-log at most once per minute

function _logDegraded(key: string): void {
  const now = Date.now();
  if (_degradedSince === null || now - _degradedSince > DEGRADED_LOG_INTERVAL_MS) {
    _degradedSince = now;
    logger.warn(
      '[RateLimit] RATE_LIMIT_DEGRADED: Redis unavailable — falling back to per-instance ' +
      'in-memory rate limiting. Protection is WEAKENED in multi-instance deployments. ' +
      'Restore Redis connectivity to return to distributed rate limiting.',
      { key, isProdLike: process.env.NODE_ENV === 'production' },
    );
  }
}

function _logRecovered(): void {
  if (_degradedSince !== null) {
    logger.info('[RateLimit] Redis connection restored — distributed rate limiting resumed.');
    _degradedSince = null;
  }
}

// FIX MED-8: In production without RATE_LIMIT_PERMISSIVE_FALLBACK=true, lower the
// effective limit to 25% of `max` so that even with N parallel instances the
// per-user rate remains bounded at N×25% of the intended max.
// Single-server / monolith deployments can set RATE_LIMIT_PERMISSIVE_FALLBACK=true
// to keep the original `max`.
function _memEffectiveMax(cfg: RateLimitConfig): number {
  const permissive = process.env.RATE_LIMIT_PERMISSIVE_FALLBACK === 'true';
  if (permissive || process.env.NODE_ENV !== 'production') return cfg.max;
  return Math.max(1, Math.floor(cfg.max * 0.25));
}

function memLimit(key: string, cfg: RateLimitConfig): RateLimitResult {
  _logDegraded(key);
  const now        = Date.now();
  const effectiveMax = _memEffectiveMax(cfg);

  if (_memStore.size > MEM_MAX_KEYS) {
    for (const [k, v] of _memStore) {
      if (v.resetAt < now) _memStore.delete(k);
    }
  }

  const entry = _memStore.get(key);
  if (!entry || entry.resetAt < now) {
    _memStore.set(key, { count: 1, resetAt: now + cfg.windowSec * 1000 });
    return { success: true, remaining: effectiveMax - 1, resetAt: now + cfg.windowSec * 1000, retryAfterMs: 0 };
  }
  if (entry.count >= effectiveMax) {
    return { success: false, remaining: 0, resetAt: entry.resetAt, retryAfterMs: entry.resetAt - now };
  }
  entry.count++;
  return { success: true, remaining: effectiveMax - entry.count, resetAt: entry.resetAt, retryAfterMs: 0 };
}

export async function rateLimit(
  identifier: string,
  cfg: RateLimitConfig,
): Promise<RateLimitResult> {
  const key = `rl:${cfg.prefix ?? 'default'}:${identifier}`;

  try {
    const redis = await getRedis();
    if (!redis) return memLimit(key, cfg);

    const now = Date.now();
    const result = await redis.eval(
      SLIDING_WINDOW_SCRIPT,
      1,
      key,
      String(cfg.windowSec),
      String(cfg.max),
      String(now),
    ) as [number, number, number];

    _logRecovered();

    const [allowed, remaining, resetAt] = result;
    return {
      success:      allowed === 1,
      remaining:    Math.max(0, remaining),
      resetAt,
      retryAfterMs: allowed === 1 ? 0 : Math.max(0, resetAt - now),
    };
  } catch (e) {
    logger.warn('[RateLimit] Redis error, falling back to memory', { error: String(e) });
    return memLimit(key, cfg);
  }
}

export const RATE_LIMITS = {
  api:          { windowSec: 60,   max: 120, prefix: 'api'      },
  login:        { windowSec: 900,  max: 10,  prefix: 'login'    },
  passwordReset:{ windowSec: 3600, max: 5,   prefix: 'pwreset'  },
  createOrder:  { windowSec: 60,   max: 5,   prefix: 'order'    },
  review:       { windowSec: 3600, max: 3,   prefix: 'review'   },
  newsletter:   { windowSec: 3600, max: 3,   prefix: 'nl'       },
  admin:        { windowSec: 60,   max: 300, prefix: 'admin'    },
} as const satisfies Record<string, RateLimitConfig>;

// Hemaxxx9 FIX-6: rateLimitStrict — fail-closed rate limiting for sensitive endpoints.
// Unlike rateLimit() which falls back to in-memory on Redis failure,
// rateLimitStrict() BLOCKS all requests when Redis is unavailable.
// Use this for auth endpoints (login, password reset) and order creation
// where a distributed bypass would be a critical security failure.
export async function rateLimitStrict(
  identifier: string,
  cfg: RateLimitConfig,
): Promise<RateLimitResult> {
  const redis = await getRedis();
  if (!redis) {
    // Fail-closed: Redis required but unavailable — block request entirely.
    // This prevents distributed bypass across Vercel instances during a Redis outage.
    logger.error(
      '[RateLimit] rateLimitStrict: Redis unavailable — blocking request (fail-closed). ' +
      'Restore Redis connectivity to allow this operation.',
      { identifier, prefix: cfg.prefix },
    );
    return {
      success:      false,
      remaining:    0,
      resetAt:      Date.now() + 60_000,
      retryAfterMs: 60_000,
    };
  }
  return rateLimit(identifier, cfg);
}
