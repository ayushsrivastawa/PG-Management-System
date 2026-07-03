# PG Manager

A full-stack PG (paying guest accommodation) management system:

- **Real database** (SQLite, stored as a file — survives restarts, not browser storage)
- **Login with two roles**: admin (full control) and tenant (read-only view of their own account)
- **Razorpay integration** for online rent and deposit payments (UPI, cards, netbanking)
- Dynamic rooms/beds/rent — nothing is hardcoded, you set every price
- Rent generation, payment tracking, electricity bill splitting, expenses
- WhatsApp reminder links, printable receipts, Excel export

---

## 1. Run it locally first (5 minutes)

You need [Node.js](https://nodejs.org) version **22.5 or newer** installed (this app uses Node's built-in SQLite, so there's nothing extra to compile or install for the database).

```bash
cd pg-app
npm install
cp .env.example .env
```

Open `.env` and set at minimum:
- `JWT_SECRET` — any long random string
- `ADMIN_EMAIL` / `ADMIN_PASSWORD` — your first login (only used the very first time the app starts)

Then start it:

```bash
npm start
```

Visit `http://localhost:3000`, sign in with the admin email/password you set, and you're in.
Leave `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` blank for now — everything works except online payments until you add those (cash/manual payment recording works immediately).

**First thing to do:** go to Settings and change your password from the one in `.env`.

---

## 2. Setting up Razorpay (for real online payments)

1. Create a account at [razorpay.com](https://razorpay.com) and complete their KYC (needed before you can accept real payments — this is Razorpay's process, not something I can skip for you).
2. In **Test Mode** first: go to Dashboard → Settings → API Keys → Generate Test Key. Put these in your `.env`/host environment as `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`.
3. Test a payment yourself using Razorpay's [test card/UPI details](https://razorpay.com/docs/payments/payments/test-card-upi-details/) before going live.
4. Go to Dashboard → Settings → Webhooks → Add a webhook pointing to `https://yourdomain.com/api/payments/webhook`, select the `payment.captured` event, and copy the webhook secret into `RAZORPAY_WEBHOOK_SECRET`. This makes payment confirmation reliable even if a tenant closes their browser mid-payment.
5. Once you've tested it end-to-end, switch to **Live Mode** keys in Razorpay and update your environment variables.

---

## 3. Deploying so tenants and staff can reach it online

I'd recommend **Railway** (railway.app) — it's the simplest path for this app because it needs a persistent disk for the database file, which their free/hobby tier supports easily.

1. Push this folder to a GitHub repository.
2. On Railway: **New Project → Deploy from GitHub repo** → select your repo.
3. Add a **Volume** (Railway calls it a "Volume") mounted at `/app/data` — this is where `pg.sqlite` lives, so it survives redeploys.
4. In **Variables**, add: `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`.
5. Railway auto-detects `npm start` and deploys. You'll get a `.up.railway.app` URL — you can attach a custom domain later under Settings → Networking.
6. Update your Razorpay webhook URL to your real deployed domain once you have it.

**Alternative:** Render.com works too, but their free tier doesn't include persistent disks — you'd need a paid instance for the database file to survive redeploys. Railway's free tier is the easier starting point.

---

## 4. Day-to-day use

- **Register a tenant** with their email address to automatically create their own login — you'll be shown a temporary password once to share with them (e.g. via WhatsApp).
- **Generate rent** once a month from the Rent & Payments tab — it charges every active tenant their own rent amount.
- **Record a payment** (cash, UPI you received manually, bank transfer) any time — or let tenants pay online themselves via their portal, which uses Razorpay and updates automatically.
- Tenants log in at the same URL and only ever see their own room, rent, and payment history — they cannot see other tenants or edit anything.

---

## 5. Honest limitations to know about

- **Backups**: the SQLite file is real and persistent, but you're still responsible for backing it up. Use the Excel export regularly, and consider Railway's volume snapshot features.
- **Scale**: SQLite comfortably handles a single PG property with dozens of rooms. If you're managing many properties with high concurrent traffic, you'd eventually want to migrate to PostgreSQL — the code is organized so that's a contained change (mainly `db.js`).
- **Node version**: this relies on Node's built-in SQLite module (stable since Node 22.5, still marked experimental by Node.js itself). It's been reliable in testing here, but keep an eye on Node's release notes if you upgrade Node versions later.
- **Compliance**: Razorpay handles PCI compliance for card data — it never touches your server. But you're still responsible for basic operational security: keep `JWT_SECRET` and your Razorpay keys secret, use HTTPS (Railway provides this automatically), and don't commit `.env` to git.
