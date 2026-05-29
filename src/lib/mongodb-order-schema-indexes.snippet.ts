// mongodb-order-schema-indexes.snippet.ts
//
// Add these three index declarations to your OrderSchema in src/lib/mongodb.ts
// so that the claim-token indexes are created automatically on schema sync.
//
// Paste them right after the OrderSchema definition, before:
//   export const Order = mongoose.models.Order ?? ...
//
// WHY SPARSE?
//   Sparse indexes only contain entries for documents that have the indexed
//   field. Orders placed by authenticated users never get a claimTokenHash,
//   so they are excluded entirely — keeping these indexes small.
//
// WHY BACKGROUND?
//   Background index builds allow reads/writes during creation. On a large
//   collection this prevents a blocking index build from pausing the app.
//   (MongoDB 4.2+ builds are always non-blocking; the flag is ignored but
//    harmless on newer versions.)

// ── Paste below your OrderSchema field definitions ────────────────────────────

OrderSchema.index(
  { claimTokenHash: 1, claimTokenHashV: 1 },
  {
    name:       'idx_claim_hash_v',
    sparse:     true,
    background: true,
    comment:    'Dual-format claim route hash lookup (SHA-256 + HMAC transition)',
  },
);

OrderSchema.index(
  { claimTokenHashV: 1 },
  {
    name:       'idx_claim_hash_version',
    sparse:     true,
    background: true,
    comment:    'Migration stamp step — isolate versioned claim hash records',
  },
);

OrderSchema.index(
  { claimTokenHashV: 1, createdAt: 1 },
  {
    name:       'idx_claim_hash_version_date',
    sparse:     true,
    background: true,
    comment:    'Migration expire step — compound filter: version + date range',
  },
);

// ── Also add claimTokenHashV to your OrderSchema field definitions ─────────────
// If your schema doesn't already have it, add this field:
//
//   claimTokenHashV: {
//     type:    Number,          // 1 = SHA-256 (legacy), 2 = HMAC-SHA256 (current)
//     sparse:  true,
//     select:  false,
//     comment: 'Hash algorithm version for claimTokenHash. Set by migration script (v1) or order creation (v2).',
//   },
