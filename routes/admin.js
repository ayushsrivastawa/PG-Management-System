const express = require('express');
const router = express.Router();
const db = require('../db');
const XLSX = require('xlsx');
const { requireAuth, hashPassword, sendTenantWelcomeEmail } = require('../auth');
const { uid, todayStr, getSettings, tenantBalance, isOverdue, tenantPublic } = require('../helpers');

router.use(requireAuth('admin'));

/* ---------- ROOMS & BEDS ---------- */
router.get('/rooms', (req, res) => {
  const rooms = db.prepare('SELECT * FROM rooms').all();
  const beds = db.prepare('SELECT * FROM beds').all();
  const result = rooms.map(r => ({
    id: r.id, name: r.name, sharing: r.sharing,
    beds: beds.filter(b => b.room_id === r.id).map(b => ({
      id: b.id, name: b.name, status: b.status, rent: b.rent, tenantId: b.tenant_id
    }))
  }));
  res.json(result);
});

router.post('/rooms', (req, res) => {
  const { name, sharing, bedCount } = req.body || {};
  if (!name || !bedCount) return res.status(400).json({ error: 'Room name and bed count are required' });
  const roomId = uid('room');
  db.prepare('INSERT INTO rooms (id, name, sharing) VALUES (?, ?, ?)').run(roomId, name.trim(), Number(sharing) || Number(bedCount));
  const insertBed = db.prepare('INSERT INTO beds (id, room_id, name, status) VALUES (?, ?, ?, \'vacant\')');
  for (let i = 0; i < Number(bedCount); i++) {
    insertBed.run(uid('bed'), roomId, String.fromCharCode(65 + i));
  }
  res.json({ ok: true, id: roomId });
});

router.patch('/rooms/:id', (req, res) => {
  const { name } = req.body || {};
  if (name) db.prepare('UPDATE rooms SET name = ? WHERE id = ?').run(name.trim(), req.params.id);
  res.json({ ok: true });
});

router.post('/rooms/:id/beds', (req, res) => {
  const beds = db.prepare('SELECT * FROM beds WHERE room_id = ?').all(req.params.id);
  const letter = String.fromCharCode(65 + beds.length);
  const id = uid('bed');
  db.prepare('INSERT INTO beds (id, room_id, name, status) VALUES (?, ?, ?, \'vacant\')').run(id, req.params.id, letter);
  res.json({ ok: true, id });
});

router.patch('/beds/:id', (req, res) => {
  const { name } = req.body || {};
  if (name) db.prepare('UPDATE beds SET name = ? WHERE id = ?').run(name.trim(), req.params.id);
  res.json({ ok: true });
});

