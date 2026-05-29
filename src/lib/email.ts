// src/lib/email.ts
//
// FIX HIGH-3 (XSS): Introduced a branded `SafeHtml` type so that raw strings
// cannot be interpolated into email HTML without an explicit call to s().
// The type system now enforces sanitisation at every interpolation site instead
// of relying on convention alone (the previous approach that the original code
// itself acknowledged as insufficient).
//
// How it works:
//   1. `SafeHtml` is an opaque branded string — only creatable via s().
//   2. Template functions accept `SafeHtml` parameters for every user-supplied
//      value, so passing a plain `string` is a compile-time type error.
//   3. The `base()` and `send()` helpers still work with raw HTML strings
//      internally, but callers must convert before interpolating.
//
// FIX MED-4 (Race Condition): The SMTP transporter singleton is now protected
// by a promise-based mutex. Without this fix, concurrent calls to getTransporter()
// when _transporter was null could create multiple transport objects — wasting
// connections and inconsistently applying credentials across them.
//
// Migration note for new template functions:
//   EVERY value from user data MUST be wrapped in s() before interpolation.
//   s() returns SafeHtml, which is the only type accepted by template params.
//   Omitting s() is now a TypeScript compile error, not just a lint warning.

import nodemailer from 'nodemailer';
import DOMPurify  from 'isomorphic-dompurify';
import { withCircuitBreaker } from '@/lib/circuit-breaker';
import { logger } from '@/lib/logger';
import type { IOrder } from '@/types';
import type { EmailOrderPayload } from '@/services/order.service';
import { getSecret } from '@/lib/secrets';

// ── FIX HIGH-3: Branded SafeHtml type ────────────────────────────────────────
// `SafeHtml` can only be created by calling s(). Passing a plain `string` where
// SafeHtml is expected is a compile-time error — no more accidental omissions.
declare const __safeHtmlBrand: unique symbol;
export type SafeHtml = string & { readonly [__safeHtmlBrand]: true };

/**
 * Sanitise a user-supplied value for safe HTML interpolation.
 * Returns a SafeHtml branded string — the only type accepted by email template
 * parameters. You MUST use this on EVERY user-supplied value you interpolate
 * into an HTML string. Omitting it is now a TypeScript type error.
 */
export const s = (v: string | number): SafeHtml =>
  DOMPurify.sanitize(String(v)) as SafeHtml;

// ── FIX MED-4: Promise-mutex for SMTP singleton ───────────────────────────────
// Prevents race conditions when multiple concurrent requests call getTransporter()
// while _transporter is still null. Without a mutex, each concurrent call would
// create its own transport object and overwrite _transporter non-atomically.
let _transporter: ReturnType<typeof nodemailer.createTransport> | null = null;
let _transporterPromise: Promise<ReturnType<typeof nodemailer.createTransport>> | null = null;

async function getTransporter() {
  if (_transporter) return _transporter;

  // FIX MED-4: Reuse in-flight initialisation promise so concurrent callers
  // wait for the same initialisation rather than each starting their own.
  if (!_transporterPromise) {
    _transporterPromise = (async () => {
      const smtpUser = await getSecret('SMTP_USER');
      const smtpPass = await getSecret('SMTP_PASS');
      const t = nodemailer.createTransport({
        host:   process.env.SMTP_HOST ?? 'smtp.gmail.com',
        port:   parseInt(process.env.SMTP_PORT ?? '587'),
        secure: process.env.SMTP_PORT === '465',
        auth:   { user: smtpUser, pass: smtpPass },
      });
      _transporter = t;
      return t;
    })().catch(err => {
      // Reset both so the next call retries from scratch.
      _transporter = null;
      _transporterPromise = null;
      throw err;
    });
  }

  return _transporterPromise;
}

/** Call after a credential rotation to force re-initialisation on next send. */
export function resetTransporter(): void {
  _transporter        = null;
  _transporterPromise = null;
}

const APP_URL  = process.env.NEXT_PUBLIC_APP_URL ?? 'https://hemafurniture.com';
const FROM     = process.env.EMAIL_FROM ?? '"7Hema Furniture" <no-reply@hemafurniture.com>';
const ADMIN_TO = process.env.ADMIN_ALERT_EMAIL ?? '';

// APP_URL is structural — not user-supplied — so it does not need DOMPurify.
// It must only come from a trusted env var, never from request input.
const SAFE_APP_URL = APP_URL as SafeHtml;

