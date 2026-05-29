// src/... — HemaV094: shared URL validators (MED-01 fix)
// Single source of truth for the image domain allowlist used by products
// (create + update) and reviews endpoints. Previously each route defined its
// own copy of ALLOWED_IMAGE_DOMAINS and isAllowedImageUrl, creating a
// maintenance risk where one copy could drift from the others.

// LOW-01 FIX (V067): Changed from wildcard subdomain matching to an exact Set lookup.
// Previously `parsed.hostname.endsWith('.domain')` allowed arbitrary subdomains
// (e.g. evil.res.cloudinary.com). Now only exact hostnames are permitted.
const ALLOWED_IMAGE_HOSTS = new Set([
  'res.cloudinary.com',
  'images.unsplash.com',
  'placehold.co',
]);

/**
 * Returns true only if the URL:
 *   1. Uses HTTPS (never HTTP — prevents downgrade / mixed-content attacks)
 *   2. Originates from an explicitly allowed image CDN (exact hostname match — no wildcards)
 *
 * Prevents SSRF via the Next.js image optimizer and content-injection /
 * tracking-pixel risks when user-supplied URLs are stored and later rendered.
 */
export function isAllowedImageUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:') return false;
    return ALLOWED_IMAGE_HOSTS.has(parsed.hostname); // exact match only — no wildcards
  } catch {
    return false;
  }
}
// ── SEC-02 FIX (V072): Centralized common password blocklist ──────────────
// Extracted from register and reset-password routes to prevent DRY violation.
// Keeping this in one place ensures password policies are strictly identical.
export const COMMON_PASSWORDS = new Set([
  '123456', 'password', '12345678', 'qwerty', '123456789', '12345',
  '1234', '111111', '1234567', 'dragon', '123123', 'baseball', 'abc123',
  'football', 'monkey', 'letmein', 'shadow', 'master', '666666', 'qwertyuiop',
  '123321', 'mustang', '1234567890', 'michael', '654321', 'superman', '1qaz2wsx',
  '7777777', '121212', '000000', 'qazwsx', '123qwe', 'killer', 'trustno1',
  'jordan', 'jennifer', 'zxcvbnm', 'asdfgh', 'hunter', 'buster', 'soccer',
  'harley', 'batman', 'andrew', 'tigger', 'sunshine', 'iloveyou', '2000',
  'charlie', 'robert', 'thomas', 'hockey', 'ranger', 'daniel', 'starwars',
  'klaster', '112233', 'george', 'computer', 'michelle', 'jessica', 'pepper',
  '1111', 'zxcvbn', '555555', '131313', 'freedom', '777777', 'pass',
  'maggie', '159753', 'aaaaaa', 'ginger', 'princess', 'joshua', 'cheese',
  'amanda', 'summer', 'love', 'ashley', 'nicole', 'chelsea', 'biteme',
  'matthew', 'access', 'yankees', '987654321', 'dallas', 'austin', 'thunder',
  'taylor', 'matrix', 'mobilemail', 'mom', 'monitor', 'monitoring', 'montana',
  'password1', 'password123', 'pass123', 'admin', 'root', 'test', 'guest',
]);

// ── Phone validation — MED-02 FIX (Hemaxxx16) ────────────────────────────────
// Previously, CreateOrderSchema required an Egyptian phone number but
// RegisterSchema accepted any phone string. This inconsistency allowed
// malformed/non-Egyptian numbers to be stored in user accounts.
// Fix: export a shared phone validator and use it in both schemas.

import { z } from 'zod';

/**
 * Egyptian phone number validator.
 * Accepts: 01XXXXXXXXX (11 digits) or +2001XXXXXXXXX (with country code).
 * Rejects: empty strings, non-Egyptian formats, international numbers.
 *
 * Usage:
 *   phone: egyptianPhoneSchema
 *   phone: egyptianPhoneSchema.optional()
 */
export const egyptianPhoneSchema = z
  .string()
  .min(11, 'Phone number must be at least 11 digits')
  .max(20, 'Phone number is too long')
  .regex(
    /^(\+20)?0[0-9]{10}$/,
    'Phone must be a valid Egyptian number (e.g. 01XXXXXXXXX or +2001XXXXXXXXX)',
  );
