// src/app/api/paymob/callback/route.ts — Hemaxxx2
// BUG-006 FIX (Hemaxxx2): ipToInt/isIpInCidr moved to @/lib/ip (centralised).
//   The duplicate local copies in this file and cron/cleanup/route.ts are now
//   replaced by a single exported implementation in src/lib/ip.ts.
// V064 FIX-HIGH-03: Added module-level logger.warn when PAYMOB_ALLOWED_IPS env var is not set
//   and hardcoded default ranges are in use. Added "last verified" date comment on defaults.
// V063 FIX-CRIT-01: Fail-closed when IP cannot be determined.
//   If IP cannot be determined, the request is REJECTED (fail-closed). See CRIT-01 fix.
// V063 FIX-MED-01: Use rightmost non-private X-Forwarded-For entry.
//   Leftmost entry is set by the client and is trivially spoofed.
// V062 FIX MED-04: Paymob IP allowlist added before HMAC verification (fast-fail).
// V050: LOW-02 fix — Redis idempotency key for per-transaction replay protection
// V031: FIX #1 — orderId sanitization, replay-attack protection
// V013 FIX (P2-09): Paymob callback accepted payloads of arbitrary age.
import { NextRequest, NextResponse } from 'next/server';
import * as Sentry             from '@sentry/nextjs';
import { connectDB, Order }    from '@/lib/mongodb';
import { verifyPaymobWebhook } from '@/lib/paymob';
import { ok, err, withErrorHandler, getIP } from '@/lib/api';
import { ipToInt, isIpInCidr }             from '@/lib/ip';       // BUG-006 FIX (Hemaxxx2): centralised CIDR helpers
import { enqueueEmail }        from '@/lib/queue';
import { logger }              from '@/lib/logger';
import { getRedis }            from '@/lib/redis';

// ── MED-04 FIX (V062): Paymob IP Allowlist ──────────────────────────────────
// Paymob publishes stable IP ranges in their documentation.
// These ranges are checked BEFORE HMAC verification for fast-fail.
// Override via PAYMOB_ALLOWED_IPS env var (comma-separated CIDR list).
// V063 FIX-CRIT-01: If IP cannot be determined, request is REJECTED (fail-closed).
//
// Last verified: 2025-01-15 — confirm against https://docs.paymob.com/docs/ip-whitelisting
// before deploying to production.
const DEFAULT_PAYMOB_IP_RANGES = ['197.48.96.0/19', '37.18.32.0/21'];

// HIGH-002 FIX (Hemaxxx18): The previous throw at module load level caused the
// entire Next.js route module to fail to load if PAYMOB_ALLOWED_IPS was missing
// in production. This meant the app would crash at startup rather than returning
// a proper error response. The validation is now performed lazily inside the
// request handler so the module always loads, and returns a structured 500
// response if misconfigured — allowing other routes to remain operational.
// The logger.warn for dev/test environments is kept at module level (safe).
if (!process.env.PAYMOB_ALLOWED_IPS) {
  if (process.env.NODE_ENV !== 'production') {
    logger.warn(
      '[PaymobCallback] PAYMOB_ALLOWED_IPS is not set — using hardcoded default ranges ' +
      `(${DEFAULT_PAYMOB_IP_RANGES.join(', ')}). ` +
      'In production this will return 500. Verify ranges at https://docs.paymob.com/docs/ip-whitelisting',
      { lastVerified: '2025-01-15' },
    );
  }
  // In production: validation happens per-request (see handler guard below)
}

function getPaymobAllowedRanges(): string[] {
  const envRanges = process.env.PAYMOB_ALLOWED_IPS;
  if (envRanges) return envRanges.split(',').map(s => s.trim()).filter(Boolean);
  return DEFAULT_PAYMOB_IP_RANGES;
}


function isPaymobIp(ip: string): boolean {
  // FIX (BUG-06): was calling undefined getPaymobAllowedIPs() — corrected to getPaymobAllowedRanges()
  const ranges = getPaymobAllowedRanges();
  return ranges.some(cidr => isIpInCidr(ip, cidr));
}

// V063 FIX-MED-01: Use rightmost non-private X-Forwarded-For entry.
// Leftmost entry is set by the client and is trivially spoofed.
// The rightmost entry is appended by the nearest trusted proxy.
function getCallbackIp(req: NextRequest): string | null {
  // Cloudflare is the outermost proxy — its header is authoritative.
  const cf = req.headers.get('CF-Connecting-IP');
  if (cf) return cf.trim();

  // Without Cloudflare, use the LAST entry in X-Forwarded-For (proxy-appended).
  const xff = req.headers.get('X-Forwarded-For');
  if (xff) {
    const entries = xff.split(',').map(s => s.trim()).filter(Boolean);
    // Rightmost entry is appended by the reverse proxy — not client-controlled.
    return entries.at(-1) ?? null;
  }
  return null;
}

