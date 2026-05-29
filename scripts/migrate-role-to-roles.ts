// scripts/migrate-role-to-roles.ts — Hemaxxx15
//
// ARCH-02 Migration: Remove legacy `role` (String) field from all user documents.
//
// Background:
//   Prior to Hemaxxx15, the User collection had two fields:
//     - `role`  (String)  — legacy convenience field, synced by pre-save hook
//     - `roles` (Array)   — source of truth for RBAC
//   Hemaxxx15 removes `role` from the Mongoose schema entirely.
//   This script backfills any documents where `role` exists and `roles` is missing
//   or empty, then unsets the `role` field from all documents.
//
// Run ONCE after deploying Hemaxxx15 code:
//   npx ts-node --project tsconfig.json scripts/migrate-role-to-roles.ts
//
// The script is idempotent — safe to re-run.
// Estimated time: < 1 second for < 100k users; test on staging first.

import mongoose from 'mongoose';

const VALID_ROLES = ['admin', 'manager', 'staff', 'support', 'customer'] as const;
type UserRole = typeof VALID_ROLES[number];

async function main() {
  const uri = process.env.MONGODB_URI;
  if (!uri) {
    console.error('MONGODB_URI env var is required');
    process.exit(1);
  }

  await mongoose.connect(uri);
  console.log('Connected to MongoDB');

  const db = mongoose.connection.db;
  if (!db) throw new Error('No db connection');
  const users = db.collection('users');

  // Step 1: For any document that has a valid `role` but an empty/missing `roles`,
  // backfill `roles` from `role` so no RBAC data is lost.
  const backfillResult = await users.updateMany(
    {
      role: { $in: VALID_ROLES },
      $or: [{ roles: { $exists: false } }, { roles: { $size: 0 } }],
    },
    [
      // Aggregation pipeline update: set roles = [role]
      { $set: { roles: ['$role'] } },
    ],
  );
  console.log(`Backfilled roles[] from role for ${backfillResult.modifiedCount} documents`);

  // Step 2: Unset the legacy `role` field from ALL documents.
  const unsetResult = await users.updateMany(
    { role: { $exists: true } },
    { $unset: { role: '' } },
  );
  console.log(`Removed legacy 'role' field from ${unsetResult.modifiedCount} documents`);

  // Verify: no documents should have `role` remaining
  const remaining = await users.countDocuments({ role: { $exists: true } });
  if (remaining > 0) {
    console.error(`WARNING: ${remaining} documents still have a 'role' field after migration`);
    process.exit(1);
  }

  console.log('Migration complete. The `role` field has been removed from all user documents.');
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
