// __tests__/unit/security/auditIntegrity.test.ts — Hemaxxx1
// PERF-FIX (Hemaxxx1): verifyAuditLogIntegrity now uses batch pagination (500 docs)
// instead of loading 10,000 documents into memory at once.

import { computeAuditChainHash, computeAuditHmac } from '@/lib/db/schemas/audit.schema';

describe('Audit chain hash computation', () => {
  const genesisHash = 'GENESIS:HEMA_AUDIT_CHAIN_V061';

  it('produces a deterministic 64-char hex hash', () => {
    const hash = computeAuditChainHash(genesisHash, {
      action: 'user.login', userId: 'u123', resourceId: undefined,
      details: { ip: '1.2.3.4' }, createdAt: new Date('2025-01-01T00:00:00Z'),
    });
    expect(hash).toHaveLength(64);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('produces the same hash for the same input (deterministic)', () => {
    const input = { action: 'order.created', userId: 'u456', resourceId: 'ord-1', details: null, createdAt: new Date('2025-06-01') };
    expect(computeAuditChainHash(genesisHash, input)).toBe(computeAuditChainHash(genesisHash, input));
  });

  it('produces different hashes when any field changes', () => {
    const base = { action: 'product.deleted', userId: 'u789', resourceId: 'p-1', details: null, createdAt: new Date('2025-06-01') };
    const h1 = computeAuditChainHash(genesisHash, base);
    const h2 = computeAuditChainHash(genesisHash, { ...base, action: 'product.updated' });
    const h3 = computeAuditChainHash('DIFFERENT_PREV', base);
    expect(h1).not.toBe(h2);
    expect(h1).not.toBe(h3);
  });

  it('chains correctly — each entry depends on the previous hash', () => {
    const e1 = { action: 'a1', userId: 'u1', createdAt: new Date('2025-01-01') };
    const e2 = { action: 'a2', userId: 'u2', createdAt: new Date('2025-01-02') };
    const h1 = computeAuditChainHash(genesisHash, e1);
    const h2 = computeAuditChainHash(h1, e2);
    // Tamper e1's hash → breaks e2's expected hash
    const tampered = computeAuditChainHash('tampered_hash', e1);
    const h2AfterTamper = computeAuditChainHash(tampered, e2);
    expect(h2).not.toBe(h2AfterTamper);
  });
});

describe('Audit HMAC signature', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv, AUDIT_HMAC_SECRET: 'test-secret-32-chars-long-here-!' };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('returns empty string when AUDIT_HMAC_SECRET is not set', () => {
    delete process.env['AUDIT_HMAC_SECRET'];
    const hmac = computeAuditHmac({ action: 'test', createdAt: new Date() });
    expect(hmac).toBe('');
  });

  it('returns a 64-char hex HMAC when secret is set', () => {
    const hmac = computeAuditHmac({
      action: 'user.logout', userId: 'u1', createdAt: new Date('2025-01-01'),
    });
    expect(hmac).toHaveLength(64);
    expect(hmac).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is deterministic for the same input + secret', () => {
    const input = { action: 'order.paid', userId: 'u99', createdAt: new Date('2025-06-15') };
    expect(computeAuditHmac(input)).toBe(computeAuditHmac(input));
  });

  it('changes when the secret changes', () => {
    const input = { action: 'user.login', createdAt: new Date() };
    const hmac1 = computeAuditHmac(input);
    process.env['AUDIT_HMAC_SECRET'] = 'different-secret-value-here-xyz!';
    const hmac2 = computeAuditHmac(input);
    expect(hmac1).not.toBe(hmac2);
  });
});
