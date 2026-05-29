#!/usr/bin/env node
/**
 * scripts/migrate-claim-token-hashes.mjs
 *
 * CONTEXT
 * ─────────────────────────────────────────────────────────────────────────────
 * The claim-token fix (FIX MED-6) changed the hashing algorithm for
 * claimTokenHash from:
 *   SHA-256(token)            → easy to brute-force if DB is leaked
 * to:
 *   HMAC-SHA256(secret, token) → requires the application secret to attack
 *
 * WHY WE CANNOT DIRECTLY RE-HASH EXISTING RECORDS
 * ─────────────────────────────────────────────────────────────────────────────
 * We stored the HASH of the claim token, not the token itself (good!).
 * A hash is a one-way function — we cannot recover the original JWT from the
 * stored SHA-256 digest and then re-hash it with HMAC.
 *
 * MIGRATION STRATEGY (dual-format transition)
 * ─────────────────────────────────────────────────────────────────────────────
 * 1. This script stamps all existing orders that have a claimTokenHash but
 *    no claimTokenHashV field with { claimTokenHashV: 1 } (= SHA-256 format).
 *
 * 2. New orders created after the fix is deployed get { claimTokenHashV: 2 }
 *    (= HMAC-SHA256 format) automatically (set in the orders POST handler).
 *
 * 3. The updated claim route (claim-route-dual.mjs, shipped alongside this
 *    script) checks claimTokenHashV to decide which algorithm to verify with:
 *      • claimTokenHashV === 2  → verify with HMAC-SHA256 (new, secure)
 *      • claimTokenHashV === 1  → verify with SHA-256 (legacy, backwards compat)
 *      • missing                → try HMAC first, then SHA-256 (safest fallback)
 *
 * 4. After all claim tokens older than 7 days have expired (i.e. 7 days after
 *    deployment), run this script again with --expire to null-out all
 *    remaining claimTokenHashV:1 records — they are already past their TTL.
 *
 * USAGE
 * ─────────────────────────────────────────────────────────────────────────────
 *   # Step 1 — run immediately after deploying the fix (safe, additive only):
 *   MONGODB_URI="mongodb+srv://..." node scripts/migrate-claim-token-hashes.mjs
 *
 *   # Step 2 — run 7+ days later to clean up legacy records (--expire flag):
 *   MONGODB_URI="mongodb+srv://..." node scripts/migrate-claim-token-hashes.mjs --expire
 *
 *   # Dry-run (no writes):
 *   MONGODB_URI="mongodb+srv://..." node scripts/migrate-claim-token-hashes.mjs --dry-run
 *
 * ENVIRONMENT
 * ─────────────────────────────────────────────────────────────────────────────
 *   MONGODB_URI   — required, full connection string
 *   BATCH_SIZE    — optional, default 500
 */

import { MongoClient } from 'mongodb';

const MONGODB_URI = process.env.MONGODB_URI;
if (!MONGODB_URI) {
  console.error('[migrate] ERROR: MONGODB_URI environment variable is required.');
  process.exit(1);
}

const BATCH_SIZE  = parseInt(process.env.BATCH_SIZE ?? '500', 10);
const DRY_RUN     = process.argv.includes('--dry-run');
const EXPIRE_MODE = process.argv.includes('--expire');

// Claim tokens expire after 7 days. Any order created more than 7 days ago
// has an already-expired claim link — safe to null-out in expire mode.
const CLAIM_TTL_MS = 7 * 24 * 60 * 60 * 1000;

async function main() {
  console.log('─'.repeat(60));
  console.log(' Claim Token Hash Migration');
  console.log(` Mode:      ${DRY_RUN ? 'DRY RUN (no writes)' : EXPIRE_MODE ? 'EXPIRE (null legacy hashes)' : 'STAMP (mark SHA-256 records)'}`);
  console.log(` Batch size: ${BATCH_SIZE}`);
  console.log('─'.repeat(60));

  const client = new MongoClient(MONGODB_URI);
  await client.connect();
  console.log('[migrate] Connected to MongoDB.');

  const db     = client.db();
  const orders = db.collection('orders');

  try {
    if (EXPIRE_MODE) {
      await expireLegacyHashes(orders);
    } else {
      await stampSha256Records(orders);
    }
  } finally {
    await client.close();
    console.log('[migrate] Connection closed.');
  }
}

