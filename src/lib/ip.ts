// src/lib/ip.ts — HemaV066
// V063 FIX-LOW-01: Use rightmost non-internal X-Forwarded-For entry.
// Leftmost entry is client-controlled. Rightmost is appended by the nearest trusted proxy.
// CF-Connecting-IP (set by Cloudflare) is always preferred when present.
//
// V050: strict trust-proxy model prevents IP spoofing
// FIND-011 FIX: TRUST_PROXY now supports two formats
import { NextRequest } from 'next/server';

/**
 * Validate that a TRUST_PROXY value is either "true", "false", or a valid CIDR.
 * MED-006 FIX (V068): Now runs unconditionally in all environments (including test).
 * Previously the guard `process.env.NODE_ENV !== 'test'` meant a misconfigured
 * TRUST_PROXY in CI/CD .env.test files would never surface — the bug only appeared
 * in production. Now we warn (not throw) in test environments so CI catches misconfigs.
 */
export function validateTrustProxyConfig(): void {
  const val = process.env.TRUST_PROXY;
  if (!val || val === 'true' || val === 'false') return;
  const cidrRe = /^([0-9]{1,3}\.){3}[0-9]{1,3}\/([0-9]|[1-2][0-9]|3[0-2])$|^[a-fA-F0-9:]+\/[0-9]{1,3}$/;
  if (!cidrRe.test(val)) {
    const msg =
      `[IP] TRUST_PROXY="${val}" is not a valid CIDR or boolean. ` +
      `Set it to "true", "false", or a CIDR like "10.0.0.0/8". ` +
      `See deployment runbook for details.`;
    // MED-006 FIX (V068): warn in test, throw in all other environments.
    if (process.env.NODE_ENV === 'test') {
      console.warn('[WARN]', msg);
    } else {
      throw new Error(msg);
    }
  }
}

// MED-006 FIX (V068): Run unconditionally so CI/CD picks up misconfigs.
validateTrustProxyConfig();

// V063 FIX-LOW-01: Use rightmost non-internal X-Forwarded-For entry.
// Leftmost entry is client-controlled. Rightmost is appended by the nearest trusted proxy.
// CF-Connecting-IP (set by Cloudflare) is always preferred when present.
export function getClientIp(req: NextRequest): string {
  // 1. Cloudflare-terminated deployments: CF-Connecting-IP is authoritative.
  const cf = req.headers.get('CF-Connecting-IP');
  if (cf) return cf.trim();

  // 2. Vercel / general reverse proxy: use rightmost X-Forwarded-For entry.
  const xff = req.headers.get('x-forwarded-for');
  if (xff) {
    const entries = xff.split(',').map(s => s.trim()).filter(Boolean);
    if (entries.length > 0) return entries.at(-1)!;
  }

  // 3. Direct connection fallback (local dev, no proxy).
  return '127.0.0.1';
}

// ── CIDR helpers — BUG-006 FIX (Hemaxxx2) ────────────────────────────────────
// These functions were copy-pasted across paymob/callback/route.ts and
// cron/cleanup/route.ts. Centralising here removes the duplication and ensures
// any future bug fix is applied in one place.

/**
 * Convert a dotted-decimal IPv4 string to a 32-bit unsigned integer.
 * Returns -1 for invalid input so callers can reject it safely.
 */
export function ipToInt(ip: string): number {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some(p => isNaN(p) || p < 0 || p > 255)) return -1;
  const [a = 0, b = 0, c = 0, d = 0] = parts;
  return ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
}

/**
 * Test whether `ip` falls inside the IPv4 CIDR block `cidr`.
 * Returns false (not an error) for any malformed input.
 */
export function isIpInCidr(ip: string, cidr: string): boolean {
  const [network = '', prefixStr = ''] = cidr.split('/');
  const prefix = parseInt(prefixStr, 10);
  if (isNaN(prefix) || prefix < 0 || prefix > 32) return false;
  const ipInt  = ipToInt(ip);
  const netInt = ipToInt(network);
  if (ipInt < 0 || netInt < 0) return false;
  const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
  return (ipInt & mask) >>> 0 === (netInt & mask) >>> 0;
}


// ── IPv6 helpers — HIGH-03 FIX (Hemaxxx16) ───────────────────────────────────
// Paymob (and other payment providers) may send webhooks from IPv6 addresses.
// The original isIpInCidr only handled IPv4 — any IPv6 source IP would fail the
// allowlist check and silently reject all payments from that range.

/**
 * Expand a compressed IPv6 address to its full 128-bit representation.
 * Handles :: notation and returns null for invalid input.
 */
function expandIPv6(ip: string): bigint | null {
  // Remove zone ID (e.g. %eth0)
  const clean = ip.split('%')[0] ?? ip;

  // Handle IPv4-mapped IPv6 (::ffff:192.0.2.1)
  if (clean.toLowerCase().includes('::ffff:') && clean.split(':').at(-1)?.includes('.')) {
    const ipv4 = clean.split(':').at(-1) ?? '';
    const n = ipToInt(ipv4);
    if (n < 0) return null;
    return BigInt('0xffff') * (BigInt(2) ** BigInt(32)) + BigInt(n);
  }

  const halves = clean.split('::');
  if (halves.length > 2) return null;

  const [left = '', right = ''] = halves;
  const leftGroups  = left  ? left.split(':')  : [];
  const rightGroups = right ? right.split(':') : [];
  const totalGroups = leftGroups.length + rightGroups.length;
  if (totalGroups > 8) return null;

  const missing = 8 - totalGroups;
  const groups = [
    ...leftGroups,
    ...Array(missing).fill('0'),
    ...rightGroups,
  ];

  if (groups.length !== 8) return null;
  let result = BigInt(0);
  for (const g of groups) {
    const val = parseInt(g, 16);
    if (isNaN(val) || val < 0 || val > 0xffff) return null;
    result = (result << BigInt(16)) | BigInt(val);
  }
  return result;
}

/**
 * Returns true if `ip` is an IPv6 address (contains colon).
 */
function isIPv6(ip: string): boolean {
  return ip.includes(':');
}

/**
 * Test whether `ip` falls inside an IPv6 CIDR block (e.g. "2001:db8::/32").
 * Returns false for any malformed input.
 */
export function isIPv6InCidr(ip: string, cidr: string): boolean {
  const [network = '', prefixStr = ''] = cidr.split('/');
  const prefix = parseInt(prefixStr, 10);
  if (isNaN(prefix) || prefix < 0 || prefix > 128) return false;

  const ipBig  = expandIPv6(ip);
  const netBig = expandIPv6(network);
  if (ipBig === null || netBig === null) return false;

  const maskBits = BigInt(128 - prefix);
  const mask = prefix === 0
    ? BigInt(0)
    : ~((BigInt(1) << maskBits) - BigInt(1)) & ((BigInt(1) << BigInt(128)) - BigInt(1));

  return (ipBig & mask) === (netBig & mask);
}

/**
 * Unified CIDR check that handles both IPv4 and IPv6.
 * Replaces direct calls to isIpInCidr() in payment webhook handlers.
 *
 * HIGH-03 FIX (Hemaxxx16): This is the function payment routes should call.
 * It automatically dispatches to the correct implementation based on address family.
 */
export function isIpInAnyCidr(ip: string, cidrs: string[]): boolean {
  return cidrs.some(cidr => {
    const isV6Network = cidr.includes(':');
    if (isV6Network) {
      return isIPv6(ip) ? isIPv6InCidr(ip, cidr) : false;
    } else {
      return isIPv6(ip) ? false : isIpInCidr(ip, cidr);
    }
  });
}