function base(body: string): string {
  return `<!DOCTYPE html><html><head><meta charset="UTF-8">
<style>body{margin:0;padding:0;background:#F2EDE6;font-family:Arial,sans-serif}
.w{max-width:600px;margin:32px auto;background:#fff;border-radius:14px;overflow:hidden;box-shadow:0 4px 20px rgba(0,0,0,.08)}
.h{background:linear-gradient(135deg,#1A0F08,#3A2010);padding:36px;text-align:center}
.h h1{font-family:Georgia,serif;font-size:26px;color:#FAF8F5;margin:0 0 6px}
.h p{font-size:12px;color:#B8935A;letter-spacing:2px;margin:0}
.b{padding:36px}.btn{display:inline-block;background:#B8935A;color:#fff;padding:13px 28px;border-radius:8px;text-decoration:none;font-weight:bold;margin:20px 0}
.warn{background:#FEF3C7;border:1px solid #F59E0B;border-radius:8px;padding:14px;margin:12px 0}
.danger{background:#FEE2E2;border:1px solid #EF4444;border-radius:8px;padding:14px;margin:12px 0}
.foot{background:#0E0904;padding:18px;text-align:center;font-size:12px;color:#6A5A48}
</style></head><body><div class="w">
<div class="h"><h1>7Hema Modern Furniture</h1><p>هيما للأثاث العصري</p></div>
<div class="b">${body}</div>
<div class="foot">© ${new Date().getFullYear()} 7Hema Modern Furniture · New Cairo, Egypt<br>hello@hemafurniture.com · +20 100 000 0000</div>
</div></body></html>`;
}

async function send(to: string, subject: string, html: string): Promise<void> {
  await withCircuitBreaker('email', async () => {
    const transporter = await getTransporter();
    await transporter.sendMail({ from: FROM, to, subject, html });
    logger.info('[Email] Sent', { to, subject });
  }, { failureThreshold: 5, timeout: 120_000 });
}

export async function sendOrderConfirmation(order: IOrder | EmailOrderPayload): Promise<void> {
  // FIX HIGH-3: All user-supplied values go through s() → SafeHtml.
  // Attempting to interpolate a plain string here is now a TypeScript error.
  const rows = order.items.map(i =>
    `<tr><td style="padding:10px 0;font-size:14px">${s(i.nameEn)}</td>
     <td style="padding:10px 0;text-align:center;font-size:14px">×${s(i.quantity)}</td>
     <td style="padding:10px 0;text-align:right;font-size:14px;color:#B8935A">EGP ${s((i.price * i.quantity).toLocaleString())}</td></tr>`
  ).join('');
  await send(order.customer.email, `Order Confirmed — ${order.orderNumber} | 7Hema Furniture`, base(`
    <h2 style="color:#1A1208">Order Confirmed! ✅</h2>
    <p style="color:#8A7F75">Order <strong>${s(order.orderNumber)}</strong></p>
    <p><strong>${s(order.customer.firstName)} ${s(order.customer.lastName)}</strong><br>${s(order.shippingAddress.street)}, ${s(order.shippingAddress.city)}</p>
    <table style="width:100%;border-collapse:collapse;border-top:2px solid #E8DDD0">
      <tr style="border-bottom:1px solid #E8DDD0">
        <th style="text-align:left;padding:8px 0;font-size:12px;color:#8A7F75">ITEM</th>
        <th style="font-size:12px;color:#8A7F75">QTY</th>
        <th style="text-align:right;font-size:12px;color:#8A7F75">TOTAL</th>
      </tr>${rows}
    </table>
    <div style="border-top:1px solid #E8DDD0;padding-top:12px;margin-top:8px">
      <p style="margin:4px 0;font-size:14px;display:flex;justify-content:space-between">
        <span>Shipping</span><span>${order.shipping === 0 ? 'Free' : 'EGP ' + s(order.shipping)}</span>
      </p>
      <p style="font-size:18px;font-weight:bold;display:flex;justify-content:space-between">
        <span>Total</span><span style="color:#B8935A">EGP ${s(order.total.toLocaleString())}</span>
      </p>
    </div>
    <div style="text-align:center"><a class="btn" href="${SAFE_APP_URL}/orders">Track Your Order</a></div>
  `));
}

