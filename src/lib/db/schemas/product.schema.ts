// src/lib/db/schemas/product.schema.ts — Hemaxxx1
// Extracted from the monolithic mongodb.ts (God-File architecture fix).

import mongoose from 'mongoose';

export interface IProduct {
  _id: mongoose.Types.ObjectId;
  slug: string;
  nameEn: string;
  nameAr: string;
  descEn?: string;
  descAr?: string;
  price: number;
  oldPrice?: number;
  category: { main: string; sub?: string };
  images: string[];
  variants?: Array<{
    sku?: string;
    name?: string;
    price?: number;
    stock: number;
    attributes?: { size?: string; color?: string; material?: string };
    images?: string[];
  }>;
  stock: number;
  sku?: string;
  badge?: string | null;
  rating: number;
  reviewCount: number;
  material?: string;
  materialAr?: string;
  colors: string[];
  relatedProducts?: mongoose.Types.ObjectId[];
  brand?: string;
  dimensions?: { width?: number; depth?: number; height?: number; unit?: string };
  weight?: number;
  warrantyYears?: number;
  tags: string[];
  isActive: boolean;
  isFeatured: boolean;
  metaTitle?: string;
  metaDesc?: string;
  createdAt: Date;
  updatedAt: Date;
}

const ProductSchema = new mongoose.Schema({
  slug:         { type: String, required: true, unique: true },
  nameEn:       { type: String, required: true, trim: true },
  nameAr:       { type: String, required: true, trim: true },
  descEn:       { type: String, default: '' },
  descAr:       { type: String, default: '' },
  price:        { type: Number, required: true, min: 0 },
  oldPrice:     { type: Number, min: 0 },
  category: {
    main: { type: String, enum: ['living','bedroom','dining','office','outdoor'], required: true, index: true },
    sub:  { type: String, enum: [
      'sofas','armchairs','coffee-tables','tv-units','shelving',
      'beds','wardrobes','nightstands','dressers','mirrors',
      'dining-tables','dining-chairs','buffets','bar-stools',
      'desks','office-chairs','bookcases','filing-cabinets',
      'garden-sets','sun-loungers','planters','outdoor-sofas',
    ], index: true },
  },
  images: [{ type: String }],
  variants: [{
    sku:   { type: String, unique: true, sparse: true },
    name:  { type: String },
    price: { type: Number },
    stock: { type: Number, default: 0, min: 0 },
    attributes: { size: String, color: String, material: String },
    images: [{ type: String }],
  }],
  stock:        { type: Number, default: 0, min: 0 },
  sku:          { type: String, unique: true, sparse: true },
  badge:        { type: String, enum: ['New','Sale','Best Seller','Limited', null] },
  rating:       { type: Number, default: 0, min: 0, max: 5 },
  reviewCount:  { type: Number, default: 0 },
  material:     { type: String },
  materialAr:   { type: String },
  colors:       [{ type: String }],
  relatedProducts: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Product', validate: {
    validator: (v: mongoose.Types.ObjectId[]) => v.length <= 20,
    message: 'relatedProducts cannot exceed 20 items',
  } }],
  brand:        { type: String, index: true },
  dimensions: {
    width: Number, depth: Number, height: Number,
    unit: { type: String, enum: ['cm','inch'], default: 'cm' },
  },
  weight:        { type: Number },
  warrantyYears: { type: Number, default: 1 },
  tags:          [{ type: String }],
  isActive:      { type: Boolean, default: true, index: true },
  isFeatured:    { type: Boolean, default: false, index: true },
  metaTitle:     { type: String },
  metaDesc:      { type: String },
}, { timestamps: true });

// Text index for bilingual search (Arabic + English)
ProductSchema.index({ nameEn: 'text', nameAr: 'text', descEn: 'text' }, {
  weights: { nameEn: 10, nameAr: 10, descEn: 1 },
  name: 'product_text_search',
  default_language: 'none',
});

// Performance indexes
ProductSchema.index({ price: 1 });
ProductSchema.index({ 'category.main': 1, price: 1 });
ProductSchema.index({ 'category.main': 1, rating: -1 });
ProductSchema.index({ rating: -1 });
ProductSchema.index({ createdAt: -1 });

// ARCH-FIX (Hemaxxx1): Added brand compound index for O(log n) brand lookups.
// Previously brand filter used regex causing full collection scans.
// Now brand equality queries hit this index directly.
ProductSchema.index({ brand: 1, isActive: 1 });

export const Product = (mongoose.models['Product'] || mongoose.model<IProduct>('Product', ProductSchema)) as mongoose.Model<IProduct>;
