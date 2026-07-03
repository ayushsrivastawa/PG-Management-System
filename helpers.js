const crypto = require('crypto');
const db = require('./db');

function uid(prefix) {
  return (prefix ? prefix + '_' : '') + crypto.randomBytes(8).toString('hex');
}

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}

function getSettings() {
  return db.prepare('SELECT * FROM settings WHERE id = 1').get();
}

function tenantBalance(tenantId) {
  const charged = db.prepare('SELECT COALESCE(SUM(amount),0) AS total FROM charges WHERE tenant_id = ?').get(tenantId).total;
  const paid = db.prepare(`SELECT COALESCE(SUM(amount),0) AS total FROM payments WHERE tenant_id = ? AND status = 'completed'`).get(tenantId).total;
  return charged - paid;
}

function isOverdue(tenant) {
  if (tenant.status !== 'active') return false;
  const bal = tenantBalance(tenant.id);
  if (bal <= 0) return false;
  const settings = getSettings();
  const day = new Date().getDate();
  return day > (settings.due_day || 5);
}

function tenantPublic(t) {
  return {
    id: t.id, name: t.name, phone: t.phone, email: t.email,
    idType: t.id_type, idNumber: t.id_number,
    roomId: t.room_id, bedId: t.bed_id,
    rentAmount: t.rent_amount, deposit: t.deposit, depositPaid: !!t.deposit_paid,
    joinDate: t.join_date, status: t.status, vacateDate: t.vacate_date,
    depositRefunded: t.deposit_refunded,
    balance: tenantBalance(t.id),
    overdue: isOverdue(t)
  };
}

module.exports = { uid, todayStr, getSettings, tenantBalance, isOverdue, tenantPublic };