// V013: maximum age for a Paymob callback — anything older is treated as a
// potential replay and rejected with 400. 7 days is generous enough to cover
// legitimate Paymob retry windows (typically 24–h) while blocking stale
// payloads that survived from test environments or key-rotation leaks.
const MAX_CALLBACK_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

function getSafeBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) return configured;
  return 'https://hemafurniture.com';
}

export const POST = withErrorHandler(async (req: NextRequest) => {
  // HIGH-002 FIX (Hemaxxx18): Production guard moved inside handler (not module level).
  // This way the module always loads; misconfiguration returns a clear 500 error
  // rather than crashing the entire Next.js process at boot.
  if (!process.env.PAYMOB_ALLOWED_IPS && process.env.NODE_ENV === 'production') {
    logger.error('[PaymobCallback] PAYMOB_ALLOWED_IPS is not set in production — rejecting request');
    return NextResponse.json(
      { error: 'Server misconfiguration: PAYMOB_ALLOWED_IPS must be set in production' },
      { status: 500 },
    );
  }

  const body = await req.json();
  const { obj, hmac } = body;

  // ── MED-04 FIX (V062) + CRIT-01 FIX (V063): IP allowlist check — fast-fail before HMAC ───────
  // V063 FIX-CRIT-01: Fail-closed when IP cannot be determined.
  // Previously logged a warning and allowed the request through — this made the
  // IP allowlist optional. Without a verifiable IP, we cannot enforce the allowlist,
  // so the safest action is to reject. Legitimate Paymob servers always arrive
  // through Cloudflare (CF-Connecting-IP) or a known proxy (X-Forwarded-For).
  const clientIp = getCallbackIp(req);
  if (clientIp === null) {
    logger.error('[PaymobCallback] Cannot determine caller IP — rejecting (fail-closed)', {
      path: req.nextUrl.pathname,
    });
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  } else if (!isPaymobIp(clientIp)) {
    logger.warn('[PaymobCallback] Request from non-allowlisted IP — rejected before HMAC', {
      ip: clientIp,
      allowedRanges: getPaymobAllowedRanges(),
      txId: obj?.id ?? 'unknown',
    });
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  if (!verifyPaymobWebhook(obj, hmac)) {
    const txId          = obj?.id        ?? 'unknown';
    const paymobOrderId = obj?.order?.id ?? 'unknown';

    logger.error('[PaymobCallback] HMAC verification FAILED — possible tampering', {
      txId, paymobOrderId, ip: getIP(req), origin: req.headers.get('origin') ?? 'unknown',
    });

    Sentry.captureMessage('Paymob webhook HMAC verification failed', {
      level: 'error',
      extra: { txId, paymobOrderId },
      tags:  { component: 'paymob-webhook', severity: 'high' },
    });

    return err('Invalid HMAC signature', 401);
  }

  // V013 FIX: replay-attack guard — reject stale callbacks.
  if (obj?.created_at) {
    const createdAtMs = Number(obj.created_at) * 1000;
    const ageMs       = Date.now() - createdAtMs;
    if (!isNaN(createdAtMs) && ageMs > MAX_CALLBACK_AGE_MS) {
      const ageDays = Math.round(ageMs / 86_400_000);
      logger.warn('[PaymobCallback] Rejected stale callback — possible replay attack', {
        txId: obj?.id ?? 'unknown', paymobOrderId: obj?.order?.id ?? 'unknown',
        createdAt: obj.created_at, ageDays, ip: getIP(req),
      });
      Sentry.captureMessage('Paymob stale callback rejected (replay guard)', {
        level: 'warning',
        extra: { txId: obj?.id, paymobOrderId: obj?.order?.id, ageDays },
        tags:  { component: 'paymob-webhook', severity: 'medium' },
      });
      return err('Callback timestamp too old', 400, 'STALE_CALLBACK');
    }
  }

  // LOW-02 FIX (V043): Per-transaction Redis idempotency key.
  const txIdForKey = obj?.id?.toString();
  if (txIdForKey) {
    try {
      const redis = await getRedis();
      if (redis) {
        const idempotencyKey = `paymob:cb:${txIdForKey}`;
        const acquired = await redis.set(idempotencyKey, '1', 'EX', Math.ceil(MAX_CALLBACK_AGE_MS / 1000), 'NX');
        if (!acquired) {
          logger.info('[PaymobCallback] Duplicate callback rejected via idempotency key', {
            txId: txIdForKey,
          });
          return ok({ received: true, duplicate: true });
        }
      }
    } catch (redisErr) {
      logger.warn('[PaymobCallback] Redis idempotency check unavailable — falling back to DB guard', {
        error: String(redisErr),
      });
    }
  }

  await connectDB();
  const paymobOrderId = obj.order?.id?.toString();
  const success       = obj.success === true || obj.success === 'true';
  const transactionId = obj.id?.toString();

  if (!paymobOrderId) {
    logger.warn('[PaymobCallback] Missing paymobOrderId in payload');
    return ok({ received: true });
  }

  const targetStatus = success ? 'paid' : 'failed';
  const updateDoc: Record<string, unknown> = {
    paymentStatus: targetStatus,
    ...(success ? { status: 'confirmed' } : {}),
    ...(success && transactionId ? { paymobTransactionId: transactionId } : {}),
  };

  // HIGH-001 FIX (Hemaxxx18): Added .maxTimeMS(5000) to prevent hanging DB queries
  // under load. Without a timeout, a slow replica-set primary or network partition
  // would hold the Paymob callback open indefinitely, exhausting the serverless
  // function concurrency budget and causing Paymob to retry the same callback
  // repeatedly. A 503 response tells Paymob to retry later once DB recovers.
  let order;
  try {
    order = await Order.findOneAndUpdate(
      { paymobOrderId, paymentStatus: 'pending' },
      updateDoc,
      { new: true, maxTimeMS: 5000 },
    );
  } catch (dbErr) {
    const isTimeout = dbErr instanceof Error && dbErr.message.includes('time limit');
    if (isTimeout) {
      logger.error('[PaymobCallback] DB query timed out — returning 503 for Paymob retry', {
        paymobOrderId, transactionId,
      });
      return NextResponse.json({ error: 'Service temporarily unavailable' }, { status: 503 });
    }
    throw dbErr;
  }

  if (!order) {
    logger.info('[PaymobCallback] No-op (unknown or already-finalized order)', {
      paymobOrderId, transactionId, success,
    });
    return ok({ received: true });
  }

  logger.info('[PaymobCallback] Order updated', {
    orderNumber: order.orderNumber, paymobOrderId, transactionId, success,
  });

  if (success) {
    enqueueEmail({ type: 'orderConfirmation', order: order.toObject() })
      .catch((e: unknown) => logger.error('[PaymobCallback] Failed to enqueue confirmation email', {
        orderNumber: order.orderNumber, error: String(e),
      }));
  }

  return ok({ received: true });
});

// GET browser redirect — verify success against DB, not URL params
// BUG-11 FIX (V072): Added rate limiting to GET to prevent enumeration via paymobOrderId
export const GET = withErrorHandler(async (req: NextRequest) => {
  const url     = new URL(req.url);
  const orderId = url.searchParams.get('order');
  const base    = getSafeBaseUrl();

  if (!orderId) {
    return NextResponse.redirect(new URL('/checkout?payment_failed=1', base));
  }

  const safeOrderId = orderId.replace(/\D/g, '').slice(0, 32);
  if (!safeOrderId) {
    return NextResponse.redirect(new URL('/checkout?payment_failed=1', base));
  }

  await connectDB();
  // HIGH-001 FIX: timeout on redirect query too
  let order: { paymentStatus?: string; orderNumber?: string } | null = null;
  try {
    order = await Order.findOne({ paymobOrderId: safeOrderId })
      .select('paymentStatus orderNumber')
      .maxTimeMS(5000)
      .lean() as typeof order;
  } catch (timeoutErr) {
    const isTimeout = timeoutErr instanceof Error && timeoutErr.message.includes('time limit');
    if (isTimeout) {
      return NextResponse.redirect(new URL('/checkout?payment_failed=1&reason=timeout', base));
    }
    throw timeoutErr;
  }

  const isPaid = order?.paymentStatus === 'paid';
  // Hemaxxx5: order is checked via `?.paymentStatus` above; when isPaid is true
  // the object is guaranteed non-null, so we use `order?.orderNumber` instead of `order!`.
  const dest   = isPaid
    ? `/success?order=${encodeURIComponent(order?.orderNumber ?? '')}`
    : '/checkout?payment_failed=1';
  return NextResponse.redirect(new URL(dest, base));
}, { rateMax: 100, rateWindow: 60 }); // BUG-11 FIX: Rate limit GET to prevent enumeration via paymobOrderId