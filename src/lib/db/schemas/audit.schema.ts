// src/lib/db/schemas/audit.schema.ts — Hemaxxx18
// Extracted from the monolithic mongodb.ts (God-File architecture fix).
// Contains: AuditLog, SecretRotationAuditLog, hash-chaining, HMAC integrity.
//
// MED-004 FIX (Hemaxxx18): HMAC key rotation safety.
// Previously computeAuditHmac() read AUDIT_HMAC_SECRET directly. When the key
// rotates, all existing HMAC signatures become unverifiable (they were signed
// with the old key), causing verifyAuditLogIntegrity() to flag every historical
// entry as tampered — a false positive that breaks compliance audits.
//
// Fix:
//   1. Introduce AUDIT_SIGNING_KEY as a dedicated key for new signatures,
//      separate from AUDIT_HMAC_SECRET (kept for backward compat verification).
//   2. Store a 'hmacKeyVersion' field on each audit entry so the verifier knows
//      which key was used to sign it.
//   3. The integrity checker resolves the correct key per-entry using hmacKeyVersion.
//   4. During rotation: set AUDIT_SIGNING_KEY to the new key. Old entries retain
//      AUDIT_HMAC_SECRET for verification. After re-signing (optional migration),
//      AUDIT_HMAC_SECRET can be retired.

import mongoose from 'mongoose';
import { createHash, createHmac } from 'crypto';
import { nextSeq } from '@/lib/db/connection';

// ── Production guard ──────────────────────────────────────────────
// MED-004 FIX: Require at minimum one signing key (AUDIT_SIGNING_KEY preferred,
// AUDIT_HMAC_SECRET accepted for backward compat). Both missing is a hard failure.
if (
  process.env['NODE_ENV'] === 'production' &&
  !process.env['AUDIT_SIGNING_KEY'] &&
  !process.env['AUDIT_HMAC_SECRET'] &&
  process.env['NEXT_PHASE'] !== 'phase-production-build'
) {
  throw new Error(
    '[AuditLog] FATAL: AUDIT_SIGNING_KEY (or legacy AUDIT_HMAC_SECRET) must be set in production. ' +
    'Generate with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"',
  );
}

// ── Key version constants (MED-004 FIX) ──────────────────────────
// Stored in hmacKeyVersion field so the verifier resolves the correct key.
// v1 = AUDIT_HMAC_SECRET (legacy), v2 = AUDIT_SIGNING_KEY (current).
// Rotation: set AUDIT_SIGNING_KEY to the new key. Old v1 entries remain
// verifiable via AUDIT_HMAC_SECRET. After re-signing migration, retire v1.
const HMAC_KEY_VERSION_LEGACY  = 'v1';
const HMAC_KEY_VERSION_CURRENT = 'v2';

/** Returns the active signing key + version for NEW entries. */
function getActiveSigningKey(): { key: string; version: string } | null {
  const current = process.env['AUDIT_SIGNING_KEY'];
  if (current) return { key: current, version: HMAC_KEY_VERSION_CURRENT };
  const legacy  = process.env['AUDIT_HMAC_SECRET'];
  if (legacy)  return { key: legacy,  version: HMAC_KEY_VERSION_LEGACY };
  return null;
}

/** Resolves the correct verification key for an entry by its stored hmacKeyVersion. */
function getVerificationKey(hmacKeyVersion?: string): string | null {
  if (!hmacKeyVersion || hmacKeyVersion === HMAC_KEY_VERSION_LEGACY) {
    return process.env['AUDIT_HMAC_SECRET'] ?? null;
  }
  if (hmacKeyVersion === HMAC_KEY_VERSION_CURRENT) {
    return process.env['AUDIT_SIGNING_KEY'] ?? process.env['AUDIT_HMAC_SECRET'] ?? null;
  }
  return null;
}

const AUDIT_GENESIS_HASH = 'GENESIS:HEMA_AUDIT_CHAIN_V061';

export function computeAuditChainHash(
  previousChainHash: string,
  entry: { action: string; userId?: string; resourceId?: string; createdAt: Date | string; details?: unknown }
): string {
  const payload = [
    previousChainHash,
    entry.action,
    entry.userId ?? '',
    entry.resourceId ?? '',
    JSON.stringify(entry.details ?? null),
    new Date(entry.createdAt).toISOString(),
  ].join('|');
  return createHash('sha256').update(payload).digest('hex');
}

// MED-004 FIX: computeAuditHmac now returns both signature and keyVersion so
// callers can store the version alongside the signature for rotation-safe verification.
export function computeAuditHmac(
  entry: { action: string; userId?: string; resourceId?: string; details?: unknown; createdAt: Date | string }
): { signature: string; keyVersion: string } | null {
  const active = getActiveSigningKey();
  if (!active) return null;
  const payload = JSON.stringify({
    action: entry.action, userId: entry.userId ?? null, resourceId: entry.resourceId ?? null,
    details: entry.details ?? null, createdAt: new Date(entry.createdAt).toISOString(),
  });
  const signature = createHmac('sha256', active.key).update(payload).digest('hex');
  return { signature, keyVersion: active.version };
}

