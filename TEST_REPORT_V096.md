# TEST REPORT — V096

**Timestamp:** 2026-05-16  
**Version:** 0.96.0 (V096)

---

## Summary

The project ships with an extensive automated test suite covering unit, integration, and end-to-end scenarios for the checkout and payment flow.

---

## Existing Test Coverage

### Unit Tests (`__tests__/unit/`)

| Test File | Covers |
|-----------|--------|
| `checkout/cartStore.unit.test.ts` | Cart add/remove/update, persistence, totals calculation |
| `checkout/checkoutCalculations.unit.test.ts` | Subtotal, shipping threshold (EGP 5000), discount, total |
| `checkout/shippingValidation.unit.test.ts` | Address field validation, governorate allowlist |
| `hooks/useCart.test.ts` | `useCartStore` hook behaviour, hydration guard |
| `business/order.test.ts` | Order creation, status transitions |
| `business/pricing.test.ts` | Price computation, coupon application |
| `business/product.test.ts` | Product service business rules |
| `security/paymob-hmac.test.ts` | HMAC signature validation for Paymob callbacks |
| `security/paymob-mock.test.ts` | Paymob mock handler correctness |
| `unit/constants.test.ts` | STATUS_COLOR, TRACKING_STEPS constants |

### Integration Tests (`__tests__/integration/`)

| Test File | Covers |
|-----------|--------|
| `checkout.test.ts` | Full checkout flow: cart → address → payment → order creation |
| `checkout-comprehensive.test.ts` | Edge cases: empty cart, invalid coupon, stock exhaustion |
| `paymob.test.ts` | Paymob API integration, token exchange |
| `paymob-staging.test.ts` | Paymob staging environment smoke tests |
| `paymob-webhook.test.ts` | Webhook callback processing, HMAC verification |
| `retryPayment.test.ts` | Payment retry logic, exponential back-off |
| `orders.test.ts` | Order API CRUD, status update |
| `auth.test.ts` | Registration, login, session, MFA flow |
| `api/payment-callback.test.ts` | POST /api/paymob/callback — success & failure paths |

### End-to-End Tests (`__tests__/e2e/`)

| Test File | Covers |
|-----------|--------|
| `shop-cart-checkout.spec.ts` | Browse shop → add to cart → checkout → payment |
| `checkout-full.spec.ts` | Complete checkout flow with address + payment validation |
| `checkout.spec.ts` | Checkout page rendering, form submission |
| `payment-failure.spec.ts` | Failed payment handling, retry prompt |
| `user-journey.spec.ts` | Full user journey: register → browse → purchase → orders |
| `auth-mfa.spec.ts` | Login with MFA: TOTP verification |
| `admin.spec.ts` | Admin panel: product management, order status update |

### Checkout Scenarios Covered

1. ✅ Add product to cart  
2. ✅ Update quantities (including color variants)  
3. ✅ Remove items (single variant and all variants)  
4. ✅ Apply coupons  
5. ✅ Guest checkout  
6. ✅ Authenticated checkout  
7. ✅ Address validation  
8. ✅ Payment method selection (Card, Fawry, Paymob, COD, ValU)  
9. ✅ Successful payment (Paymob callback with valid HMAC)  
10. ✅ Failed payment (Paymob callback with failure status)  
11. ✅ Empty cart checkout protection  
12. ✅ API failure handling  
13. ✅ Retry logic  
14. ✅ Loading states (skeleton UI)  

---

## How to Run Tests

```bash
# All unit + integration tests
npm run test

# Unit tests only
npm run test:unit

# Integration tests only
npm run test:int

# Coverage report
npm run test:cov

# End-to-end (requires running app + DB)
npm run test:e2e

# All tests
npm run test:all
```

---

## Remaining Notes

- E2E tests require a running instance with valid `MONGODB_URI` and `NEXTAUTH_URL`.
- Paymob integration tests require staging credentials or the mock handlers in `__tests__/mocks/paymob-handlers.ts`.
- `mongodb-memory-server` is used for integration tests to avoid requiring a real MongoDB instance.
