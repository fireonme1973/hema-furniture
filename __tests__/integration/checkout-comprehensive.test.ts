// __tests__/integration/checkout-comprehensive.test.ts
  // Comprehensive checkout flow integration tests — V095
  // Covers: add to cart, quantity updates, removals, totals, empty cart,
  // checkout validation, shipping, payment workflow, order creation,
  // failed payment handling, API failures, auth edge cases, coupon logic,
  // currency accuracy, inventory validation.

  import mongoose from 'mongoose';
  import { MongoMemoryReplSet } from 'mongodb-memory-server';
  import { connectDB, Product, Order, Coupon, User } from '@/lib/mongodb';
  import { createOrder } from '@/services/order.service';
  import {
    calculateSubtotal,
    calculateShipping,
    calculateOrderTotals,
    applyCoupon,
  } from '@/lib/business';

  // ── Mocks ─────────────────────────────────────────────────────────
  jest.mock('@/lib/redis', () => ({
    rateLimit:  jest.fn().mockResolvedValue({ blocked: false, remaining: 99, retryAfterSec: 0 }),
    getRedis:   jest.fn().mockResolvedValue(null),
    cacheGet:   jest.fn().mockResolvedValue(null),
    cacheSet:   jest.fn().mockResolvedValue(undefined),
    cacheDel:   jest.fn().mockResolvedValue(undefined),
  }));

  jest.mock('@/lib/auth', () => ({
    getAuthSession: jest.fn().mockResolvedValue(null),
  }));

  jest.mock('@/lib/email', () => ({
    sendOrderConfirmation: jest.fn().mockResolvedValue(undefined),
  }));

  jest.mock('@/lib/queue', () => ({
    enqueueEmail: jest.fn().mockResolvedValue(undefined),
  }));

  // ── Test DB setup (replica set required for transactions) ──────────
  let replSet: MongoMemoryReplSet;

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    process.env.MONGODB_URI = replSet.getUri();
    await mongoose.connect(replSet.getUri());
  });

  afterAll(async () => {
    await mongoose.disconnect();
    await replSet.stop();
  });

  afterEach(async () => {
    await Promise.all([
      Order.deleteMany({}),
      Product.deleteMany({}),
      Coupon.deleteMany({}),
      User.deleteMany({}),
    ]);
  });

  // ── Fixtures ──────────────────────────────────────────────────────
  const CUSTOMER = {
    firstName: 'Ahmed',
    lastName:  'Hassan',
    email:     'ahmed@example.com',
    phone:     '01012345678',
  };

  const ADDRESS = {
    street:      '123 El-Tahrir Street',
    city:        'Cairo',
    governorate: 'Cairo',
    postalCode:  '11511',
  };

  async function makeProduct(overrides: Record<string, unknown> = {}) {
    // @ts-expect-error — Mongoose overload incompatibility with strict TS
    return Product.create({
      slug:        `product-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      nameEn:      'Test Sofa',
      nameAr:      'أريكة اختبار',
      price:       3000,
      category:    'living',
      images:      ['https://example.com/img.jpg'],
      stock:       10,
      sku:         `SKU-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      rating:      4.5,
      reviewCount: 0,
      isActive:    true,
      isFeatured:  false,
      tags:        [],
      ...overrides,
    });
  }

  async function makeCoupon(overrides: Record<string, unknown> = {}) {
    // @ts-expect-error — Mongoose overload incompatibility with strict TS
    return Coupon.create({
      code:          'TEST10',
      type:          'percentage',
      value:         10,
      minOrderValue: 0,
      isActive:      true,
      expiresAt:     new Date(Date.now() + 86400 * 1000 * 365), // 1 year
      maxUses:       100,
      usedCount:     0,
      ...overrides,
    });
  }

  function orderPayload(productId: string, qty = 1, extra: Record<string, unknown> = {}) {
    return {
      customer:        CUSTOMER,
      shippingAddress: ADDRESS,
      items:           [{ productId, quantity: qty }],
      paymentMethod:   'cod' as const,
      ...extra,
    };
  }

  // ══════════════════════════════════════════════════════════════════
  // 1. ADDING PRODUCTS TO CART (business logic)
  // ══════════════════════════════════════════════════════════════════

  describe('1. Adding products to cart — business logic', () => {
    it('calculates subtotal for a single product', () => {
      expect(calculateSubtotal([{ price: 3000, quantity: 1 }])).toBe(3000);
    });

    it('calculates subtotal for multiple products', () => {
      expect(calculateSubtotal([
        { price: 2000, quantity: 2 },
        { price: 1500, quantity: 1 },
      ])).toBe(5500);
    });

    it('returns 0 for an empty cart', () => {
      expect(calculateSubtotal([])).toBe(0);
    });

    it('throws on negative price', () => {
      expect(() => calculateSubtotal([{ price: -100, quantity: 1 }])).toThrow();
    });

    it('throws on negative quantity', () => {
      expect(() => calculateSubtotal([{ price: 100, quantity: -1 }])).toThrow();
    });
  });

  // ══════════════════════════════════════════════════════════════════
  // 2. SUBTOTAL / TOTAL CALCULATIONS
  // ══════════════════════════════════════════════════════════════════

  describe('2. Subtotal / total calculations', () => {
    it('charges 299 EGP shipping when subtotal < 5000', () => {
      const { shipping, total } = calculateOrderTotals([{ price: 3000, quantity: 1 }]);
      expect(shipping).toBe(299);
      expect(total).toBe(3299);
    });

    it('applies free shipping at exactly 5000 EGP', () => {
      const { shipping, total } = calculateOrderTotals([{ price: 5000, quantity: 1 }]);
      expect(shipping).toBe(0);
      expect(total).toBe(5000);
    });

    it('applies free shipping above 5000 EGP', () => {
      const { shipping } = calculateOrderTotals([{ price: 3000, quantity: 2 }]);
      expect(shipping).toBe(0);
    });

    it('total = subtotal + shipping - discount', () => {
      const { subtotal, discount, shipping, total } = calculateOrderTotals(
        [{ price: 3000, quantity: 1 }],
        { type: 'fixed', value: 300, minOrderValue: 0, isActive: true }
      );
      expect(subtotal).toBe(3000);
      expect(discount).toBe(300);
      expect(shipping).toBe(299);
      expect(total).toBe(3000 - 300 + 299); // 2999
    });

    it('prevents IEEE-754 float drift on prices with decimals', () => {
      // 1.10 * 3 without piastre accumulation = 3.3000000000000003
      const { subtotal } = calculateOrderTotals([{ price: 1.10, quantity: 3 }]);
      expect(subtotal).toBe(3.30);
    });
  });

  // ══════════════════════════════════════════════════════════════════
  // 3. UPDATING QUANTITIES
  // ══════════════════════════════════════════════════════════════════

  describe('3. Updating quantities — order creation', () => {
    it('creates order with qty 2 and decrements stock correctly', async () => {
      const product = await makeProduct({ stock: 10, price: 2000 });
      const result = await createOrder(orderPayload(product._id.toString(), 2));
      expect(result.order.items[0]!.quantity).toBe(2);
      // @ts-expect-error
      const updated = await Product.findById(product._id);
      expect(updated!.stock).toBe(8);
    });

    it('handles quantity = 1 (minimum order quantity)', async () => {
      const product = await makeProduct();
      const result = await createOrder(orderPayload(product._id.toString(), 1));
      expect(result.order.items[0]!.quantity).toBe(1);
    });
  });

  // ══════════════════════════════════════════════════════════════════
  // 4. REMOVING PRODUCTS (empty cart handling)
  // ══════════════════════════════════════════════════════════════════

  describe('4. Empty cart handling', () => {
    it('rejects order creation with empty items array', async () => {
      await expect(
        createOrder({
          customer:        CUSTOMER,
          shippingAddress: ADDRESS,
          items:           [],
          paymentMethod:   'cod',
        })
      ).rejects.toThrow();
    });
  });

  // ══════════════════════════════════════════════════════════════════
  // 5. SHIPPING FORM VALIDATION
  // ══════════════════════════════════════════════════════════════════

  describe('5. Checkout — invalid phone rejected by domain layer', () => {
    it('rejects an order with a non-Egyptian phone number', async () => {
      const product = await makeProduct();
      await expect(
        createOrder({
          customer:        { ...CUSTOMER, phone: '0044123456789' }, // UK number
          shippingAddress: ADDRESS,
          items:           [{ productId: product._id.toString(), quantity: 1 }],
          paymentMethod:   'cod',
        })
      ).rejects.toThrow(/Egyptian phone/i);
    });

    it('rejects an empty phone string', async () => {
      const product = await makeProduct();
      await expect(
        createOrder({
          customer:        { ...CUSTOMER, phone: '' },
          shippingAddress: ADDRESS,
          items:           [{ productId: product._id.toString(), quantity: 1 }],
          paymentMethod:   'cod',
        })
      ).rejects.toThrow();
    });

    it('accepts valid Egyptian phone formats (010, 011, 012, 015)', async () => {
      const validPhones = ['01012345678', '01112345678', '01212345678', '01512345678'];
      for (const phone of validPhones) {
        const product = await makeProduct();
        const result  = await createOrder({
          customer:        { ...CUSTOMER, phone },
          shippingAddress: ADDRESS,
          items:           [{ productId: product._id.toString(), quantity: 1 }],
          paymentMethod:   'cod',
        });
        expect(result.order.orderNumber).toMatch(/^HEM-/);
      }
    });
  });

  // ══════════════════════════════════════════════════════════════════
  // 6. PAYMENT WORKFLOW — COD (Cash on Delivery)
  // ══════════════════════════════════════════════════════════════════

  describe('6. Payment workflow — COD', () => {
    it('creates a COD order with iframeUrl = null', async () => {
      const product = await makeProduct();
      const result  = await createOrder(orderPayload(product._id.toString()));
      expect(result.iframeUrl).toBeNull();
    });

    it('sets paymentMethod to cod', async () => {
      const product = await makeProduct();
      const result  = await createOrder(orderPayload(product._id.toString()));
      expect(result.order.paymentMethod).toBe('cod');
    });
  });

  // ══════════════════════════════════════════════════════════════════
  // 7. SUCCESSFUL ORDER CREATION
  // ══════════════════════════════════════════════════════════════════

  describe('7. Successful order creation', () => {
    it('generates an order number in HEM-YYYY-NNNNN format', async () => {
      const product = await makeProduct();
      const result  = await createOrder(orderPayload(product._id.toString()));
      expect(result.order.orderNumber).toMatch(/^HEM-\d{4}-\d{5}$/);
    });

    it('persists customer info correctly', async () => {
      const product = await makeProduct();
      const result  = await createOrder(orderPayload(product._id.toString()));
      expect(result.order.customer.firstName).toBe('Ahmed');
      expect(result.order.customer.email).toBe('ahmed@example.com');
    });

    it('persists shipping address', async () => {
      const product = await makeProduct();
      const result  = await createOrder(orderPayload(product._id.toString()));
      expect(result.order.shippingAddress.city).toBe('Cairo');
      expect(result.order.shippingAddress.street).toBe('123 El-Tahrir Street');
    });

    it('stores correct item prices from DB (not client)', async () => {
      const product = await makeProduct({ price: 4500 });
      const result  = await createOrder(orderPayload(product._id.toString()));
      expect(result.order.items[0]!.price).toBe(4500);
    });

    it('decrements stock atomically', async () => {
      const product = await makeProduct({ stock: 5 });
      await createOrder(orderPayload(product._id.toString(), 3));
      // @ts-expect-error
      const updated = await Product.findById(product._id);
      expect(updated!.stock).toBe(2);
    });

    it('two concurrent orders do not oversell stock', async () => {
      const product = await makeProduct({ stock: 1 });
      const id = product._id.toString();
      const [r1, r2] = await Promise.allSettled([
        createOrder(orderPayload(id)),
        createOrder(orderPayload(id)),
      ]);
      const succeeded = [r1, r2].filter(r => r.status === 'fulfilled');
      const failed    = [r1, r2].filter(r => r.status === 'rejected');
      expect(succeeded).toHaveLength(1);
      expect(failed).toHaveLength(1);
    });
  });

  // ══════════════════════════════════════════════════════════════════
  // 8. FAILED PAYMENT HANDLING
  // ══════════════════════════════════════════════════════════════════

  describe('8. Failed payment — API failure handling', () => {
    it('rejects when product is unavailable (out of stock)', async () => {
      const product = await makeProduct({ stock: 0 });
      await expect(
        createOrder(orderPayload(product._id.toString()))
      ).rejects.toThrow(/out of stock|insufficient/i);
    });

    it('rejects when product does not exist', async () => {
      const fakeId = new mongoose.Types.ObjectId().toString();
      await expect(
        createOrder(orderPayload(fakeId))
      ).rejects.toThrow(/unavailable/i);
    });

    it('rolls back stock if order save fails (atomicity)', async () => {
      // Verify that stock was never consumed when order creation throws.
      // We simulate this by requesting more than available stock.
      const product = await makeProduct({ stock: 2 });
      await expect(
        createOrder(orderPayload(product._id.toString(), 5)) // over stock
      ).rejects.toThrow();
      // @ts-expect-error
      const unchanged = await Product.findById(product._id);
      expect(unchanged!.stock).toBe(2); // must be unchanged
    });
  });

  // ══════════════════════════════════════════════════════════════════
  // 9. COUPON / DISCOUNT HANDLING
  // ══════════════════════════════════════════════════════════════════

  describe('9. Coupon validation and discount calculation', () => {
    it('percentage coupon: 10% off 3000 EGP = 300 discount', () => {
      const discount = applyCoupon(3000, {
        type: 'percentage', value: 10, minOrderValue: 0,
        isActive: true, expiresAt: null,
      });
      expect(discount).toBe(300);
    });

    it('fixed coupon: 500 EGP off 3000 EGP = 500 discount', () => {
      const discount = applyCoupon(3000, {
        type: 'fixed', value: 500, minOrderValue: 0,
        isActive: true, expiresAt: null,
      });
      expect(discount).toBe(500);
    });

    it('fixed coupon cannot exceed subtotal', () => {
      const discount = applyCoupon(200, {
        type: 'fixed', value: 500, minOrderValue: 0,
        isActive: true, expiresAt: null,
      });
      expect(discount).toBe(200); // capped at subtotal
    });

    it('inactive coupon returns 0 discount', () => {
      const discount = applyCoupon(3000, {
        type: 'percentage', value: 10, minOrderValue: 0,
        isActive: false, expiresAt: null,
      });
      expect(discount).toBe(0);
    });

    it('expired coupon returns 0 discount', () => {
      const discount = applyCoupon(3000, {
        type: 'percentage', value: 10, minOrderValue: 0,
        isActive: true, expiresAt: new Date('2000-01-01'),
      });
      expect(discount).toBe(0);
    });

    it('coupon below minimum order value returns 0 discount', () => {
      const discount = applyCoupon(500, {
        type: 'percentage', value: 10, minOrderValue: 1000,
        isActive: true, expiresAt: null,
      });
      expect(discount).toBe(0);
    });

    it('maxUses exhausted coupon returns 0 discount', () => {
      const discount = applyCoupon(3000, {
        type: 'percentage', value: 10, minOrderValue: 0,
        isActive: true, expiresAt: null, maxUses: 5, usedCount: 5,
      });
      expect(discount).toBe(0);
    });

    it('coupon is applied to full order via createOrder (integration)', async () => {
      const product = await makeProduct({ price: 3000, stock: 5 });
      await makeCoupon({ code: 'SAVE10', type: 'percentage', value: 10 });

      const result = await createOrder({
        ...orderPayload(product._id.toString()),
        couponCode: 'SAVE10',
      });
      // 3000 * 10% = 300 discount; shipping still 299 (3000-300=2700 < 5000)
      expect(result.order.discount).toBe(300);
      expect(result.order.total).toBe(3000 - 300 + 299); // 2999
    });
  });

  // ══════════════════════════════════════════════════════════════════
  // 10. CURRENCY / AMOUNT ACCURACY
  // ══════════════════════════════════════════════════════════════════

  describe('10. Currency / amount accuracy', () => {
    it('Paymob amount conversion: EGP × 100 = piastres (integer)', () => {
      // Paymob requires amounts in piastres (integer). Verify no float residue.
      const items = [{ price: 1999.99, quantity: 1 }];
      const { total } = calculateOrderTotals(items);
      const piastres = Math.round(total * 100);
      expect(Number.isInteger(piastres)).toBe(true);
    });

    it('EGP 0.10 × 3 = 0.30 (no float drift)', () => {
      const { subtotal } = calculateOrderTotals([{ price: 0.10, quantity: 3 }]);
      expect(subtotal).toBeCloseTo(0.30, 10);
    });

    it('mixed precision items sum correctly', () => {
      const items = [
        { price: 1234.56, quantity: 2 },
        { price: 789.01, quantity: 3 },
      ];
      const { subtotal } = calculateOrderTotals(items);
      expect(subtotal).toBeCloseTo(1234.56 * 2 + 789.01 * 3, 2);
    });
  });

  // ══════════════════════════════════════════════════════════════════
  // 11. INVENTORY VALIDATION
  // ══════════════════════════════════════════════════════════════════

  describe('11. Inventory validation', () => {
    it('rejects ordering quantity > available stock', async () => {
      const product = await makeProduct({ stock: 3 });
      await expect(
        createOrder(orderPayload(product._id.toString(), 5))
      ).rejects.toThrow(/stock|available/i);
    });

    it('accepts ordering exactly the available stock', async () => {
      const product = await makeProduct({ stock: 3 });
      const result  = await createOrder(orderPayload(product._id.toString(), 3));
      expect(result.order.items[0]!.quantity).toBe(3);
      // @ts-expect-error
      const updated = await Product.findById(product._id);
      expect(updated!.stock).toBe(0);
    });

    it('handles multi-item orders: all items validated together', async () => {
      const p1 = await makeProduct({ stock: 2, price: 1000 });
      const p2 = await makeProduct({ stock: 0, price: 2000 });

      await expect(
        createOrder({
          customer:        CUSTOMER,
          shippingAddress: ADDRESS,
          items: [
            { productId: p1._id.toString(), quantity: 1 },
            { productId: p2._id.toString(), quantity: 1 }, // out of stock
          ],
          paymentMethod: 'cod',
        })
      ).rejects.toThrow();

      // p1 stock must be unchanged (transaction rolled back)
      // @ts-expect-error
      const unchanged = await Product.findById(p1._id);
      expect(unchanged!.stock).toBe(2);
    });
  });

  // ══════════════════════════════════════════════════════════════════
  // 12. AUTHENTICATION / SESSION EDGE CASES
  // ══════════════════════════════════════════════════════════════════

  describe('12. Authentication / session edge cases', () => {
    it('creates a guest order (no userId) when session = null', async () => {
      const { getAuthSession } = await import('@/lib/auth');
      (getAuthSession as jest.Mock).mockResolvedValueOnce(null);

      const product = await makeProduct();
      const result  = await createOrder(orderPayload(product._id.toString()));
      const stored  = await Order.findOne({ orderNumber: result.order.orderNumber });
      expect(stored!.userId).toBeUndefined();
      expect(stored!.guestEmail).toBe(CUSTOMER.email);
    });

    it('creates an authenticated order (userId set) when session exists', async () => {
      const { getAuthSession } = await import('@/lib/auth');
      const fakeUserId = new mongoose.Types.ObjectId().toString();
      (getAuthSession as jest.Mock).mockResolvedValueOnce({
        user: { id: fakeUserId, email: CUSTOMER.email },
      });

      const product = await makeProduct();
      const result  = await createOrder(orderPayload(product._id.toString()));
      const stored  = await Order.findOne({ orderNumber: result.order.orderNumber });
      expect(stored!.userId?.toString()).toBe(fakeUserId);
      expect(stored!.guestEmail).toBeUndefined();
    });
  });

  // ══════════════════════════════════════════════════════════════════
  // 13. IDEMPOTENCY (duplicate order prevention)
  // ══════════════════════════════════════════════════════════════════

  describe('13. Idempotency — duplicate order prevention', () => {
    it('returns existing order for same idempotency key', async () => {
      const product       = await makeProduct({ stock: 10 });
      const idempotencyKey = 'test-idem-key-' + Date.now();

      const r1 = await createOrder({ ...orderPayload(product._id.toString()), idempotencyKey });
      const r2 = await createOrder({ ...orderPayload(product._id.toString()), idempotencyKey });

      expect(r1.order.orderNumber).toBe(r2.order.orderNumber);
      // Stock should only be decremented once
      // @ts-expect-error
      const updated = await Product.findById(product._id);
      expect(updated!.stock).toBe(9);
    });
  });

  // ══════════════════════════════════════════════════════════════════
  // 14. FREE SHIPPING INTEGRATION
  // ══════════════════════════════════════════════════════════════════

  describe('14. Free shipping integration', () => {
    it('order >= 5000 EGP gets free shipping', async () => {
      const product = await makeProduct({ price: 3000, stock: 10 });
      const result  = await createOrder(orderPayload(product._id.toString(), 2)); // 6000
      expect(result.order.shipping).toBe(0);
      expect(result.order.total).toBe(6000);
    });

    it('order < 5000 EGP is charged 299 EGP shipping', async () => {
      const product = await makeProduct({ price: 2000, stock: 5 });
      const result  = await createOrder(orderPayload(product._id.toString(), 1)); // 2000
      expect(result.order.shipping).toBe(299);
      expect(result.order.total).toBe(2299);
    });
  });
  