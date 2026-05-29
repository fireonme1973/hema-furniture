// src/lib/field-encryption.ts
//
// FIX HIGH-1: encryptField() used to silently return plaintext when
// ORDER_ENCRYPTION_KEY was missing in production — printing only a warning.
// This meant any forgotten key would store all PII (names, phones, addresses)
// as cleartext in MongoDB without any operator knowing.
//
// Fix: in production, throw an error immediately if the key is absent so the
// application fails loudly and the deployment is blocked, rather than silently
// writing unprotected data. In development/test the original behaviour is kept
// (return plaintext) to avoid breaking local environments without a key.
//
// ALGORITHM: AES-256-GCM (authenticated encryption)
//   • 256-bit key from ORDER_ENCRYPTION_KEY env var (32 random bytes, hex-encoded)
//   • 96-bit random IV per encryption
//   • 128-bit auth tag — detects tampering
//   • Output: "enc:<iv_hex>.<ciphertext_hex>.<tag_hex>"
//
// Generate a key (run once, store in env secrets):
//   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"

import crypto from 'crypto';
import { logger } from './logger';

const ALGORITHM  = 'aes-256-gcm';
const IV_BYTES   = 12;
const TAG_BYTES  = 16;
const ENC_PREFIX = 'enc:';

function getOrderEncryptionKey(): Buffer | null {
  const hexKey = process.env.ORDER_ENCRYPTION_KEY;
  if (!hexKey) return null;
  if (hexKey.length !== 64) {
    logger.error('[FieldEnc] ORDER_ENCRYPTION_KEY must be 64 hex chars (32 bytes)');
    return null;
  }
  return Buffer.from(hexKey, 'hex');
}

/**
 * Encrypt a plaintext string for at-rest storage.
 * Returns "enc:<iv>.<ciphertext>.<tag>".
 *
 * FIX HIGH-1: throws in production when ORDER_ENCRYPTION_KEY is absent.
 * In development/test, falls back to plaintext (with a warning) so local
 * environments without a key still work.
 */
export function encryptField(plaintext: string): string {
  if (!plaintext || plaintext.startsWith(ENC_PREFIX)) return plaintext;

  const key = getOrderEncryptionKey();
  if (!key) {
    if (process.env.NODE_ENV === 'production') {
      // FIX HIGH-1: FAIL HARD in production — never store PII as plaintext.
      // A missing key is a misconfiguration that must surface immediately.
      throw new Error(
        // LOW-03 FIX (Hemaxxx16): Generic message — avoid leaking env var names in stack traces
        '[FieldEnc] Encryption configuration error. Check server configuration.',
      );
    }
    // Development / test — fall back to plaintext with a clear warning.
    logger.warn(
      '[FieldEnc] ORDER_ENCRYPTION_KEY not set — storing PII as plaintext (DEV/TEST only). ' +
      'This MUST NOT happen in production.',
    );
    return plaintext;
  }

  const iv      = crypto.randomBytes(IV_BYTES);
  const cipher  = crypto.createCipheriv(ALGORITHM, key, iv);
  const enc     = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag     = cipher.getAuthTag();

  return `${ENC_PREFIX}${iv.toString('hex')}.${enc.toString('hex')}.${tag.toString('hex')}`;
}

/**
 * Decrypt a stored field value.
 * If the value does not start with "enc:" it is assumed to be legacy plaintext.
 */
