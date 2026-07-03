require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');

require('./db'); // initializes the database and seeds the admin account on first run

const app = express();

const paymentsRouter = require('./routes/payments');

// Razorpay webhook needs the raw request body for signature verification,
// so it must be registered BEFORE express.json() and given its own raw parser.
app.post('/api/payments/webhook', express.raw({ type: 'application/json' }), paymentsRouter.webhookHandler);

app.use(cors());
app.use(express.json());

app.use('/api/auth', require('./routes/auth'));
app.use('/api/admin', require('./routes/admin'));
app.use('/api/tenant', require('./routes/tenant'));
app.use('/api/payments', paymentsRouter);

app.get('/api/health', (req, res) => res.json({ ok: true, time: new Date().toISOString() }));

app.use(express.static(path.join(__dirname, 'public')));
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'login.html'));
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`PG Manager running on http://localhost:${PORT}`);
});
