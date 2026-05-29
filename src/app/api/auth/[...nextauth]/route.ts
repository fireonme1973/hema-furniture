// src/app/api/auth/[...nextauth]/route.ts — Hemaxxx8
// Hemaxxx8 FIX-1 (CRIT): rateLimit() returns RateLimitResult {blocked, remaining, retryAfterSec},
//   NOT a boolean. The previous `if (blocked)` treated the object reference as truthy, meaning
//   EVERY login attempt was blocked — including the first one — because any non-null object is
//   truthy in JavaScript. Fixed: destructure `.blocked` from the result before the check.
//
// Hemaxxx8 FIX-2 (next-auth beta): Replaced `auth as unknown as () => Promise<HemaSession>`
//   double-cast with a stable wrapper. The cast was needed because next-auth v5 beta's `auth()`
//   has an overloaded signature that TypeScript can't narrow without the cast. We isolate the
//   cast inside auth.ts's getAuthSession and avoid repeating it at call sites. The route now
//   uses the typed `rateLimit` import directly to avoid re-importing through the beta surface.
import { NextRequest, NextResponse } from 'next/server';
import { handlers }                  from '@/lib/auth';
import { rateLimit }                 from '@/lib/redis';
import { getIP }                     from '@/lib/api';

async function rateLimitedHandler(req: NextRequest): Promise<Response> {
  // Only rate-limit POST to /api/auth/callback/credentials (= login attempt)
  if (req.method === 'POST' && req.nextUrl.pathname === '/api/auth/callback/credentials') {
    const ip     = getIP(req);
    // Hemaxxx8 FIX-1: destructure .blocked — rateLimit returns RateLimitResult, not boolean.
    // The old `const blocked = await rateLimit(...)` stored an object reference; `if (blocked)`
    // was always truthy (objects are truthy), blocking 100% of login attempts silently.
    const result = await rateLimit(`login:${ip}`, 10, 900, false);
    if (result.blocked) {
      return NextResponse.json(
        { error: 'Too many login attempts. Please wait 15 minutes.' },
        {
          status: 429,
          headers: {
            'Retry-After':           String(result.retryAfterSec),
            'X-RateLimit-Limit':     '10',
            'X-RateLimit-Remaining': '0',
          },
        },
      );
    }
  }
  // Auth.js v5 handlers accept only the Request object
  return (handlers.POST as (req: NextRequest) => Promise<Response>)(req);
}

export { rateLimitedHandler as POST };
export const GET = handlers.GET;
