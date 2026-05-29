// src/app/api/healthz/route.ts — HemaV017
//
// SEC-FIX: Reduced information disclosure to unauthenticated callers (Finding #18 — Informational)
//
// BEFORE (hemaxxx16): Unauthenticated requests in production received:
//   - status, timestamp, environment, mongodb/redis status strings
//   These fields, while individually minor, aid attacker reconnaissance:
//   • "environment": reveals NODE_ENV ("production" vs "staging")
//   • mongodb/redis "disconnected"/"unhealthy" leaks infra topology during outages
//
// AFTER (hemaxxx17): Unauthenticated requests receive only:
//   - status: "healthy" | "degraded" | "unhealthy"  (required for load-balancer probes)
//   - timestamp: ISO string (required for monitoring staleness checks)
//   All other fields are gated behind METRICS_SECRET bearer token.
//
// PRIVILEGED callers (METRICS_SECRET bearer): receive full verbose output as before.
//
// CRIT-002 FIX (V069 — carried forward): IP loopback bypass remains removed.
//   METRICS_SECRET is required unconditionally for verbose health data.

import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual }           from 'crypto';
import { getCircuitStatus }          from '@/lib/circuit-breaker';
import mongoose                       from 'mongoose';
import pkg                            from '../../../../package.json';

interface HealthStatus {
  status:       'healthy' | 'degraded' | 'unhealthy';
  timestamp:    string;
  // Fields below are only present for privileged callers:
  version?:     string;
  uptime?:      number;
  environment?: string;
  checks?: {
    mongodb:  { status: string; latencyMs?: number };
    redis:    { status: string; latencyMs?: number };
    circuits: Record<string, unknown>;
  };
}

/**
 * Only callers presenting the correct METRICS_SECRET Bearer token receive
 * verbose health data. No IP-based bypass — see CRIT-002 FIX (V069).
 */
function isPrivilegedHealthCaller(req: NextRequest): boolean {
  const auth   = req.headers.get('authorization');
  const secret = process.env.METRICS_SECRET;
  if (!secret || !auth) return false;
  const expected = `Bearer ${secret}`;
  if (auth.length !== expected.length) return false;
  try {
    return timingSafeEqual(
      Buffer.from(auth,     'utf8'),
      Buffer.from(expected, 'utf8'),
    );
  } catch { return false; }
}

export async function GET(req: NextRequest): Promise<NextResponse<HealthStatus>> {
  const isProd   = process.env.NODE_ENV === 'production';
  const verbose  = isPrivilegedHealthCaller(req);

  const checks: NonNullable<HealthStatus['checks']> = {
    mongodb:  { status: 'unchecked' },
    redis:    { status: 'unchecked' },
    // Redact circuit-breaker topology in production — leaks internal service names.
    circuits: isProd ? {} : getCircuitStatus(),
  };

  // MongoDB liveness check
  const mongoStart = Date.now();
  try {
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.db?.admin().ping();
      checks.mongodb = { status: 'healthy', latencyMs: Date.now() - mongoStart };
    } else {
      checks.mongodb = { status: 'disconnected' };
    }
  } catch {
    checks.mongodb = { status: 'unhealthy', latencyMs: Date.now() - mongoStart };
  }

  // Redis liveness check
  const redisStart = Date.now();
  try {
    const { getRedis } = await import('@/lib/redis');
    const redis = await getRedis();
    if (redis && redis.status === 'ready') {
      await redis.ping();
      checks.redis = { status: 'healthy', latencyMs: Date.now() - redisStart };
    } else {
      checks.redis = { status: process.env.REDIS_URL ? 'disconnected' : 'not_configured' };
    }
  } catch {
    checks.redis = { status: 'unhealthy', latencyMs: Date.now() - redisStart };
  }

  const hasUnhealthy  = checks.mongodb.status === 'unhealthy';
  const hasDegraded   = checks.mongodb.status === 'disconnected' || checks.redis.status === 'unhealthy';
  const openCircuits  = Object.values(checks.circuits)
    .filter((c: unknown) => (c as { state: string }).state === 'OPEN').length;

  const status: HealthStatus['status'] = hasUnhealthy
    ? 'unhealthy'
    : hasDegraded || openCircuits > 0
      ? 'degraded'
      : 'healthy';

  // SEC-FIX: Non-privileged responses expose only status + timestamp.
  // This is sufficient for load-balancer probes and uptime monitors,
  // while preventing unauthenticated reconnaissance of infra state.
  const body: HealthStatus = verbose
    ? {
        status,
        timestamp:   new Date().toISOString(),
        version:     pkg.version,
        uptime:      Math.round(process.uptime()),
        environment: process.env.NODE_ENV ?? 'unknown',
        checks,
      }
    : {
        status,
        timestamp: new Date().toISOString(),
        // environment, checks, version, uptime intentionally omitted for unauthenticated callers
      };

  return NextResponse.json(body, {
    status:  status === 'unhealthy' ? 503 : 200,
    headers: { 'Cache-Control': 'no-store' },
  });
}
