// src/lib/paymob.ts — HemaV055
// ARCH-03 FIX (V054): Paymob auth token cache moved from module-level variable to Redis.
// V055 FIXES: Circuit Breaker bypass for 4xx, 5xx Retry, HMAC Object safety, Error handling.
//
import crypto                      from 'crypto';
import { withCircuitBreaker, CircuitOpenError } from './circuit-breaker';
import { logger }                  from './logger';
import { alertPaymentFailed, alertCircuitOpen } from './alerts';
import { getSecret, getSecretSync } from './secrets';
import { getRedis }                from './redis';

const CB_NAME           = 'paymob';
const BASE_URL          = 'https://accept.paymob.com/api';
const TIMEOUT           = 15_000;
const MAX_RETRY         = 2;
const REDIS_TOKEN_KEY   = 'paymob:auth:token';
const TOKEN_TTL_S       = 3300; 

let _localTokenCache: { token: string; expiresAt: number } | null = null;

// ── V055 FIX: Custom Error Classes ────────────────────────────────────────────
export class PaymobClientError extends Error {
  constructor(message: string, public status: number) {
    super(message);
    this.name = 'PaymobClientError';
  }
}

export class PaymobServerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PaymobServerError';
  }
}

async function fetchWithRetry(url: string, options: RequestInit, attempt = 0): Promise<Response> {
  const controller = new AbortController();
  const timer      = setTimeout(() => controller.abort(), TIMEOUT);
  try {
    const res = await fetch(url, { ...options, signal: controller.signal });
    clearTimeout(timer);

    // ── V055 FIX: Retry on 5xx Server Errors ─────────────────
    if (res.status >= 500 && attempt < MAX_RETRY) {
      logger.warn('[Paymob] Retrying request due to 5xx server error', { url, status: res.status, attempt: attempt + 1 });
      await new Promise(r => setTimeout(r, 500 * (attempt + 1)));
      return fetchWithRetry(url, options, attempt + 1);
    }

    return res;
  } catch (e) {
    clearTimeout(timer);
    const err = e as NodeJS.ErrnoException;
    
    // ── V055 FIX: Robust Error Code Checking ─────────────────
    const isRetryable = err.name === 'AbortError' || err.code === 'ECONNRESET' || err.code === 'ETIMEDOUT';
    
    if (isRetryable && attempt < MAX_RETRY) {
      logger.warn('[Paymob] Retrying request due to network error', { url, code: err.code, attempt: attempt + 1 });
      await new Promise(r => setTimeout(r, 500 * (attempt + 1)));
      return fetchWithRetry(url, options, attempt + 1);
    }
    
    throw new PaymobServerError(`Network/Timeout error: ${err.message || String(e)}`);
  }
}

async function getAuthToken(): Promise<string> {
  // ── V055 PERF FIX: Single Redis call ──────────────────────────
  let redis = null;
  try {
    redis = await getRedis();
    if (redis) {
      const cached = await redis.get(REDIS_TOKEN_KEY);
      if (cached) {
        logger.debug('[Paymob] Auth token served from Redis cache');
        _localTokenCache = { token: cached, expiresAt: Date.now() + TOKEN_TTL_S * 1000 };
        return cached;
      }
    }
  } catch (e) {
    logger.warn('[Paymob] Redis cache read failed — falling back to local cache', { error: String(e) });
    redis = null; 
  }

  if (_localTokenCache && Date.now() < _localTokenCache.expiresAt) {
    logger.debug('[Paymob] Auth token served from local cache');
    return _localTokenCache.token;
  }

  const res = await fetchWithRetry(`${BASE_URL}/auth/tokens`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({ api_key: await getSecret('PAYMOB_API_KEY') }),
  });
  
  // ── V055 FIX: Detailed Error Parsing & Classification ─────────
  if (!res.ok) {
    const body = await res.text().catch(() => 'No response body');
    const errMsg = `Paymob auth failed: ${res.status} - ${body.slice(0, 200)}`;
    if (res.status >= 400 && res.status < 500) throw new PaymobClientError(errMsg, res.status);
    throw new PaymobServerError(errMsg);
  }
  
  const data = await res.json() as { token: string };
  if (!data.token) throw new PaymobServerError('Paymob auth returned no token');

  const token = data.token;

  try {
    if (redis) {
      await redis.setex(REDIS_TOKEN_KEY, TOKEN_TTL_S, token);
      logger.debug('[Paymob] Auth token stored in Redis cache');
    }
  } catch (e) {
    logger.warn('[Paymob] Redis cache write failed — local cache only', { error: String(e) });
  }

  _localTokenCache = { token, expiresAt: Date.now() + TOKEN_TTL_S * 1000 };
  return token;
}

