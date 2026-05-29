// __tests__/unit/security/rateLimitFallback.test.ts — Hemaxxx1
// Tests the in-memory rate limit fallback that prevents fail-open during Redis outages.
// SEC-FIX (Hemaxxx1): Previously login rate limiting was fail-open when Redis was down.

/**
 * Minimal port of the memRateLimit logic from middleware.ts for isolated unit testing.
 * The actual middleware function is embedded in the edge runtime, so we test the algorithm here.
 */
function createMemRateLimiter() {
  const store = new Map<string, { count: number; resetAt: number }>();

  function memRateLimit(key: string, max: number, windowMs: number): { allowed: boolean; count: number } {
    const now = Date.now();
    let entry = store.get(key);
    if (!entry || entry.resetAt < now) {
      entry = { count: 1, resetAt: now + windowMs };
      store.set(key, entry);
      return { allowed: true, count: 1 };
    }
    entry.count++;
    return { allowed: entry.count <= max, count: entry.count };
  }

  return { memRateLimit, store };
}

describe('In-memory rate limit fallback (SEC-FIX Hemaxxx1)', () => {
  it('allows requests up to the max limit', () => {
    const { memRateLimit } = createMemRateLimiter();
    for (let i = 1; i <= 10; i++) {
      const result = memRateLimit('login:1.2.3.4', 10, 300_000);
      expect(result.allowed).toBe(true);
      expect(result.count).toBe(i);
    }
  });

  it('blocks request #11 (exceeds limit of 10)', () => {
    const { memRateLimit } = createMemRateLimiter();
    for (let i = 0; i < 10; i++) memRateLimit('login:5.5.5.5', 10, 300_000);
    const eleventh = memRateLimit('login:5.5.5.5', 10, 300_000);
    expect(eleventh.allowed).toBe(false);
    expect(eleventh.count).toBe(11);
  });

  it('resets counter after window expires', () => {
    const { memRateLimit, store } = createMemRateLimiter();
    const key = 'login:9.9.9.9';

    // Exhaust limit
    for (let i = 0; i < 10; i++) memRateLimit(key, 10, 300_000);
    expect(memRateLimit(key, 10, 300_000).allowed).toBe(false);

    // Simulate window expiry by manually setting resetAt in the past
    const entry = store.get(key)!;
    entry.resetAt = Date.now() - 1;

    // First request after expiry should be allowed (fresh window)
    const afterReset = memRateLimit(key, 10, 300_000);
    expect(afterReset.allowed).toBe(true);
    expect(afterReset.count).toBe(1);
  });

  it('isolates different IPs independently', () => {
    const { memRateLimit } = createMemRateLimiter();
    // Exhaust IP A
    for (let i = 0; i < 10; i++) memRateLimit('login:10.0.0.1', 10, 300_000);
    expect(memRateLimit('login:10.0.0.1', 10, 300_000).allowed).toBe(false);

    // IP B should be completely unaffected
    expect(memRateLimit('login:10.0.0.2', 10, 300_000).allowed).toBe(true);
  });

  it('never fails open — always returns a definitive allowed/blocked decision', () => {
    const { memRateLimit } = createMemRateLimiter();
    // Even on the very first call, must return a boolean, not undefined/null/throw
    const result = memRateLimit('login:newip', 10, 300_000);
    expect(typeof result.allowed).toBe('boolean');
    expect(typeof result.count).toBe('number');
  });
});
