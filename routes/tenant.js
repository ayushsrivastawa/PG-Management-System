const express = require('express');
const router = express.Router();
const db = require('../db');
const { requireAuth } = require('../auth');
const { tenantPublic } = require('../helpers');

router.use(requireAuth('tenant'));

// A tenant can only ever read their own tenantId, taken from their signed JWT — never from the URL/body.
router.get('/me', (req, res) => {
  const t = db.prepare('SELECT * FROM tenants WHERE id = ?').get(req.user.tenantId);
  if (!t) return res.status(404).json({ error: 'Tenant record not found' });
  const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(t.room_id);
  const bed = db.prepare('SELECT * FROM beds WHERE id = ?').get(t.bed_id);
  res.json({ ...tenantPublic(t), roomName: room ? room.name : null, bedName: bed ? bed.name : null });
});

router.get('/ledger', (req, res) => {
  const charges = db.prepare('SELECT * FROM charges WHERE tenant_id = ? ORDER BY date').all(req.user.tenantId);
  const payments = db.prepare(`SELECT * FROM payments WHERE tenant_id = ? ORDER BY date`).all(req.user.tenantId);
  res.json({ charges, payments });
});

const settingsHelper = require('../helpers').getSettings;
router.get('/settings', (req, res) => {
  const s = settingsHelper();
  res.json({ pgName: s.pg_name, currency: s.currency });
});

module.exports = router;