async function registerOrder(
  token: string,
  amountCents: number,
  items: Array<{ name: string; amount_cents: number; description: string; quantity: number }>,
): Promise<number> {
  const res = await fetchWithRetry(`${BASE_URL}/ecommerce/orders`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({
      auth_token:      token,
      delivery_needed: true,
      amount_cents:    amountCents,
      currency:        'EGP',
      items,
    }),
  });
  
  if (!res.ok) {
    const body = await res.text().catch(() => 'No response body');
    const errMsg = `Paymob order registration failed: ${res.status} - ${body.slice(0, 200)}`;
    if (res.status >= 400 && res.status < 500) throw new PaymobClientError(errMsg, res.status);
    throw new PaymobServerError(errMsg);
  }
  
  const data = await res.json() as { id: number };
  if (!data.id) throw new PaymobServerError('Paymob order returned no ID');
  return data.id;
}

async function getPaymentKey(
  token: string,
  orderId: number,
  amountCents: number,
  billing: { firstName: string; lastName: string; email: string; phone: string; city: string },
): Promise<string> {
  const integrationId = Number(await getSecret('PAYMOB_INTEGRATION_ID'));
  const res = await fetchWithRetry(`${BASE_URL}/acceptance/payment_keys`, {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({
      auth_token:     token,
      amount_cents:   amountCents,
      expiration:     3600,
      order_id:       orderId,
      currency:       'EGP',
      integration_id: integrationId,
      billing_data: {
        first_name:   billing.firstName,
        last_name:    billing.lastName,
        email:        billing.email,
        phone_number: billing.phone,
        city:         billing.city,
        country:      'EG',
        street:       'N/A', building:  'N/A', floor:    'N/A',
        apartment:    'N/A', state:     billing.city, postal_code: 'N/A',
      },
    }),
  });
  
  if (!res.ok) {
    const body = await res.text().catch(() => 'No response body');
    const errMsg = `Paymob payment key failed: ${res.status} - ${body.slice(0, 200)}`;
    if (res.status >= 400 && res.status < 500) throw new PaymobClientError(errMsg, res.status);
    throw new PaymobServerError(errMsg);
  }
  
  const data = await res.json() as { token: string };
  if (!data.token) throw new PaymobServerError('Paymob payment key returned no token');
  return data.token;
}

export interface PaymobSessionResult {
  iframeUrl:     string;
  paymobOrderId: number;
}

export async function createPaymobSession(
  order:   { amount: number; items: Array<{ name: string; amount_cents: number; description: string; quantity: number }> },
  billing: { firstName: string; lastName: string; email: string; phone: string; city: string },
): Promise<PaymobSessionResult> {
  const amountCents = Math.round(order.amount);
  const items = order.items.map(i => ({ ...i, amount_cents: Math.round(i.amount_cents) }));

  return withCircuitBreaker(CB_NAME, async () => {
    const token      = await getAuthToken();
    const orderId    = await registerOrder(token, amountCents, items);
    const paymentKey = await getPaymentKey(token, orderId, amountCents, billing);
    const iframeId   = await getSecret('PAYMOB_IFRAME_ID');
    if (!iframeId) throw new PaymobClientError('PAYMOB_IFRAME_ID not configured', 500);
    return {
      iframeUrl:     `https://accept.paymob.com/api/acceptance/iframes/${iframeId}?payment_token=${paymentKey}`,
      paymobOrderId: orderId,
    };
  }, { 
      failureThreshold: 3, 
      successThreshold: 2, 
      timeout: 60_000,
      ignoreError: (e) => e instanceof PaymobClientError 
    })
  .catch((e: unknown) => {
    if (e instanceof PaymobClientError) {
      alertPaymentFailed('createSession', e.message);
      throw e;
    }
    
    if (e instanceof CircuitOpenError) alertCircuitOpen(CB_NAME);
    else alertPaymentFailed('createSession', e instanceof Error ? e.message : String(e));
    throw e;
  });
}

