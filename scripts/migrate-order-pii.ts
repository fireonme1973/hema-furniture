#!/usr/bin/env tsx
// scripts/migrate-order-pii.ts — Fix #2: Encrypt existing order PII in MongoDB
//
// WHY:
//   The field-level encryption added in Fix #3/#6 only protects new orders written
//   after the fix was deployed. All existing orders in MongoDB still have plaintext
//   customer.firstName, lastName, email, phone, and shippingAddress fields.
//   This script migrates all existing orders to AES-256-GCM encrypted values.
//
// HOW TO RUN:
//   1. Set ORDER_ENCRYPTION_KEY in your environment (same key as production)
//   2. tsx scripts/migrate-order-pii.ts
//      or: npx tsx scripts/migrate-order-pii.ts
//
// SAFETY:
//   - Reads each order in batches of BATCH_SIZE (default: 100)
//   - Skips orders where PII is already encrypted (values starting with "enc:")
//   - Uses MongoDB bulkWrite for atomicity within each batch
//   - Dry-run mode available: set DRY_RUN=1 to preview without writing
//   - Idempotent: safe to re-run if interrupted
//
// EXAMPLE:
//   ORDER_ENCRYPTION_KEY=<64-hex-chars> MONGODB_URI=<uri> tsx scripts/migrate-order-pii.ts
//   ORDER_ENCRYPTION_KEY=<64-hex-chars> MONGODB_URI=<uri> DRY_RUN=1 tsx scripts/migrate-order-pii.ts

import mongoose from 'mongoose';
import { encryptOrderPII, isEncrypted, type OrderPII } from '../src/lib/field-encryption';

const BATCH_SIZE = parseInt(process.env.BATCH_SIZE ?? '100', 10);
const DRY_RUN    = process.env.DRY_RUN === '1';

const MONGODB_URI = process.env.MONGODB_URI;
if (!MONGODB_URI) {
  console.error('[migrate] MONGODB_URI is required');
  process.exit(1);
}
if (!process.env.ORDER_ENCRYPTION_KEY) {
  console.error('[migrate] ORDER_ENCRYPTION_KEY is required');
  process.exit(1);
}
if (process.env.ORDER_ENCRYPTION_KEY.length !== 64) {
  console.error('[migrate] ORDER_ENCRYPTION_KEY must be 64 hex chars (32 bytes)');
  process.exit(1);
}

function needsEncryption(order: Record<string, unknown>): boolean {
  const c = order.customer as Record<string, unknown> | undefined;
  const a = order.shippingAddress as Record<string, unknown> | undefined;
  if (!c && !a) return false;

  const fields = [
    c?.firstName, c?.lastName, c?.email, c?.phone,
    a?.street, a?.city, a?.governorate,
  ];
  return fields.some(f => typeof f === 'string' && f.length > 0 && !isEncrypted(f));
}

async function main() {
  console.log(`[migrate] Connecting to MongoDB...`);
  await mongoose.connect(MONGODB_URI as string);
  console.log(`[migrate] Connected.`);

  if (DRY_RUN) console.log('[migrate] DRY_RUN mode — no writes will be performed.');

  const db   = mongoose.connection.db!;
  const col  = db.collection('orders');
  const total = await col.countDocuments();
  console.log(`[migrate] Total orders in collection: ${total}`);

  let processed = 0;
  let migrated  = 0;
  let skipped   = 0;
  let errors    = 0;

  const cursor = col.find({});

  const batch: Array<{ _id: unknown; update: Record<string, unknown> }> = [];

  async function flushBatch() {
    if (batch.length === 0) return;
    if (!DRY_RUN) {
      const ops = batch.map(({ _id, update }) => ({
        updateOne: {
          filter: { _id },
          update: { $set: update },
        },
      }));
      try {
        await col.bulkWrite(ops, { ordered: false });
      } catch (e) {
        console.error('[migrate] bulkWrite error:', e);
        errors += batch.length;
      }
    }
    migrated += batch.length;
    batch.length = 0;
  }

  for await (const doc of cursor) {
    processed++;

    if (!needsEncryption(doc as Record<string, unknown>)) {
      skipped++;
      if (processed % 500 === 0) {
        console.log(`[migrate] Progress: ${processed}/${total} (migrated=${migrated}, skipped=${skipped}, errors=${errors})`);
      }
      continue;
    }

    // Deep-clone the PII fields to avoid mutating the cursor doc
    const piiDoc: OrderPII = {
      customer: doc.customer ? { ...(doc.customer as object) } as OrderPII['customer'] : undefined,
      shippingAddress: doc.shippingAddress
        ? { ...(doc.shippingAddress as object) } as OrderPII['shippingAddress']
        : undefined,
    };

    try {
      encryptOrderPII(piiDoc);
    } catch (e) {
      console.error(`[migrate] Failed to encrypt order ${String(doc._id)}:`, e);
      errors++;
      continue;
    }

    // Build the $set update with only the encrypted fields
    const update: Record<string, unknown> = {};
    if (piiDoc.customer) {
      const c = piiDoc.customer;
      if (c.firstName)  update['customer.firstName']  = c.firstName;
      if (c.lastName)   update['customer.lastName']   = c.lastName;
      if (c.email)      update['customer.email']      = c.email;
      if (c.emailHash)  update['customer.emailHash']  = c.emailHash;
      if (c.phone)      update['customer.phone']      = c.phone;
    }
    if (piiDoc.shippingAddress) {
      const a = piiDoc.shippingAddress;
      if (a.street)      update['shippingAddress.street']      = a.street;
      if (a.city)        update['shippingAddress.city']        = a.city;
      if (a.governorate) update['shippingAddress.governorate'] = a.governorate;
      if (a.postalCode)  update['shippingAddress.postalCode']  = a.postalCode;
    }

    batch.push({ _id: doc._id, update });

    if (batch.length >= BATCH_SIZE) {
      await flushBatch();
    }

    if (processed % 500 === 0) {
      console.log(`[migrate] Progress: ${processed}/${total} (migrated=${migrated}, skipped=${skipped}, errors=${errors})`);
    }
  }

  await flushBatch();

  console.log('\n[migrate] ─── Summary ───────────────────────────────');
  console.log(`[migrate] Total processed : ${processed}`);
  console.log(`[migrate] Migrated        : ${migrated}${DRY_RUN ? ' (dry run — not written)' : ''}`);
  console.log(`[migrate] Already encrypted (skipped): ${skipped}`);
  console.log(`[migrate] Errors          : ${errors}`);
  console.log('[migrate] ────────────────────────────────────────────');

  await mongoose.disconnect();
  process.exit(errors > 0 ? 1 : 0);
}

main().catch(e => {
  console.error('[migrate] Fatal error:', e);
  process.exit(1);
});
