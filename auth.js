const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const nodemailer = require('nodemailer');

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  console.warn('WARNING: JWT_SECRET is not set. Using an insecure default — set JWT_SECRET in your environment before going live.');
}
const SECRET = JWT_SECRET || 'insecure-dev-secret-change-me';

function signToken(payload) {
  return jwt.sign(payload, SECRET, { expiresIn: '30d' });
}

function verifyToken(token) {
  return jwt.verify(token, SECRET);
}

function hashPassword(pw) {
  return bcrypt.hashSync(pw, 10);
}

function checkPassword(pw, hash) {
  return bcrypt.compareSync(pw, hash);
}

function createResetToken() {
  return crypto.randomBytes(24).toString('hex');
}

function createMailTransport() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT || 587);
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const secure = process.env.SMTP_SECURE === 'true' || (!process.env.SMTP_SECURE && port === 465);

  if (!host || !user || !pass) {
    console.warn('SMTP is not configured. Password reset and welcome emails will be logged to the console instead.');
    return null;
  }

  return nodemailer.createTransport({ host, port, secure, auth: { user, pass } });
}

async function sendMail({ to, subject, text, html }) {
  const transporter = createMailTransport();
  if (!transporter) {
    console.log(`[mail] To: ${to}\nSubject: ${subject}\n${text || html}`);
    return { ok: true, skipped: true };
  }

  const from = process.env.SMTP_FROM || process.env.SMTP_USER || 'pg-manager@example.com';
  await transporter.sendMail({ from, to, subject, text, html });
  return { ok: true };
}

async function sendPasswordResetEmail({ to, resetLink }) {
  return sendMail({
    to,
    subject: 'Reset your PG Manager password',
    text: `Use this link to reset your password: ${resetLink}`,
    html: `<p>Use this link to reset your password:</p><p><a href="${resetLink}">${resetLink}</a></p><p>If you did not request this, you can ignore this email.</p>`
  });
}

async function sendTenantWelcomeEmail({ to, name, email, tempPassword, appUrl }) {
  return sendMail({
    to,
    subject: 'Your PG account is ready',
    text: `Hello ${name},\nYour account has been created.\nEmail: ${email}\nTemporary password: ${tempPassword}\nPlease sign in here: ${appUrl}`,
    html: `<p>Hello ${name},</p><p>Your PG account has been created.</p><p><strong>Email:</strong> ${email}<br><strong>Temporary password:</strong> ${tempPassword}</p><p>Please sign in here: <a href="${appUrl}">${appUrl}</a></p><p>You will be asked to change your password on first login.</p>`
  });
}

// Express middleware: requires a valid JWT. Optionally restrict to a role.
function requireAuth(role) {
  return (req, res, next) => {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return res.status(401).json({ error: 'Not authenticated' });
    try {
      const decoded = verifyToken(token);
      if (role && decoded.role !== role) {
        return res.status(403).json({ error: 'Not authorized for this resource' });
      }
      req.user = decoded;
      next();
    } catch (e) {
      return res.status(401).json({ error: 'Invalid or expired session' });
    }
  };
}

module.exports = {
  signToken,
  verifyToken,
  hashPassword,
  checkPassword,
  requireAuth,
  createResetToken,
  sendPasswordResetEmail,
  sendTenantWelcomeEmail
};
