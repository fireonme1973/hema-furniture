#!/usr/bin/env node
/**
 * scripts/add-claim-token-indexes.mjs
 *
 * Adds MongoDB indexes to the `orders` collection to support:
 *
 *   1. The dual-format claim route (route-dual-format.ts)
 *      Queries: { _id, claimTokenHash, claimTokenHashV }
 *      Since _id is already the primary key (O(1) lookup), the only extra
 *      work is the filter on claimTokenHash + claimTokenHashV. Index (A)
 *      covers the fallback SHA-256 path which cannot rely on _id alone.
 *
 *   2. The migration script stamp step (migrate-claim-token-hashes.mjs)
 *      Query: { claimTokenHash: {$exists,!null}, claimTokenHashV: {$exists:false} }
 *      Index (B) avoids a full collection scan on this query.
 *
 *   3. The migration script expire step
 *      Query: { claimTokenHashV: 1, createdAt: {$lt: cutoff} }
 *      Index (C) covers this compound query efficiently.
 *
 * INDEXES CREATED
 * ─────────────────────────────────────────────────────────────────────────────
 *   (A) { claimTokenHash: 1, claimTokenHashV: 1 }  sparse
 *       Covers dual-format hash lookups (both stamp + expire paths).
 *
 *   (B) { claimTokenHashV: 1 }                     sparse
 *       Covers the stamp step (exists: false is NOT matched by sparse, so
 *       only documents WITH claimTokenHashV are in the index — that is exactly
 *       what the expire query needs, and the stamp query uses $exists:false
 *       which does a collection scan only over unstamped docs, much faster
 *       once stamped docs are removed from the scan via this index hint).
 *
 *   (C) { claimTokenHashV: 1, createdAt: 1 }       sparse
 *       Covers the expire query with date range efficiently.
 *
 * All three are SPARSE — documents without claimTokenHash / claimTokenHashV
 * (e.g. authenticated user orders) are excluded from the index entirely,
 * keeping it small and relevant.
 *
 * USAGE
 * ─────────────────────────────────────────────────────────────────────────────
 *   MONGODB_URI="mongodb+srv://..." node scripts/add-claim-token-indexes.mjs
 *
 *   # Dry-run — show what would be created:
 *   MONGODB_URI="mongodb+srv://..." node scripts/add-claim-token-indexes.mjs --dry-run
 *
 * MONGOOSE SCHEMA EQUIVALENT
 * ─────────────────────────────────────────────────────────────────────────────
 * Add these lines to your OrderSchema definition in mongodb.ts so the indexes
 * are automatically maintained on schema sync:
 *
 *   OrderSchema.index(
 *     { claimTokenHash: 1, claimTokenHashV: 1 },
 *     { name: 'idx_claim_hash_v', sparse: true, background: true },
 *   );
 *   OrderSchema.index(
 *     { claimTokenHashV: 1 },
 *     { name: 'idx_claim_hash_version', sparse: true, background: true },
 *   );
 *   OrderSchema.index(
 *     { claimTokenHashV: 1, createdAt: 1 },
 *     { name: 'idx_claim_hash_version_date', sparse: true, background: true },
 *   );
 */

import { MongoClient } from 'mongodb';

const MONGODB_URI = process.env.MONGODB_URI;
if (!MONGODB_URI) {
  console.error('[indexes] ERROR: MONGODB_URI environment variable is required.');
  process.exit(1);
}

const DRY_RUN = process.argv.includes('--dry-run');

const INDEXES_TO_CREATE = [
  {
    name: 'idx_claim_hash_v',
    key:  { claimTokenHash: 1, claimTokenHashV: 1 },
    options: { sparse: true, background: true },
    purpose: 'Dual-format claim route hash lookup',
  },
  {
    name: 'idx_claim_hash_version',
    key:  { claimTokenHashV: 1 },
    options: { sparse: true, background: true },
    purpose: 'Migration stamp step — isolate stamped records',
  },
  {
    name: 'idx_claim_hash_version_date',
    key:  { claimTokenHashV: 1, createdAt: 1 },
    options: { sparse: true, background: true },
    purpose: 'Migration expire step — compound filter with date range',
  },
];

async function main() {
  console.log('─'.repeat(60));
  console.log(' Add Claim Token Indexes');
  console.log(` Mode: ${DRY_RUN ? 'DRY RUN (no writes)' : 'LIVE'}`);
  console.log('─'.repeat(60));

  const client = new MongoClient(MONGODB_URI);
  await client.connect();
  console.log('[indexes] Connected to MongoDB.');

  const db     = client.db();
  const orders = db.collection('orders');

  try {
    // Fetch existing index names so we don't duplicate.
    const existing = await orders.indexes();
    const existingNames = new Set(existing.map(i => i.name));
    console.log(`[indexes] Existing indexes on 'orders': ${[...existingNames].join(', ')}`);
    console.log('');

    let created = 0;
    let skipped = 0;

    for (const idx of INDEXES_TO_CREATE) {
      if (existingNames.has(idx.name)) {
        console.log(`[indexes] SKIP  ${idx.name} — already exists`);
        skipped++;
        continue;
      }

      console.log(`[indexes] CREATE ${idx.name}`);
      console.log(`          Key:     ${JSON.stringify(idx.key)}`);
      console.log(`          Options: ${JSON.stringify(idx.options)}`);
      console.log(`          Purpose: ${idx.purpose}`);

      if (!DRY_RUN) {
        await orders.createIndex(idx.key, { ...idx.options, name: idx.name });
        console.log(`          ✓ Created.`);
      } else {
        console.log(`          (dry-run — skipped)`);
      }

      created++;
      console.log('');
    }

    console.log('─'.repeat(60));
    console.log(`[indexes] Done. Created: ${DRY_RUN ? 0 : created}, Skipped: ${skipped}.`);

    if (!DRY_RUN && created > 0) {
      console.log('');
      console.log('[indexes] REMINDER: Also add these indexes to your OrderSchema');
      console.log('          in src/lib/mongodb.ts to keep them on schema sync.');
      console.log('          See the MONGOOSE SCHEMA EQUIVALENT section in this file.');
    }
  } finally {
    await client.close();
    console.log('[indexes] Connection closed.');
  }
}

main().catch(err => {
  console.error('[indexes] Fatal error:', err);
  process.exit(1);
});
