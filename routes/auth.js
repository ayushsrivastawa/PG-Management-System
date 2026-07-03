const express = require('express');
const router = express.Router();
const db = require('../db');
const { uid } = require('../helpers');
const { signToken, checkPassword, hashPassword, requireAuth, createResetToken, sendPasswordResetEmail } = require('../auth');

// Login for both admin and tenant users
router.post('/login', (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) return res.status(400).json({ error: 'Email and password are required' });

  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(String(email).trim().toLowerCase());
  if (!user || !checkPassword(password, user.password_hash)) {
    return res.status(401).json({ error: 'Incorrect email or password' });
  }

  const token = signToken({ id: user.id, role: user.role, tenantId: user.tenant_id || null });
  res.json({
    token,
    role: user.role,
    mustChangePassword: !!user.must_change_password,
    name: user.role === 'tenant'
      ? (db.prepare('SELECT name FROM tenants WHERE id = ?').get(user.tenant_id) || {}).name
      : 'Admin'
  });
});

router.post('/forgot-password', async (req, res) => {
  const { email } = req.body || {};
  if (!email) return res.status(400).json({ error: 'Email is required' });

  const normalized = String(email).trim().toLowerCase();
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(normalized);

  if (user) {
    const token = createResetToken();
    const expiresAt = new Date(Date.now() + 1000 * 60 * 60).toISOString();
    db.prepare('INSERT INTO password_resets (id, user_id, token, expires_at, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(uid('pr'), user.id, token, expiresAt, new Date().toISOString());

    const resetLink = `${process.env.APP_URL || 'http://localhost:3000'}/reset-password.html?token=${token}`;
    try {
      await sendPasswordResetEmail({ to: user.email, resetLink });
    } catch (err) {
      console.error('Password reset email failed:', err);
    }
  }

  res.json({ ok: true, message: 'If an account exists, a reset link has been sent to the email address.' });
});

router.post('/reset-password', (req, res) => {
  const { token, newPassword } = req.body || {};
  if (!token || !newPassword || String(newPassword).length < 6) {
    return res.status(400).json({ error: 'A valid reset token and new password are required' });
  }

  const resetRow = db.prepare('SELECT * FROM password_resets WHERE token = ? AND used = 0').get(token);
  if (!resetRow) return res.status(400).json({ error: 'Reset link is invalid or has already been used' });
  if (new Date(resetRow.expires_at) < new Date()) return res.status(400).json({ error: 'Reset link has expired' });

  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?')
    .run(hashPassword(String(newPassword)), resetRow.user_id);
  db.prepare('UPDATE password_resets SET used = 1 WHERE id = ?').run(resetRow.id);

  res.json({ ok: true });
});

// Change your own password (any logged-in user)
router.post('/change-password', requireAuth(), (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!newPassword || newPassword.length < 6) {
    return res.status(400).json({ error: 'New password must be at least 6 characters' });
  }
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!user || !checkPassword(currentPassword || '', user.password_hash)) {
    return res.status(401).json({ error: 'Current password is incorrect' });
  }
  db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0 WHERE id = ?')
    .run(hashPassword(newPassword), user.id);
  res.json({ ok: true });
});

module.exports = router;