export interface RefundResult {
  refundId:    string;
  success:     boolean;
  amountCents: number;
}

export async function refundPaymobTransaction(
  transactionId: string,
  amountCents:   number,
): Promise<RefundResult> {
  const cents = Math.round(amountCents);
  return withCircuitBreaker(CB_NAME, async () => {
    const token = await getAuthToken();
    const res   = await fetchWithRetry(`${BASE_URL}/acceptance/void_refund/refund`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({
        auth_token:     token,
        transaction_id: transactionId,
        amount_cents:   cents,
      }),
    });
    
    if (!res.ok) {
      const text = await res.text().catch(() => 'No response body');
      const errMsg = `Paymob refund failed: ${res.status} ${text.slice(0, 200)}`;
      if (res.status >= 400 && res.status < 500) throw new PaymobClientError(errMsg, res.status);
      throw new PaymobServerError(errMsg);
    }
    
    const data = await res.json() as { id?: number | string; success?: boolean };
    return { refundId: String(data.id ?? ''), success: data.success !== false, amountCents: cents };
  }, { 
      failureThreshold: 3, 
      successThreshold: 2, 
      timeout: 60_000,
      ignoreError: (e) => e instanceof PaymobClientError 
  })
  .catch((e: unknown) => {
    if (e instanceof PaymobClientError) {
      alertPaymentFailed('refund', e.message);
      throw e;
    }
    if (e instanceof CircuitOpenError) alertCircuitOpen(CB_NAME);
    else alertPaymentFailed('refund', e instanceof Error ? e.message : String(e));
    throw e;
  });
}

const HMAC_FIELDS: Array<{ key: string; path: string[] }> = [
  { key: 'amount_cents',           path: ['amount_cents'] },
  { key: 'created_at',             path: ['created_at'] },
  { key: 'currency',               path: ['currency'] },
  { key: 'error_occured',          path: ['error_occured'] },
  { key: 'has_parent_transaction', path: ['has_parent_transaction'] },
  { key: 'id',                     path: ['id'] },
  { key: 'integration_id',         path: ['integration_id'] },
  { key: 'is_3d_secure',           path: ['is_3d_secure'] },
  { key: 'is_auth',                path: ['is_auth'] },
  { key: 'is_capture',             path: ['is_capture'] },
  { key: 'is_refunded',            path: ['is_refunded'] },
  { key: 'is_standalone_payment',  path: ['is_standalone_payment'] },
  { key: 'is_voided',              path: ['is_voided'] },
  { key: 'order',                  path: ['order'] },
  { key: 'owner',                  path: ['owner'] },
  { key: 'pending',                path: ['pending'] },
  { key: 'source_data.pan',        path: ['source_data', 'pan'] },
  { key: 'source_data.sub_type',   path: ['source_data', 'sub_type'] },
  { key: 'source_data.type',       path: ['source_data', 'type'] },
  { key: 'success',                path: ['success'] },
];

function resolvePath(obj: unknown, path: string[]): string {
  let cur: unknown = obj;
  for (const k of path) {
    if (cur && typeof cur === 'object' && k in (cur as Record<string, unknown>)) {
      cur = (cur as Record<string, unknown>)[k];
    } else {
      return '';
    }
  }
  if (cur === null || cur === undefined) return '';
  if (typeof cur === 'object') return ''; // V055 FIX: Prevent [object Object]
  return String(cur);
}

export function verifyPaymobWebhook(data: unknown, receivedHmac: string): boolean {
  const secret = getSecretSync('PAYMOB_HMAC_SECRET');
  if (!secret || !receivedHmac || typeof receivedHmac !== 'string') return false;

  const concatenated = HMAC_FIELDS.map(f => resolvePath(data, f.path)).join('');
  const expected     = crypto.createHmac('sha512', secret).update(concatenated).digest('hex');

  if (receivedHmac.length !== expected.length) return false;
  try {
    return crypto.timingSafeEqual(
      Buffer.from(expected, 'hex'),
      Buffer.from(receivedHmac, 'hex'),
    );
  } catch (e) {
    logger.error('[Paymob] HMAC timingSafeEqual threw an unexpected error', { error: e instanceof Error ? e.message : String(e) });
    return false;
  }
}

export function resetTokenCacheForTesting(): void {
  _localTokenCache = null;
}