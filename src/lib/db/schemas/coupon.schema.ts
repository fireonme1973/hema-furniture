// src/lib/db/schemas/coupon.schema.ts — Hemaxxx1
import mongoose from 'mongoose';

export interface ICoupon {
  _id: mongoose.Types.ObjectId;
  code: string;
  type: 'percentage' | 'fixed';
  value: number;
  minOrderValue: number;
  maxUses?: number;
  usedCount: number;
  perUserLimit: number;
  usedBy: mongoose.Types.ObjectId[];
  expiresAt?: Date;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

const CouponSchema = new mongoose.Schema({
  code:          { type: String, required: true, unique: true, uppercase: true },
  type:          { type: String, enum: ['percentage','fixed'], required: true },
  value:         { type: Number, required: true },
  minOrderValue: { type: Number, default: 0 },
  maxUses:       { type: Number },
  usedCount:     { type: Number, default: 0 },
  perUserLimit:  { type: Number, default: 1 },
  usedBy:        [{ type: mongoose.Schema.Types.ObjectId, ref: 'User', index: true }],
  expiresAt:     Date,
  isActive:      { type: Boolean, default: true },
}, { timestamps: true });

export const Coupon = (mongoose.models['Coupon'] || mongoose.model<ICoupon>('Coupon', CouponSchema)) as mongoose.Model<ICoupon>;
