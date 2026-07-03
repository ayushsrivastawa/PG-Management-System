const { DatabaseSync } = require('node:sqlite');
const path = require('path');
const fs = require('fs');
const bcrypt = require('bcryptjs');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'pg.sqlite');

const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK(role IN ('admin','tenant')),
  email TEXT UNIQUE,
  phone TEXT,
  password_hash TEXT NOT NULL,
  tenant_id TEXT,
  must_change_password INTEGER DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS password_resets (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  token TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used INTEGER DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sharing INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS beds (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'vacant' CHECK(status IN ('vacant','occupied')),
  rent REAL,
  tenant_id TEXT,
  FOREIGN KEY (room_id) REFERENCES rooms(id)
);

CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  id_type TEXT,
  id_number TEXT,
  room_id TEXT,
  bed_id TEXT,
  rent_amount REAL NOT NULL DEFAULT 0,
  deposit REAL NOT NULL DEFAULT 0,
  deposit_paid INTEGER NOT NULL DEFAULT 0,
  join_date TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','vacated')),
  vacate_date TEXT,
  deposit_refunded REAL
);

CREATE TABLE IF NOT EXISTS charges (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  type TEXT NOT NULL,
  description TEXT,
  amount REAL NOT NULL,
  date TEXT NOT NULL,
  month TEXT,
  room_id TEXT,
  bill_group TEXT
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  amount REAL NOT NULL,
  date TEXT NOT NULL,
  mode TEXT,
  note TEXT,
  purpose TEXT DEFAULT 'rent',
  status TEXT NOT NULL DEFAULT 'completed' CHECK(status IN ('pending','completed','failed')),
  razorpay_order_id TEXT,
  razorpay_payment_id TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  category TEXT,
  amount REAL NOT NULL,
  date TEXT NOT NULL,
  note TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  pg_name TEXT NOT NULL DEFAULT 'My PG',
  currency TEXT NOT NULL DEFAULT '₹',
  due_day INTEGER NOT NULL DEFAULT 5,
  late_fee REAL NOT NULL DEFAULT 0,
  wa_code TEXT NOT NULL DEFAULT '91'
);
`);

// ensure single settings row exists
const settingsRow = db.prepare('SELECT * FROM settings WHERE id = 1').get();
if (!settingsRow) {
  db.prepare(`INSERT INTO settings (id, pg_name, currency, due_day, late_fee, wa_code) VALUES (1, 'My PG', '₹', 5, 0, '91')`).run();
}

// seed admin user if none exists
const adminExists = db.prepare(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`).get();
if (!adminExists) {
  const email = process.env.ADMIN_EMAIL || 'admin@pg.local';
  const password = process.env.ADMIN_PASSWORD || 'changeme123';
  const hash = bcrypt.hashSync(password, 10);
  db.prepare(`INSERT INTO users (id, role, email, password_hash, created_at) VALUES (?, 'admin', ?, ?, ?)`)
    .run('admin_' + Date.now(), email, hash, new Date().toISOString());
  console.log('─────────────────────────────────────────────');
  console.log(' First-run: an admin account was created.');
  console.log(' Login email:    ' + email);
  console.log(' Login password: ' + password);
  console.log(' Change these via ADMIN_EMAIL / ADMIN_PASSWORD env vars,');
  console.log(' and change the password immediately after first login.');
  console.log('─────────────────────────────────────────────');
}

module.exports = db;