/** Verify an existing HMAC signature using the key indicated by hmacKeyVersion. */
export function verifyAuditHmac(
  entry: { action: string; userId?: string; resourceId?: string; details?: unknown; createdAt: Date | string },
  signature: string,
  hmacKeyVersion?: string,
): boolean {
  const key = getVerificationKey(hmacKeyVersion);
  if (!key) return false;
  const payload = JSON.stringify({
    action: entry.action, userId: entry.userId ?? null, resourceId: entry.resourceId ?? null,
    details: entry.details ?? null, createdAt: new Date(entry.createdAt).toISOString(),
  });
  const expected = createHmac('sha256', key).update(payload).digest('hex');
  return expected === signature;
}

export interface IAuditLog {
  _id: mongoose.Types.ObjectId;
  userId?: mongoose.Types.ObjectId | string;
  action: string;
  resource?: string;
  resourceId?: string;
  details?: unknown;
  ip?: string;
  userAgent?: string;
  chainHash?: string;
  hmacSignature?: string;
  // MED-004 FIX: key version stored alongside signature for rotation-safe verification
  hmacKeyVersion?: string;
  seq?: number;
  createdAt: Date;
  updatedAt: Date;
}

const _parsedTTL = parseInt(process.env['AUDIT_LOG_TTL_SECONDS'] ?? '');
const MIN_AUDIT_TTL = 30 * 24 * 3600;
const AUDIT_TTL_S = (!isNaN(_parsedTTL) && _parsedTTL >= MIN_AUDIT_TTL) ? _parsedTTL : 365 * 24 * 3600;

const AuditLogSchema = new mongoose.Schema({
  userId:        { type: mongoose.Schema.Types.Mixed, ref: 'User', index: true },
  action:        { type: String, required: true, index: true },
  resource:      String,
  resourceId:    String,
  details:       mongoose.Schema.Types.Mixed,
  ip:            String,
  userAgent:     String,
  chainHash:     { type: String },
  hmacSignature: { type: String },
  // MED-004 FIX: version tag for rotation-safe HMAC verification
  hmacKeyVersion: { type: String },
  seq:           { type: Number, index: true },
}, { timestamps: true });

AuditLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: AUDIT_TTL_S });
AuditLogSchema.index({ userId: 1, action: 1 }, { sparse: true });

export const AuditLog = (mongoose.models['AuditLog'] || mongoose.model<IAuditLog>('AuditLog', AuditLogSchema)) as mongoose.Model<IAuditLog>;

export async function createAuditLogEntry(data: {
  userId?: string; action: string; resource?: string; resourceId?: string;
  details?: unknown; ip?: string; userAgent?: string;
}): Promise<void> {
  try {
    const last = await AuditLog.findOne({}).sort({ createdAt: -1 }).select('chainHash').lean() as { chainHash?: string } | null;
    const prevHash = last?.chainHash ?? AUDIT_GENESIS_HASH;
    const now = new Date();
    const chainHash = computeAuditChainHash(prevHash, {
      action: data.action, userId: data.userId, resourceId: data.resourceId,
      details: data.details, createdAt: now,
    });
    // MED-004 FIX: computeAuditHmac now returns { signature, keyVersion } so we
    // store both — enabling the verifier to select the correct key per-entry.
    const hmacResult = computeAuditHmac({
      action: data.action, userId: data.userId, resourceId: data.resourceId,
      details: data.details, createdAt: now,
    });
    await AuditLog.create({
      ...data, createdAt: now, chainHash,
      seq: await nextSeq('auditlog'),
      ...(hmacResult ? { hmacSignature: hmacResult.signature, hmacKeyVersion: hmacResult.keyVersion } : {}),
    });
  } catch (e) {
    const { logger } = await import('@/lib/logger');
    logger.error('[AuditLog] createAuditLogEntry failed', { action: data.action, error: String(e) });
  }
}

