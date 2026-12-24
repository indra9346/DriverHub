// Razorpay checkout: the three payment functions, moved over unchanged.
import crypto from 'node:crypto';
import { completePayment } from './functions.js';

const PLANS = {
  'jobs-3': { name: '3 Job credits', base: 1949, jobs: 3, database: 0, slots: 0, days: 30 },
  'jobs-6': { name: '6 Job credits', base: 3649, jobs: 6, database: 0, slots: 0, days: 90 },
  'jobs-13': { name: '13 Job credits', base: 7099, jobs: 13, database: 0, slots: 0, days: 180 },
  'unlimited-quarterly': { name: 'DriverHub Unlimited', base: 5999, jobs: 0, database: 600, slots: 1, days: 90 }
};

const reply = (status, body) => ({ status, body });
const fail = (status, error) => reply(status, { error });
const hmac = (text, secret) => crypto.createHmac('sha256', secret).update(text).digest('hex');
const sameText = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

export class Payments {
  constructor({ db, auth, razorpay }) { Object.assign(this, { db, auth, razorpay }); }

  get configured() { return Boolean(this.razorpay.keyId && this.razorpay.keySecret); }
  get basic() { return `Basic ${Buffer.from(`${this.razorpay.keyId}:${this.razorpay.keySecret}`).toString('base64')}`; }

  /** Runs a payment request; without keys the page shows "Online payment is not available yet". */
  async handle(name, token, body) {
    const action = { 'create-payment-order': 'createOrder', 'verify-payment': 'verify' }[name];
    if (!action || !this.configured) return reply(404, { code: 'NOT_FOUND', message: 'Requested function was not found' });
    if (!token) return fail(401, name === 'verify-payment' ? 'Sign in to verify this payment.' : 'Sign in as an employer to purchase a plan.');
    let user;
    try {
      ({ user } = await this.auth.current(token));
    } catch (error) {
      if (!error.status || error.status >= 500) throw error;
      return fail(401, 'Your session is invalid or expired. Sign in again.');
    }
    try {
      return await this[action](user, body ?? {});
    } catch (error) {
      console.error(`${name} failed`, error);
      return fail(500, name === 'verify-payment' ? 'Could not verify payment. Please retry or contact support.' : 'Could not start checkout. Please retry.');
    }
  }

  async createOrder(user, { plan_code }) {
    const profile = await this.db.read(user.id, c => c.one('SELECT role, status, email, phone FROM profiles WHERE id = ?', [user.id]));
    if (profile?.role !== 'employer' || profile.status !== 'active') return fail(403, 'An active employer account is required.');
    const plan = Object.hasOwn(PLANS, plan_code) ? PLANS[plan_code] : null;
    if (!plan) return fail(400, 'Choose a valid DriverHub plan.');
    const amount = (plan.base + Math.round(plan.base * 0.18)) * 100;
    const id = crypto.randomUUID();
    const response = await fetch(`${this.razorpay.api}/orders`, {
      method: 'POST', headers: { Authorization: this.basic, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(20000),
      body: JSON.stringify({
        amount, currency: 'INR', receipt: `dh${id.replaceAll('-', '')}`, notes: { driverhub_order_id: id, employer_id: user.id, plan_code }
      })
    });
    const order = await response.json();
    if (!response.ok || !order.id) {
      console.error('Razorpay order create failed', response.status, order.error?.code);
      return fail(502, 'Could not create a payment order. Please retry.');
    }
    try {
      await this.db.tx(user.id, async c => {
        await c.insertRow('driverhub_payment_orders', {
          id, employer_id: user.id, provider_order_id: order.id, plan_code, plan_name: plan.name, amount_paise: amount, job_credits: plan.jobs,
          database_credits: plan.database, active_job_slots: plan.slots, validity_days: plan.days
        });
        await c.insertRow('billing_transactions', {
          id, employer_id: user.id, plan_details: plan.name, amount: amount / 100, status: 'Pending', invoice_id: null,
          job_credits_added: 0, db_credits_added: 0
        });
      });
    } catch (error) {
      console.error('Payment order persistence failed', error.code);
      return fail(500, 'Could not save the payment order. No payment was taken.');
    }
    return reply(200, {
      key_id: this.razorpay.keyId, order_id: order.id, amount, currency: 'INR', name: plan.name, email: profile.email ?? user.email, contact: profile.phone ?? ''
    });
  }

  async verify(user, body) {
    const orderId = String(body.razorpay_order_id ?? ''), paymentId = String(body.razorpay_payment_id ?? '');
    const signature = String(body.razorpay_signature ?? '');
    if (!orderId || !paymentId || !signature) return fail(400, 'Payment verification details are incomplete.');
    const order = await this.db.read(user.id, c => c.find('driverhub_payment_orders', 'provider_order_id = ? AND employer_id = ?', [orderId, user.id]));
    if (!order) return fail(404, 'Payment order does not belong to this employer.');
    if (order.status === 'paid') return reply(200, { verified: true, already_applied: true });
    if (!sameText(hmac(`${orderId}|${paymentId}`, this.razorpay.keySecret), signature)) return fail(400, 'Payment signature could not be verified.');
    // Ask Razorpay too; never grant a plan from the browser's word alone.
    const response = await fetch(`${this.razorpay.api}/payments/${encodeURIComponent(paymentId)}`, {
      headers: { Authorization: this.basic }, signal: AbortSignal.timeout(20000)
    });
    const payment = await response.json().catch(() => null);
    if (!response.ok || !payment) return fail(502, 'The payment provider could not be reached to confirm this payment. Please retry.');
    if (payment.order_id !== orderId || payment.amount !== order.amount_paise || payment.currency !== 'INR') {
      return fail(400, 'This payment does not match the plan order.');
    }
    if (payment.status !== 'captured') return fail(409, 'Payment is not captured yet. Your plan will activate after the provider confirms it.');
    try {
      await this.db.tx(user.id, c => completePayment(c, order.id, paymentId));
    } catch (error) {
      console.error('Payment entitlement activation failed', error.code);
      return fail(503, `Payment was received, but plan activation needs a retry. Contact support with payment ID ${paymentId}`);
    }
    return reply(200, { verified: true, already_applied: false });
  }

  /** Razorpay's own notice that a payment went through (plain-text answers). */
  async webhook(raw, signature) {
    if (!this.razorpay.webhookSecret || !signature) return reply(503, 'Webhook not configured');
    if (!sameText(hmac(raw, this.razorpay.webhookSecret), String(signature))) return reply(401, 'Invalid signature');
    try {
      const event = JSON.parse(raw.toString('utf8'));
      if (event.event !== 'payment.captured') return reply(200, 'Ignored');
      const payment = event.payload?.payment?.entity;
      if (!payment?.id || !payment?.order_id) return reply(400, 'Invalid event');
      const order = await this.db.read(null, c => c.find('driverhub_payment_orders', 'provider_order_id = ?', [payment.order_id]));
      if (!order) return reply(404, 'Order not found');
      if (payment.amount !== order.amount_paise || payment.currency !== 'INR' || payment.status !== 'captured') {
        return reply(409, 'Captured payment does not match the order');
      }
      try {
        await this.db.tx(null, c => completePayment(c, order.id, payment.id));
      } catch (error) {
        console.error('Webhook entitlement activation failed', error.code);
        return reply(503, 'Activation failed; provider will retry');
      }
      return reply(200, 'Payment activated');
    } catch (error) {
      console.error('razorpay-webhook failed', error);
      return reply(500, 'Webhook processing failed');
    }
  }
}
