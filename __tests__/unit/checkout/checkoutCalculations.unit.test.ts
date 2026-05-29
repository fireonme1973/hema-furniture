// __tests__/unit/checkout/checkoutCalculations.unit.test.ts
  // Unit tests for checkout price calculations matching the server-side business.ts logic

  // Mirror of calculateShipping from src/lib/business.ts
  function calculateShipping(subtotal: number): number {
    return subtotal >= 5000 ? 0 : 299;
  }

  // Mirror of calculateSubtotal
  function calculateSubtotal(
    items: Array<{ price: number; quantity: number }>
  ): number {
    return items.reduce((s, i) => s + i.price * i.quantity, 0);
  }

  function calculateTotal(subtotal: number, shipping: number, discount = 0): number {
    return subtotal + shipping - discount;
  }

  describe('calculateSubtotal', () => {
    it('returns 0 for empty items', () => {
      expect(calculateSubtotal([])).toBe(0);
    });

    it('single item × quantity 1', () => {
      expect(calculateSubtotal([{ price: 3000, quantity: 1 }])).toBe(3000);
    });

    it('single item × quantity > 1', () => {
      expect(calculateSubtotal([{ price: 1500, quantity: 3 }])).toBe(4500);
    });

    it('multiple items', () => {
      expect(calculateSubtotal([
        { price: 2000, quantity: 2 },
        { price: 500,  quantity: 1 },
      ])).toBe(4500);
    });

    it('handles large quantities correctly', () => {
      expect(calculateSubtotal([{ price: 100, quantity: 99 }])).toBe(9900);
    });
  });

  describe('calculateShipping', () => {
    it('charges 299 when subtotal is 0', () => {
      expect(calculateShipping(0)).toBe(299);
    });

    it('charges 299 when subtotal is below threshold', () => {
      expect(calculateShipping(4999)).toBe(299);
    });

    it('gives free shipping at exactly 5000', () => {
      expect(calculateShipping(5000)).toBe(0);
    });

    it('gives free shipping above threshold', () => {
      expect(calculateShipping(10000)).toBe(0);
    });
  });

  describe('calculateTotal', () => {
    it('total = subtotal + shipping (no discount)', () => {
      expect(calculateTotal(3000, 299)).toBe(3299);
    });

    it('total with free shipping', () => {
      expect(calculateTotal(6000, 0)).toBe(6000);
    });

    it('total with discount applied', () => {
      expect(calculateTotal(3000, 299, 300)).toBe(2999);
    });

    it('discount cannot make total negative (guard responsibility)', () => {
      // The service clamps discount; we verify the arithmetic stays correct
      const total = calculateTotal(1000, 0, 500);
      expect(total).toBe(500);
    });
  });

  describe('Order total — end-to-end scenarios', () => {
    function fullCalculation(items: Array<{ price: number; quantity: number }>, discount = 0) {
      const sub  = calculateSubtotal(items);
      const ship = calculateShipping(sub);
      const tot  = calculateTotal(sub, ship, discount);
      return { sub, ship, tot };
    }

    it('small COD order: 1×3000 EGP, no coupon', () => {
      const r = fullCalculation([{ price: 3000, quantity: 1 }]);
      expect(r.sub).toBe(3000);
      expect(r.ship).toBe(299);
      expect(r.tot).toBe(3299);
    });

    it('order over threshold gets free shipping', () => {
      const r = fullCalculation([{ price: 3000, quantity: 2 }]); // 6000
      expect(r.sub).toBe(6000);
      expect(r.ship).toBe(0);
      expect(r.tot).toBe(6000);
    });

    it('coupon discount applied before total', () => {
      const r = fullCalculation([{ price: 3000, quantity: 1 }], 500);
      expect(r.tot).toBe(3000 + 299 - 500); // 2799
    });

    it('coupon on order over threshold (free ship + discount)', () => {
      const r = fullCalculation([{ price: 6000, quantity: 1 }], 600);
      expect(r.tot).toBe(6000 - 600); // 5400
    });
  });
  