router.delete('/beds/:id', (req, res) => {
  const bed = db.prepare('SELECT * FROM beds WHERE id = ?').get(req.params.id);
  if (!bed) return res.status(404).json({ error: 'Bed not found' });
  if (bed.status === 'occupied') return res.status(400).json({ error: 'Vacate the tenant before removing this bed' });
  db.prepare('DELETE FROM beds WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

router.delete('/rooms/:id', (req, res) => {
  const beds = db.prepare('SELECT * FROM beds WHERE room_id = ?').all(req.params.id);
  if (beds.some(b => b.status === 'occupied')) {
    return res.status(400).json({ error: 'Cannot delete a room with occupied beds' });
  }
  db.prepare('DELETE FROM beds WHERE room_id = ?').run(req.params.id);
  db.prepare('DELETE FROM rooms WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

/* ---------- TENANTS ---------- */
router.get('/tenants', (req, res) => {
  const tenants = db.prepare('SELECT * FROM tenants ORDER BY join_date DESC').all();
  res.json(tenants.map(tenantPublic));
});

router.get('/tenants/:id', (req, res) => {
  const t = db.prepare('SELECT * FROM tenants WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Tenant not found' });
  const charges = db.prepare('SELECT * FROM charges WHERE tenant_id = ? ORDER BY date').all(t.id);
  const payments = db.prepare('SELECT * FROM payments WHERE tenant_id = ? ORDER BY date').all(t.id);
  res.json({ ...tenantPublic(t), charges, payments });
});

router.post('/tenants', async (req, res) => {
  const { name, phone, email, idType, idNumber, bedId, rentAmount, deposit, joinDate, loginPassword } = req.body || {};
  if (!name || !bedId || rentAmount == null) return res.status(400).json({ error: 'Name, bed and rent amount are required' });

  const bed = db.prepare('SELECT * FROM beds WHERE id = ?').get(bedId);
  if (!bed || bed.status !== 'vacant') return res.status(400).json({ error: 'That bed is not available' });

  const tenantId = uid('tenant');
  db.prepare(`INSERT INTO tenants (id, name, phone, email, id_type, id_number, room_id, bed_id, rent_amount, deposit, join_date, status)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`)
    .run(tenantId, name.trim(), phone || '', email || '', idType || '', idNumber || '',
      bed.room_id, bedId, Number(rentAmount) || 0, Number(deposit) || 0, joinDate || todayStr());

  db.prepare(`UPDATE beds SET status = 'occupied', tenant_id = ?, rent = ? WHERE id = ?`)
    .run(tenantId, Number(rentAmount) || 0, bedId);

  // create a login for the tenant if email provided
  if (email) {
    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email.trim().toLowerCase());
    if (!existing) {
      const pw = loginPassword && loginPassword.length >= 6 ? loginPassword : Math.random().toString(36).slice(2, 10);
      db.prepare(`INSERT INTO users (id, role, email, phone, password_hash, tenant_id, must_change_password, created_at)
                  VALUES (?, 'tenant', ?, ?, ?, ?, 1, ?)`)
        .run(uid('user'), email.trim().toLowerCase(), phone || '', hashPassword(pw), tenantId, new Date().toISOString());

      try {
        await sendTenantWelcomeEmail({
          to: email.trim().toLowerCase(),
          name: name.trim(),
          email: email.trim().toLowerCase(),
          tempPassword: pw,
          appUrl: process.env.APP_URL || 'http://localhost:3000'
        });
      } catch (err) {
        console.error('Tenant welcome email failed:', err);
      }

      return res.json({ ok: true, id: tenantId, tenantLoginCreated: true, tenantLoginEmail: email.trim().toLowerCase(), tenantTempPassword: pw });
    }
  }
  res.json({ ok: true, id: tenantId, tenantLoginCreated: false });
});

router.post('/tenants/:id/vacate', (req, res) => {
  const t = db.prepare('SELECT * FROM tenants WHERE id = ?').get(req.params.id);
  if (!t) return res.status(404).json({ error: 'Tenant not found' });
  const { vacateDate, depositRefunded } = req.body || {};
  db.prepare(`UPDATE tenants SET status = 'vacated', vacate_date = ?, deposit_refunded = ? WHERE id = ?`)
    .run(vacateDate || todayStr(), Number(depositRefunded) || 0, t.id);
  if (t.bed_id) db.prepare(`UPDATE beds SET status = 'vacant', tenant_id = NULL WHERE id = ?`).run(t.bed_id);
  res.json({ ok: true });
});

router.post('/tenants/:id/charges', (req, res) => {
  const { description, amount, date } = req.body || {};
  if (!amount) return res.status(400).json({ error: 'Amount is required' });
  const d = date || todayStr();
  db.prepare(`INSERT INTO charges (id, tenant_id, type, description, amount, date, month) VALUES (?, ?, 'other', ?, ?, ?, ?)`)
    .run(uid('chg'), req.params.id, description || '', Number(amount), d, d.slice(0, 7));
  res.json({ ok: true });
});

/* ---------- MANUAL PAYMENTS (cash / UPI recorded by admin) ---------- */
router.post('/tenants/:id/payments', (req, res) => {
  const { amount, date, mode, note } = req.body || {};
  if (!amount) return res.status(400).json({ error: 'Amount is required' });
  const id = uid('pay');
  db.prepare(`INSERT INTO payments (id, tenant_id, amount, date, mode, note, purpose, status, created_at)
              VALUES (?, ?, ?, ?, ?, ?, 'rent', 'completed', ?)`)
    .run(id, req.params.id, Number(amount), date || todayStr(), mode || 'Cash', note || '', new Date().toISOString());
  res.json({ ok: true, id });
});

/* ---------- RENT GENERATION ---------- */
router.post('/rent/generate', (req, res) => {
  const { month } = req.body || {};
  if (!month) return res.status(400).json({ error: 'Month is required (YYYY-MM)' });
  const tenants = db.prepare(`SELECT * FROM tenants WHERE status = 'active'`).all();
  let count = 0;
  tenants.forEach(t => {
    const already = db.prepare(`SELECT id FROM charges WHERE tenant_id = ? AND month = ? AND type = 'rent'`).get(t.id, month);
    if (!already) {
      db.prepare(`INSERT INTO charges (id, tenant_id, type, description, amount, date, month) VALUES (?, ?, 'rent', 'Monthly rent', ?, ?, ?)`)
        .run(uid('chg'), t.id, t.rent_amount, month + '-01', month);
      count++;
    }
  });
  res.json({ ok: true, generated: count, total: tenants.length });
});

router.post('/late-fees/apply', (req, res) => {
  const { month } = req.body || {};
  const settings = getSettings();
  const fee = Number(settings.late_fee) || 0;
  if (fee <= 0) return res.status(400).json({ error: 'Late fee is not configured' });
  const tenants = db.prepare(`SELECT * FROM tenants WHERE status = 'active'`).all().filter(isOverdue);
  let count = 0;
  tenants.forEach(t => {
    const already = db.prepare(`SELECT id FROM charges WHERE tenant_id = ? AND month = ? AND type = 'latefee'`).get(t.id, month);
    if (!already) {
      db.prepare(`INSERT INTO charges (id, tenant_id, type, description, amount, date, month) VALUES (?, ?, 'latefee', 'Late fee', ?, ?, ?)`)
        .run(uid('chg'), t.id, fee, todayStr(), month);
      count++;
    }
  });
  res.json({ ok: true, applied: count });
});

/* ---------- ELECTRICITY ---------- */
router.post('/electricity', (req, res) => {
  const { roomId, month, total, splitMethod, manualShares } = req.body || {};
  if (!roomId || !month || total == null) return res.status(400).json({ error: 'Room, month and total are required' });
  const beds = db.prepare(`SELECT * FROM beds WHERE room_id = ? AND status = 'occupied'`).all(roomId);
  const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId);
  if (beds.length === 0) return res.status(400).json({ error: 'This room has no active tenants' });
  const billGroup = uid('bill');

  if (splitMethod === 'manual' && manualShares) {
    Object.entries(manualShares).forEach(([tenantId, amt]) => {
      if (Number(amt) > 0) {
        db.prepare(`INSERT INTO charges (id, tenant_id, type, description, amount, date, month, room_id, bill_group)
                    VALUES (?, ?, 'electricity', ?, ?, ?, ?, ?, ?)`)
          .run(uid('chg'), tenantId, 'Electricity (' + room.name + ')', Number(amt), month + '-01', month, roomId, billGroup);
      }
    });
  } else {
    const share = Math.round(Number(total) / beds.length);
    beds.forEach(b => {
      db.prepare(`INSERT INTO charges (id, tenant_id, type, description, amount, date, month, room_id, bill_group)
                  VALUES (?, ?, 'electricity', ?, ?, ?, ?, ?, ?)`)
        .run(uid('chg'), b.tenant_id, 'Electricity (' + room.name + ')', share, month + '-01', month, roomId, billGroup);
    });
  }
  res.json({ ok: true });
});

router.get('/electricity', (req, res) => {
  const rows = db.prepare(`SELECT * FROM charges WHERE type = 'electricity' ORDER BY date DESC`).all();
  res.json(rows);
});

/* ---------- EXPENSES ---------- */
router.get('/expenses', (req, res) => {
  res.json(db.prepare('SELECT * FROM expenses ORDER BY date DESC').all());
});
router.post('/expenses', (req, res) => {
  const { category, amount, date, note } = req.body || {};
  if (!amount) return res.status(400).json({ error: 'Amount is required' });
  const id = uid('exp');
  db.prepare('INSERT INTO expenses (id, category, amount, date, note) VALUES (?, ?, ?, ?, ?)')
    .run(id, category || 'Other', Number(amount), date || todayStr(), note || '');
  res.json({ ok: true, id });
});
router.delete('/expenses/:id', (req, res) => {
  db.prepare('DELETE FROM expenses WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

/* ---------- SETTINGS ---------- */
router.get('/settings', (req, res) => res.json(getSettings()));
router.patch('/settings', (req, res) => {
  const { pgName, currency, dueDay, lateFee, waCode } = req.body || {};
  db.prepare('UPDATE settings SET pg_name = ?, currency = ?, due_day = ?, late_fee = ?, wa_code = ? WHERE id = 1')
    .run(pgName, currency, Number(dueDay) || 5, Number(lateFee) || 0, waCode || '91');
  res.json({ ok: true });
});

/* ---------- DASHBOARD ---------- */
router.get('/dashboard', (req, res) => {
  const beds = db.prepare('SELECT * FROM beds').all();
  const occ = beds.filter(b => b.status === 'occupied').length;
  const tenants = db.prepare(`SELECT * FROM tenants WHERE status = 'active'`).all();
  const overdue = tenants.filter(isOverdue);
  const month = todayStr().slice(0, 7);
  const collected = db.prepare(`SELECT COALESCE(SUM(amount),0) t FROM payments WHERE date LIKE ? AND status='completed'`).get(month + '%').t;
  const expenses = db.prepare(`SELECT COALESCE(SUM(amount),0) t FROM expenses WHERE date LIKE ?`).get(month + '%').t;
  const outstanding = tenants.reduce((s, t) => { const b = tenantBalance(t.id); return s + (b > 0 ? b : 0); }, 0);
  res.json({
    totalBeds: beds.length, occupied: occ, vacant: beds.length - occ,
    activeTenants: tenants.length, overdueCount: overdue.length,
    collectedThisMonth: collected, expensesThisMonth: expenses, totalOutstanding: outstanding,
    overdueTenants: overdue.map(tenantPublic)
  });
});

/* ---------- EXCEL EXPORT ---------- */
router.get('/export', (req, res) => {
  const tenants = db.prepare('SELECT * FROM tenants').all();
  const rooms = db.prepare('SELECT * FROM rooms').all();
  const beds = db.prepare('SELECT * FROM beds').all();
  const charges = db.prepare('SELECT * FROM charges').all();
  const payments = db.prepare('SELECT * FROM payments').all();
  const expenses = db.prepare('SELECT * FROM expenses').all();
  const tenantName = id => (tenants.find(t => t.id === id) || {}).name || '';

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(tenants.map(t => ({
    Name: t.name, Phone: t.phone, Email: t.email, Room: (rooms.find(r => r.id === t.room_id) || {}).name,
    Bed: (beds.find(b => b.id === t.bed_id) || {}).name, Rent: t.rent_amount, Deposit: t.deposit,
    JoinDate: t.join_date, Status: t.status, VacateDate: t.vacate_date, Balance: tenantBalance(t.id)
  }))), 'Tenants');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(beds.map(b => ({
    Room: (rooms.find(r => r.id === b.room_id) || {}).name, Bed: b.name, Status: b.status, Rent: b.rent, Tenant: tenantName(b.tenant_id)
  }))), 'Rooms & beds');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(charges.map(c => ({
    Date: c.date, Month: c.month, Tenant: tenantName(c.tenant_id), Type: c.type, Description: c.description, Amount: c.amount
  }))), 'Charges');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(payments.map(p => ({
    Date: p.date, Tenant: tenantName(p.tenant_id), Amount: p.amount, Mode: p.mode, Status: p.status, Note: p.note
  }))), 'Payments');
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(expenses.map(e => ({
    Date: e.date, Category: e.category, Amount: e.amount, Note: e.note
  }))), 'Expenses');

  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  res.setHeader('Content-Disposition', 'attachment; filename="pg-export.xlsx"');
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.send(buf);
});

module.exports = router;