export function decryptField(stored: string): string {
  if (!stored || !stored.startsWith(ENC_PREFIX)) return stored;

  const key = getOrderEncryptionKey();
  if (!key) {
    throw new Error('[FieldEnc] Cannot decrypt: ORDER_ENCRYPTION_KEY is not configured');
  }

  const payload = stored.slice(ENC_PREFIX.length);
  const parts   = payload.split('.');
  if (parts.length !== 3) throw new Error('[FieldEnc] Malformed encrypted field value');

  const iv         = Buffer.from(parts[0] as string, 'hex');
  const ciphertext = Buffer.from(parts[1] as string, 'hex');
  const tag        = Buffer.from(parts[2] as string, 'hex');

  if (iv.length !== IV_BYTES)   throw new Error('[FieldEnc] Invalid IV length');
  if (tag.length !== TAG_BYTES) throw new Error('[FieldEnc] Invalid auth tag length');

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);

  try {
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('[FieldEnc] Decryption failed: authentication tag mismatch');
  }
}

/**
 * Produce a deterministic HMAC-SHA256 pseudonym for a value.
 * Used for fields that must remain searchable/groupable after encryption
 * (e.g. customer.email → customer.emailHash).
 */
export function hmacField(value: string): string {
  if (!value) return '';
  const key = getOrderEncryptionKey();
  if (!key) return '';
  return crypto.createHmac('sha256', key).update(value.toLowerCase()).digest('hex');
}

export function isEncrypted(value: string): boolean {
  return typeof value === 'string' && value.startsWith(ENC_PREFIX);
}

// ── Order PII helpers ─────────────────────────────────────────────────────────

export interface OrderPII {
  customer?: {
    firstName?: string;
    lastName?:  string;
    email?:     string;
    emailHash?: string;
    phone?:     string;
  };
  shippingAddress?: {
    street?:      string;
    city?:        string;
    governorate?: string;
    postalCode?:  string;
  };
}

export function encryptOrderPII(doc: OrderPII): void {
  if (doc.customer) {
    const c = doc.customer;
    if (c.email && !c.email.startsWith(ENC_PREFIX)) {
      c.emailHash = hmacField(c.email);
      c.email     = encryptField(c.email);
    }
    if (c.firstName) c.firstName = encryptField(c.firstName);
    if (c.lastName)  c.lastName  = encryptField(c.lastName);
    if (c.phone)     c.phone     = encryptField(c.phone);
  }
  if (doc.shippingAddress) {
    const addr = doc.shippingAddress;
    if (addr.street)      addr.street      = encryptField(addr.street);
    if (addr.city)        addr.city        = encryptField(addr.city);
    if (addr.governorate) addr.governorate = encryptField(addr.governorate);
    if (addr.postalCode)  addr.postalCode  = encryptField(addr.postalCode);
  }
}

export function decryptOrderPII<T extends OrderPII>(doc: T): T {
  try {
    if (doc.customer) {
      const c = doc.customer;
      if (c.email)     c.email     = decryptField(c.email);
      if (c.firstName) c.firstName = decryptField(c.firstName);
      if (c.lastName)  c.lastName  = decryptField(c.lastName);
      if (c.phone)     c.phone     = decryptField(c.phone);
    }
    if (doc.shippingAddress) {
      const addr = doc.shippingAddress;
      if (addr.street)      addr.street      = decryptField(addr.street);
      if (addr.city)        addr.city        = decryptField(addr.city);
      if (addr.governorate) addr.governorate = decryptField(addr.governorate);
      if (addr.postalCode)  addr.postalCode  = decryptField(addr.postalCode);
    }
  } catch (e) {
    logger.warn('[FieldEnc] Failed to decrypt order PII — returning raw values', {
      error: String(e),
    });
  }
  return doc;
}

export function decryptOrdersPII<T extends OrderPII>(docs: T[]): T[] {
  return docs.map(decryptOrderPII);
}

export function decryptAggregatedCustomer(doc: Record<string, unknown>): void {
  try {
    for (const field of ['phone', 'governorate', 'city', 'firstName', 'lastName', 'email'] as const) {
      if (typeof doc[field] === 'string') {
        doc[field] = decryptField(doc[field] as string);
      }
    }
  } catch (e) {
    logger.warn('[FieldEnc] Failed to decrypt aggregated customer PII — returning raw values', {
      error: String(e),
    });
  }
}