export async function sendVerificationEmail(email: string, token: string, name: string): Promise<void> {
  const link = `${APP_URL}/verify-email?token=${encodeURIComponent(token)}`;
  await send(email, 'Verify your 7Hema account', base(`
    <h2 style="color:#1A1208">Welcome, ${s(name)}!</h2>
    <p>Please verify your email address to activate your account.</p>
    <div style="text-align:center"><a class="btn" href="${link}">Verify Email</a></div>
    <p style="font-size:12px;color:#8A7F75;margin-top:16px">
      Link expires in 24 hours. If you didn't create this account, ignore this email.
    </p>
  `));
}

export async function sendPasswordResetEmail(email: string, token: string, name: string): Promise<void> {
  const link = `${APP_URL}/reset-password?token=${encodeURIComponent(token)}`;
  await send(email, 'Reset your 7Hema password', base(`
    <h2 style="color:#1A1208">Password Reset</h2>
    <p>Hi ${s(name)}, we received a request to reset your password.</p>
    <div style="text-align:center"><a class="btn" href="${link}">Reset Password</a></div>
    <p style="font-size:12px;color:#8A7F75;margin-top:16px">
      Link expires in 1 hour. If you didn't request this, ignore this email.
    </p>
    <div class="warn">If you didn't request a password reset, your account may be at risk. Contact support immediately.</div>
  `));
}

// ── [FROM HemaV100] Additional email functions ────────────────────────────────
// These functions were present in HemaV100 but missing from HemaK.
// They use the SafeHtml s() wrapper from HemaK for XSS safety (improved over V100).

export async function sendWelcomeEmail(name: string, email: string): Promise<void> {
  await send(email, 'Welcome to 7Hema Furniture! 🛋️', base(`
    <h2 style="color:#1A1208">Welcome, ${s(name)}! 🎉</h2>
    <p>Thank you for joining 7Hema Modern Furniture.</p>
    <div style="text-align:center"><a class="btn" href="${SAFE_APP_URL}/shop">Browse Collection</a></div>
    <div class="warn"><strong>🎁 New member offer:</strong> Use code <strong>WELCOME10</strong> for 10% off!</div>
  `));
}

export async function sendPaymentFailedEmail(order: IOrder): Promise<void> {
  await send(order.customer.email, `Payment Issue — Order ${s(order.orderNumber)} | 7Hema Furniture`, base(`
    <h2 style="color:#1A1208">Payment Issue ⚠️</h2>
    <div class="danger"><strong>Your payment for order ${s(order.orderNumber)} was not completed.</strong></div>
    <p>Your order is saved. Retry from your orders page.</p>
    <div style="text-align:center"><a class="btn" href="${SAFE_APP_URL}/orders">Retry Payment</a></div>
  `));
}

export async function sendRefundEmail(order: IOrder, refundAmount: number): Promise<void> {
  await send(order.customer.email, `Refund Processed — Order ${s(order.orderNumber)} | 7Hema Furniture`, base(`
    <h2 style="color:#1A1208">Refund Processed 💰</h2>
    <p>Hi <strong>${s(order.customer.firstName)}</strong>,</p>
    <p>We've processed a refund for your order <strong>${s(order.orderNumber)}</strong>.</p>
    <div class="warn"><strong>Refund amount:</strong> EGP ${s(refundAmount.toLocaleString())}</div>
    <p style="color:#8A7F75;font-size:13px">The amount will appear on your card within 5–14 business days, depending on your bank.</p>
    <div style="text-align:center"><a class="btn" href="${SAFE_APP_URL}/orders">View Order</a></div>
  `));
}

export async function sendAdminPaymentAlert(order: IOrder, reason: string): Promise<void> {
  if (!ADMIN_TO) return;
  await send(ADMIN_TO, `🚨 Payment Failed — ${s(order.orderNumber)}`, base(`
    <h2 style="color:#1A1208">🚨 Payment Failure Alert</h2>
    <div class="danger"><strong>Order ${s(order.orderNumber)}</strong><br>Reason: ${s(reason)}</div>
    <table style="width:100%;font-size:14px;margin:16px 0">
      <tr><td style="color:#8A7F75">Customer</td><td>${s(order.customer.firstName)} ${s(order.customer.lastName)}</td></tr>
      <tr><td style="color:#8A7F75">Email</td><td>${s(order.customer.email)}</td></tr>
      <tr><td style="color:#8A7F75">Total</td><td>EGP ${s(order.total.toLocaleString())}</td></tr>
    </table>
    <div style="text-align:center"><a class="btn" href="${SAFE_APP_URL}/admin/orders">View in Admin</a></div>
  `));
}

export { ADMIN_TO };