/**
 * STEP 1 — Stamp all existing SHA-256 hashes with claimTokenHashV: 1.
 *
 * Criteria: has claimTokenHash (non-null) AND claimTokenHashV is missing.
 * These are orders created before the fix was deployed.
 */
async function stampSha256Records(orders) {
  const filter = {
    claimTokenHash:  { $exists: true, $ne: null },
    claimTokenHashV: { $exists: false },
  };

  const total = await orders.countDocuments(filter);
  console.log(`[stamp] Found ${total} records to stamp with claimTokenHashV: 1 (SHA-256).`);

  if (total === 0) {
    console.log('[stamp] Nothing to do. All claimTokenHash records already have a version stamp.');
    return;
  }

  if (DRY_RUN) {
    console.log('[stamp] DRY RUN — no writes performed.');
    return;
  }

  let processed = 0;
  let errors    = 0;

  while (processed < total) {
    const batch = await orders
      .find(filter)
      .project({ _id: 1 })
      .limit(BATCH_SIZE)
      .toArray();

    if (batch.length === 0) break;

    const ids = batch.map(d => d._id);
    try {
      const result = await orders.updateMany(
        { _id: { $in: ids } },
        { $set: { claimTokenHashV: 1 } },
      );
      processed += result.modifiedCount;
      process.stdout.write(`\r[stamp] Stamped ${processed} / ${total} records...`);
    } catch (err) {
      errors++;
      console.error(`\n[stamp] Batch error: ${err.message}`);
      // Continue with next batch
    }
  }

  console.log(`\n[stamp] Done. Stamped: ${processed}, Errors: ${errors}.`);
  console.log('');
  console.log('[stamp] NEXT STEPS:');
  console.log('  1. Deploy the updated claim route that handles both claimTokenHashV:1 and :2.');
  console.log('  2. Deploy the updated orders POST handler that sets claimTokenHashV:2 for new orders.');
  console.log('  3. In 7+ days, run this script again with --expire to clean up legacy records.');
}

/**
 * STEP 2 (7+ days after deployment) — Null-out expired legacy SHA-256 records.
 *
 * Criteria: claimTokenHashV === 1 AND order created more than 7 days ago.
 * These claim tokens are past their TTL — the links are already invalid.
 * Removing the hash from the DB reduces the surface area of the old format.
 */
async function expireLegacyHashes(orders) {
  const cutoff = new Date(Date.now() - CLAIM_TTL_MS);
  const filter = {
    claimTokenHashV: 1,
    createdAt:       { $lt: cutoff },
  };

  const total = await orders.countDocuments(filter);
  console.log(`[expire] Found ${total} expired SHA-256 records (created before ${cutoff.toISOString()}).`);

  if (total === 0) {
    console.log('[expire] Nothing to do. No expired legacy records found.');
    return;
  }

  if (DRY_RUN) {
    console.log('[expire] DRY RUN — no writes performed.');
    return;
  }

  let processed = 0;
  let errors    = 0;

  while (processed < total) {
    const batch = await orders
      .find(filter)
      .project({ _id: 1 })
      .limit(BATCH_SIZE)
      .toArray();

    if (batch.length === 0) break;

    const ids = batch.map(d => d._id);
    try {
      const result = await orders.updateMany(
        { _id: { $in: ids } },
        {
          $unset: { claimTokenHash: 1, claimTokenHashV: 1 },
        },
      );
      processed += result.modifiedCount;
      process.stdout.write(`\r[expire] Cleared ${processed} / ${total} records...`);
    } catch (err) {
      errors++;
      console.error(`\n[expire] Batch error: ${err.message}`);
    }
  }

  console.log(`\n[expire] Done. Cleared: ${processed}, Errors: ${errors}.`);
  console.log('[expire] Legacy SHA-256 claim token hashes have been removed.');
}

main().catch(err => {
  console.error('[migrate] Fatal error:', err);
  process.exit(1);
});
