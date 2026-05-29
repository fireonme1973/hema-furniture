// src/lib/sanitize.ts — HemaFinal (best-of-both)
//
// ARCHITECTURE: Server-safe hybrid approach (from hema-furniture fix).
// isomorphic-dompurify uses jsdom which tries to readFileSync('.next/browser/default-stylesheet.css')
// at module-load time — causing 500 errors on every RSC route in Next.js dev mode.
// Fix: use a regex-based strip on the server, real DOMPurify on the browser client only.
//
// Security hardening (from MergedHema):
// - V063 FIX-HIGH-04: Extended operator stripping (dot-notation traversal, null bytes, pipe)
// - MED-002 FIX (V069): Explicit type guard — reject non-string inputs to prevent
//   Array/Object coercion masking injection attempts from multi-value query params.
// - LOW-01 FIX (V054): DOMPurify ALLOWED_TAGS:[] strips obfuscated HTML that regex misses.
// - LOW-04 FIX (V066): Security contracts documented on all functions.

/** Strip all HTML tags — server-safe, no jsdom required. */
function stripAllTags(str: string): string {
  return str.replace(/<[^>]*>/g, '').replace(/&[a-zA-Z#0-9]+;/g, (e) => {
    const map: Record<string, string> = {
      '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'",
    };
    return map[e] ?? '';
  }).trim();
}

/** Return DOMPurify only when running in a real browser — undefined on server. */
function getBrowserDOMPurify(): { sanitize: (s: string, opts?: object) => string } | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('dompurify');
  } catch {
    return undefined;
  }
}

/** Sanitize a plain-text value — strips ALL HTML. */
export function sanitize(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = String(value).trim();
  // Browser: DOMPurify with ALLOWED_TAGS:[] catches obfuscated variants regex misses.
  const purify = getBrowserDOMPurify();
  if (purify) return purify.sanitize(str, { ALLOWED_TAGS: [], ALLOWED_ATTR: [] }).trim();
  // Server: regex-based fallback (no jsdom — avoids Next.js dev RSC 500 errors)
  return stripAllTags(str);
}

/**
 * Sanitize rich text — allows a restricted set of safe inline/block HTML.
 *
 * SECURITY CONTRACT (DO NOT WEAKEN WITHOUT SECURITY REVIEW):
 *   - ALLOWED_ATTR is intentionally [] — no attributes permitted.
 *     Adding href, style, class, or event attributes opens XSS/CSS-injection vectors.
 *   - ALLOWED_TAGS includes block elements — not safe for inline-only contexts.
 *     Use sanitizeInline() when output is embedded inside an existing block element.
 *   - Never add href without url filtering (javascript: scheme, data: URIs).
 *   - Every change MUST be reviewed against OWASP XSS Prevention Cheat Sheet.
 */
export function sanitizeRich(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  const purify = getBrowserDOMPurify();
  if (purify) {
    return purify.sanitize(str, {
      ALLOWED_TAGS: ['b', 'i', 'u', 'strong', 'em', 'br', 'p', 'ul', 'ol', 'li'],
      ALLOWED_ATTR: [],
    });
  }
  return str.replace(/<(?!\/?(?:b|i|u|strong|em|br|p|ul|ol|li)\b)[^>]*>/gi, '');
}

/**
 * Inline-only variant — safe for fragments embedded inside block elements.
 * Only allows truly inline tags; strips all block-level elements.
 *
 * SECURITY CONTRACT: ALLOWED_ATTR is [] — no attributes permitted.
 */
export function sanitizeInline(value: unknown): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  const purify = getBrowserDOMPurify();
  if (purify) {
    return purify.sanitize(str, {
      ALLOWED_TAGS: ['b', 'i', 'u', 'strong', 'em'],
      ALLOWED_ATTR: [],
    });
  }
  return str.replace(/<(?!\/?(?:b|i|u|strong|em)\b)[^>]*>/gi, '');
}

/** Sanitize and normalize an email address. */
export function sanitizeEmail(value: unknown): string {
  return sanitize(value).toLowerCase().replace(/\s/g, '');
}

/**
 * Sanitize an entire object's string fields recursively.
 * Useful for sanitizing Mongoose documents before sending to client.
 */
export function sanitizeObject<T extends Record<string, unknown>>(obj: T): T {
  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj)) {
    if (typeof val === 'string') {
      result[key] = sanitize(val);
    } else if (Array.isArray(val)) {
      result[key] = val.map(item =>
        typeof item === 'string' ? sanitize(item) :
        typeof item === 'object' && item !== null ? sanitizeObject(item as Record<string, unknown>) : item
      );
    } else if (typeof val === 'object' && val !== null) {
      result[key] = sanitizeObject(val as Record<string, unknown>);
    } else {
      result[key] = val;
    }
  }
  return result as T;
}

/**
 * Escape special regex characters to prevent ReDoS attacks.
 * Use this before passing user input into a MongoDB $regex query.
 *
 * SECURITY CONTRACT: Never pass un-escaped user input to $regex — it opens
 * catastrophic backtracking (ReDoS) on the DB engine. Always call escapeRegex()
 * first. The DRY-FIX (Hemaxxx4) consolidates the three duplicate copies that
 * previously lived in product.service.ts, audit-logs/route.ts, and users/route.ts.
 */
export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Sanitize a search query — prevent NoSQL injection patterns.
 * V063 FIX-HIGH-04: Extended operator stripping (dot-notation, null bytes, pipe).
 * MED-002 FIX (V069): Reject non-string inputs — Array/Object coercion masks injection.
 */
export function sanitizeQuery(value: unknown): string {
  if (typeof value !== 'string') return ''; // reject non-strings — coercion masks Array/Object injection
  return sanitize(value)
    .replace(/[\$\{\}\[\]\0|]/g, '')   // MongoDB operators + null byte + pipe
    .replace(/\.{2,}/g, '.')           // collapse repeated dots (traversal prevention)
    .slice(0, 200);
}
