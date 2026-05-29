// src/lib/db/schemas/review.schema.ts — Hemaxxx1
import mongoose from 'mongoose';

export interface IReview {
  _id: mongoose.Types.ObjectId;
  productId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId | string;
  userName: string;
  rating: number;
  title?: string;
  body: string;
  images: string[];
  isVerifiedPurchase: boolean;
  isApproved: boolean;
  helpful: number;
  createdAt: Date;
  updatedAt: Date;
}

const ReviewSchema = new mongoose.Schema({
  productId:          { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
  userId:             { type: mongoose.Schema.Types.Mixed, ref: 'User', required: true },
  userName:           { type: String, required: true },
  rating:             { type: Number, required: true, min: 1, max: 5 },
  title:              String,
  body:               { type: String, required: true },
  images:             [String],
  isVerifiedPurchase: { type: Boolean, default: false },
  isApproved:         { type: Boolean, default: false },
  helpful:            { type: Number, default: 0 },
}, { timestamps: true });

ReviewSchema.index({ productId: 1, userId: 1 }, { unique: true });

export const Review = (mongoose.models['Review'] || mongoose.model<IReview>('Review', ReviewSchema)) as mongoose.Model<IReview>;
