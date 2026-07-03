const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const db = require('../db');
const { requireAuth } = require('../auth');
const { uid, todayStr } = require('../helpers');

function getRazorpay() {
  const Razorpay = require('razorpay');
  const key_id = process.env.RAZORPAY_KEY_ID;
  const key_secret = process.env.RAZORPAY_KEY_SECRET;
  if (!key_id || !key_secret) return null;
  return new Razorpay({ key_id, key_secret });
}

// Any logged-in user (tenant paying for themselves, or admin paying on a tenant's behalf) can create an order.
router.post('/create-order', requireAuth(), (req, res) => {
  const razorpay = getRazorpay();
  if (!razorpay) {
    return res.status(503).json({ error: 'Payment gateway is not configured yet. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.' });
  }
  const { amount, purpose } = req.body || {};
  const tenantId = req.user.role === 'tenant' ? req.user.tenantId : (req.body && req.body.tenantId);
  if (!tenantId || !amount || Number(amount) <= 0) {
    return res.status(400).json({ error: 'Tenant and a valid amount are required' });
  }
  const tenant = db.prepare('SELECT * FROM tenants WHERE id = ?').get(tenantId);
  if (!tenant) return res.status(404).json({ error: 'Tenant not found' });

  const paymentId = uid('pay');
  const receipt = paymentId.slice(0, 40);

  razorpay.orders.create({
    amount: Math.round(Number(amount) * 100), // paise
    currency: 'INR',
    receipt,
    notes: { tenantId, purpose: purpose || 'rent' }
  }).then(order => {
    db.prepare(`INSERT INTO payments (id, tenant_id, amount, date, mode, note, purpose, status, razorpay_order_id, created_at)
                VALUES (?, ?, ?, ?, 'Razorpay', ?, ?, 'pending', ?, ?)`)
      .run(paymentId, tenantId, Number(amount), todayStr(), 'Online payment', purpose || 'rent', order.id, new Date().toISOString());
    res.json({ orderId: order.id, amount: order.amount, currency: order.currency, keyId: process.env.RAZORPAY_KEY_ID, paymentId });
  }).catch(err => {
    console.error('Razorpay order creation failed:', err);
    res.status(502).json({ error: 'Could not create payment order. Please try again.' });
  });
});

// Called by the frontend immediately after Razorpay's checkout succeeds client-side.
// The webhook below is the authoritative confirmation; this just gives instant UI feedback.
router.post('/verify', requireAuth(), (req, res) => {
  const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body || {};
  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    return res.status(400).json({ error: 'Missing verification fields' });
  }
  const key_secret = process.env.RAZORPAY_KEY_SECRET;
  if (!key_secret) return res.status(503).json({ error: 'Payment gateway is not configured' });

  const expected = crypto.createHmac('sha256', key_secret)
    .update(razorpay_order_id + '|' + razorpay_payment_id)
    .digest('hex');

  if (expected !== razorpay_signature) {
    return res.status(400).json({ error: 'Signature verification failed — this payment could not be confirmed' });
  }

  const payment = db.prepare('SELECT * FROM payments WHERE razorpay_order_id = ?').get(razorpay_order_id);
  if (!payment) return res.status(404).json({ error: 'Payment record not found' });

  db.prepare(`UPDATE payments SET status = 'completed', razorpay_payment_id = ? WHERE id = ?`)
    .run(razorpay_payment_id, payment.id);

  res.json({ ok: true });
});

// Razorpay server-to-server webhook — the reliable source of truth even if the tenant closes their browser mid-payment.
// Exported separately so server.js can mount it with a raw body parser (needed for signature verification).
function webhookHandler(req, res) {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) {
    console.warn('Razorpay webhook received but RAZORPAY_WEBHOOK_SECRET is not set — ignoring.');
    return res.status(503).end();
  }
  const signature = req.headers['x-razorpay-signature'];
  const expected = crypto.createHmac('sha256', secret).update(req.body).digest('hex');
  if (signature !== expected) return res.status(400).json({ error: 'Invalid webhook signature' });

  const event = JSON.parse(req.body.toString());
  if (event.event === 'payment.captured' || event.event === 'order.paid') {
    const orderId = event.payload && event.payload.payment && event.payload.payment.entity && event.payload.payment.entity.order_id;
    const paymentEntityId = event.payload && event.payload.payment && event.payload.payment.entity && event.payload.payment.entity.id;
    if (orderId) {
      db.prepare(`UPDATE payments SET status = 'completed', razorpay_payment_id = ? WHERE razorpay_order_id = ? AND status != 'completed'`)
        .run(paymentEntityId, orderId);
    }
  }
  res.json({ ok: true });
}

module.exports = router;
module.exports.webhookHandler = webhookHandler;
