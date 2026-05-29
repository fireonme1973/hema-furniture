// src/lib/db/schemas/order.schema.ts — Hemaxxx1
// Extracted from the monolithic mongodb.ts (God-File architecture fix).

import mongoose from 'mongoose';
import { encryptOrderPII, decryptOrderPII, type OrderPII } from '@/lib/field-encryption';
import { nextSeq } from '@/lib/db/connection';

export interface IOrderItem {
  productId: mongoose.Types.ObjectId;
  nameEn?: string;
  nameAr?: string;
  price: number;
  quantity: number;
  image?: string;
  selectedColor?: string;
}

export interface IOrder {
  _id: mongoose.Types.ObjectId;
  orderNumber?: string;
  userId?: mongoose.Types.ObjectId | string;
  guestEmail?: string;
  customer: {
    firstName: string;
    lastName: string;
    email: string;
    emailHash?: string;
    phone: string;
  };
  shippingAddress: {
    street: string;
    city: string;
    governorate: string;
    postalCode?: string;
  };
  items: IOrderItem[];
  subtotal: number;
  shipping: number;
  discount: number;
  total: number;
  paymentMethod: string;
  // CRIT-001 FIX: literal union type mirrors the Mongoose enum exactly.
  paymentStatus: 'pending' | 'paid' | 'failed' | 'refunded' | 'refund_pending';
  paymobOrderId?: string;
  paymobTransactionId?: string;
  refundedAt?: Date;
  refundedAmount?: number;
  paymobRefundId?: string;
  status: string;
  statusHistory?: Array<{ status: string; note?: string; timestamp: Date }>;
  notes?: string;
  trackingNumber?: string;
  trackingUrl?: string;
  estimatedDelivery?: Date;
  deliveredAt?: Date;
  idempotencyKey?: string;
  claimTokenHash?: string;
  createdAt: Date;
  updatedAt: Date;
}

const OrderSchema = new mongoose.Schema({
  orderNumber: { type: String, unique: true },
  userId: {
    type: mongoose.Schema.Types.Mixed,
    ref: 'User',
    index: true,
  },
  guestEmail:   { type: String, index: true, sparse: true },
  customer: {
    firstName:  { type: String, required: true },
    lastName:   { type: String, required: true },
    email:      { type: String, required: true },
    emailHash:  { type: String, index: true, sparse: true },
    phone:      { type: String, required: true },
  },
  shippingAddress: {
    street:      { type: String, required: true },
    city:        { type: String, required: true },
    governorate: { type: String, required: true },
    postalCode:  { type: String },
  },
  items: [{
    productId:     { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    nameEn:        String,
    nameAr:        String,
    price:         { type: Number, required: true },
    quantity:      { type: Number, required: true, min: 1 },
    image:         String,
    selectedColor: String,
  }],
  subtotal:              { type: Number, required: true },
  shipping:              { type: Number, default: 0 },
  discount:              { type: Number, default: 0 },
  total:                 { type: Number, required: true },
  paymentMethod:         { type: String, enum: ['cod','card','paymob','fawry','valu'], default: 'cod' },
  // CRIT-001 FIX (Hemaxxx18): Added 'refund_pending' to paymentStatus enum.
  // The refund flow sets paymentStatus='refund_pending' while awaiting Paymob
  // confirmation, then transitions to 'refunded' on success or back to 'paid' on
  // failure. Without this value the schema rejected the transition with a
  // Mongoose ValidationError, leaving orders in a broken intermediate state.
  paymentStatus:         { type: String, enum: ['pending','paid','failed','refunded','refund_pending'], default: 'pending' },
  paymobOrderId:         String,
  paymobTransactionId:   String,
  refundedAt:            Date,
  refundedAmount:        Number,
  paymobRefundId:        String,
  status: {
    type:    String,
    enum:    ['pending','confirmed','processing','shipped','out_for_delivery','delivered','cancelled','refunded'],
    default: 'pending',
    index:   true,
  },
  statusHistory: [{
    status:    String,
    note:      String,
    timestamp: { type: Date, default: Date.now },
  }],
  notes:             String,
  trackingNumber:    String,
  trackingUrl:       String,
  estimatedDelivery: Date,
  deliveredAt:       Date,
  paymentFailureNotified: { type: Boolean, default: false },
  idempotencyKey:         { type: String, sparse: true },
  claimTokenHash:         { type: String, sparse: true, index: true },
}, { timestamps: true });

// ── Lifecycle hooks ────────────────────────────────────────────────
OrderSchema.pre('save', async function(next) {
  if (!this.orderNumber) {
    const seq = await nextSeq('orders');
    this.orderNumber = `HEM-${new Date().getFullYear()}-${String(seq).padStart(5,'0')}`;
  }
  if (this.isModified('status')) {
    if (!Array.isArray(this.statusHistory)) (this.statusHistory as unknown) = [];
    (this.statusHistory as Array<{ status: string; timestamp: Date }>).push({
      status:    this.status as string,
      timestamp: new Date(),
    });
  }
  if (
    this.isModified('customer.firstName') || this.isModified('customer.lastName') ||
    this.isModified('customer.email')     || this.isModified('customer.phone')    ||
    this.isModified('shippingAddress.street') || this.isModified('shippingAddress.city') ||
    this.isModified('shippingAddress.governorate') || this.isModified('shippingAddress.postalCode')
  ) {
    encryptOrderPII(this as unknown as OrderPII);
  }
  next();
});

function _decryptOrderDoc(doc: unknown): void {
  if (doc) decryptOrderPII(doc as OrderPII);
}
OrderSchema.post('findOne', _decryptOrderDoc);
OrderSchema.post('find', (docs: unknown[]) => { if (Array.isArray(docs)) docs.forEach(_decryptOrderDoc); });

// ── Compound indexes ───────────────────────────────────────────────
OrderSchema.index({ userId: 1, createdAt: -1 }, { sparse: true });
OrderSchema.index({ status: 1, createdAt: -1 });
OrderSchema.index({ 'customer.emailHash': 1, createdAt: -1 });
OrderSchema.index({ paymentStatus: 1, createdAt: -1 });
OrderSchema.index({ status: 1, updatedAt: 1 });
OrderSchema.index({ paymobOrderId: 1 }, { unique: true, sparse: true });
OrderSchema.index({ idempotencyKey: 1 }, { unique: true, sparse: true, name: 'unique_idempotency_key' });
// Hemaxxx9 FIX-8: Add TTL compound index on claimTokenHash.
// Without TTL, unclaimed guest order tokens accumulate indefinitely in the collection.
// 604800s = 7 days matches the JWT TTL for claim tokens.
OrderSchema.index({ claimTokenHash: 1, createdAt: 1 }, {
  sparse: true,           // only indexes documents that have claimTokenHash
  expireAfterSeconds: 604800, // TTL: 7 days
  name: 'idx_claim_token_ttl',
});
OrderSchema.index({ userId: 1 }, { partialFilterExpression: { userId: '[deleted]' }, name: 'idx_orders_anonymised' });

export const Order = (mongoose.models['Order'] || mongoose.model<IOrder>('Order', OrderSchema)) as mongoose.Model<IOrder>;
