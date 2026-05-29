// src/lib/db/schemas/misc.schema.ts — Hemaxxx2
// BUG-013 FIX (Hemaxxx2): Removed duplicate slug index from CategorySchema.
//   The inline unique: true on the slug field already creates a unique index.
//   causing Mongoose to emit a 'duplicate index' warning on every DB connection startup.
// Smaller schemas: NewsletterSubscriber, Category.
// Extracted from monolithic mongodb.ts (God-File architecture fix).

import mongoose from 'mongoose';

// ── Newsletter Subscriber ─────────────────────────────────────────
const NewsletterSubscriberSchema = new mongoose.Schema(
  {
    email:        { type: String, required: true, unique: true, lowercase: true, trim: true },
    subscribedAt: { type: Date, default: Date.now },
    isActive:     { type: Boolean, default: true },
    source:       { type: String, default: 'website' },
    lang:         { type: String, enum: ['en', 'ar'], default: 'en' },
  },
  { timestamps: true },
);
NewsletterSubscriberSchema.index({ isActive: 1 });

export const NewsletterSubscriber =
  mongoose.models['NewsletterSubscriber'] ||
  mongoose.model('NewsletterSubscriber', NewsletterSubscriberSchema);

// ── Category ──────────────────────────────────────────────────────
const CategorySchema = new mongoose.Schema({
  slug:      { type: String, required: true, unique: true, trim: true, lowercase: true },
  nameEn:    { type: String, required: true, maxlength: 100 },
  nameAr:    { type: String, required: true, maxlength: 100 },
  isActive:  { type: Boolean, default: true },
  sortOrder: { type: Number, default: 0 },
}, { timestamps: true });

// BUG-013 FIX: duplicate slug index removed — unique: true on the field definition is sufficient.
CategorySchema.index({ isActive: 1, sortOrder: 1 });

export const Category =
  mongoose.models['Category'] || mongoose.model('Category', CategorySchema);