// ── PAGINATED integrity check — fixes loading 10k docs into memory ─
// PERF-FIX (Hemaxxx1): verifyAuditLogIntegrity now uses cursor-based pagination
// (BATCH_SIZE=500) instead of a single .find().limit(10000). This keeps memory
// usage flat regardless of audit log size.
// MED-004 FIX (Hemaxxx18): HMAC verification now uses verifyAuditHmac() which
// resolves the correct key per-entry via hmacKeyVersion — rotation-safe.
export async function verifyAuditLogIntegrity(options?: { limit?: number; filter?: Record<string, unknown> }): Promise<{
  valid: boolean; status: 'ok' | 'degraded' | 'invalid';
  checked: number; breaks: Array<{ entryId: string; action: string; issue: string }>;
  hmacChecked: boolean; nextCursor: string | null;
}> {
  const BATCH_SIZE = 500;
  const maxTotal   = options?.limit ?? 10_000;
  const baseFilter = options?.filter ?? {};
  // MED-004 FIX: HMAC is available when either key (current or legacy) is configured
  const hmacAvailable = !!(process.env['AUDIT_SIGNING_KEY'] || process.env['AUDIT_HMAC_SECRET']);
  const breaks: Array<{ entryId: string; action: string; issue: string }> = [];

  let prevHash = AUDIT_GENESIS_HASH;
  let prevSeq: number | null = null;
  let checked = 0;
  let lastId: string | null = null;

  while (checked < maxTotal) {
    const batchFilter = lastId
      ? { ...baseFilter, _id: { $gt: new mongoose.Types.ObjectId(lastId) } }
      : baseFilter;

    // MED-004 FIX: select hmacKeyVersion alongside hmacSignature
    const batch = await AuditLog.find(batchFilter)
      .sort({ seq: 1, createdAt: 1 })
      .limit(Math.min(BATCH_SIZE, maxTotal - checked))
      .select('_id action userId resourceId details createdAt chainHash hmacSignature hmacKeyVersion seq')
      .lean() as Array<{
        _id: { toString(): string }; action: string; userId?: string; resourceId?: string;
        details?: unknown; createdAt: Date; chainHash?: string; hmacSignature?: string;
        hmacKeyVersion?: string; seq?: number;
      }>;

    if (batch.length === 0) break;

    for (const entry of batch) {
      const entryId = entry._id.toString();
      const expectedChainHash = computeAuditChainHash(prevHash, {
        action: entry.action, userId: entry.userId?.toString(),
        resourceId: entry.resourceId, details: entry.details, createdAt: entry.createdAt,
      });
      if (entry.chainHash && entry.chainHash !== expectedChainHash) {
        breaks.push({ entryId, action: entry.action, issue: 'chainHash_mismatch' });
      }
      if (typeof entry.seq === 'number') {
        if (prevSeq !== null && entry.seq !== prevSeq + 1) {
          breaks.push({ entryId, action: entry.action, issue: `sequence_gap — expected ${prevSeq + 1}, got ${entry.seq}` });
        }
        prevSeq = entry.seq;
      }
      // MED-004 FIX: use verifyAuditHmac() which selects the correct key by
      // hmacKeyVersion — pre-rotation entries (v1/undefined) use AUDIT_HMAC_SECRET,
      // post-rotation entries (v2) use AUDIT_SIGNING_KEY. No false positives on rotation.
      if (entry.hmacSignature) {
        const valid = verifyAuditHmac(
          { action: entry.action, userId: entry.userId?.toString(),
            resourceId: entry.resourceId, details: entry.details, createdAt: entry.createdAt },
          entry.hmacSignature,
          entry.hmacKeyVersion,
        );
        if (!valid) {
          breaks.push({ entryId, action: entry.action, issue: 'hmac_mismatch' });
        }
      }
      prevHash = entry.chainHash ?? expectedChainHash;
    }

    checked += batch.length;
    lastId = batch.at(-1)?._id.toString() ?? lastId;
    if (batch.length < BATCH_SIZE) break;
  }

  return {
    valid:       breaks.length === 0,
    status:      !hmacAvailable ? 'degraded' : breaks.length === 0 ? 'ok' : 'invalid',
    checked,
    breaks,
    hmacChecked: hmacAvailable,
    nextCursor:  lastId,
  };
}

// ── Secret Rotation Audit Log ─────────────────────────────────────
const ROTATION_AUDIT_TTL_S = 365 * 24 * 60 * 60;
interface ISecretRotationAuditLog { name: string; version: number; rotatedAt: Date; initiator: string; success: boolean; error?: string; }
const SecretRotationAuditLogSchema = new mongoose.Schema(
  { name: { type: String, required: true, index: true }, version: { type: Number, required: true },
    rotatedAt: { type: Date, required: true, index: true }, initiator: { type: String, required: true },
    success: { type: Boolean, required: true }, error: { type: String } },
  { timestamps: false, versionKey: false }
);
SecretRotationAuditLogSchema.index({ name: 1, rotatedAt: -1 }, { name: 'secret_rotation_by_name_time' });
SecretRotationAuditLogSchema.index({ rotatedAt: 1 }, { expireAfterSeconds: ROTATION_AUDIT_TTL_S, name: 'rotation_audit_ttl' });
export const SecretRotationAuditLog = (mongoose.models['SecretRotationAuditLog'] || mongoose.model<ISecretRotationAuditLog>('SecretRotationAuditLog', SecretRotationAuditLogSchema)) as mongoose.Model<ISecretRotationAuditLog>;
