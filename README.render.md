Render deployment checklist
==========================

1. Push this project to GitHub.
2. In Render, create a New Web Service from the GitHub repo.
3. Render will use the included render.yaml file.
4. Update these environment variables in Render:
   - JWT_SECRET: a long random string
   - APP_URL: https://your-app-name.onrender.com
   - ADMIN_EMAIL: the first admin login email
   - ADMIN_PASSWORD: the first admin password
   - RAZORPAY_KEY_ID: from Razorpay Dashboard
   - RAZORPAY_KEY_SECRET: from Razorpay Dashboard
   - RAZORPAY_WEBHOOK_SECRET: from Razorpay webhook settings
   - SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS / SMTP_FROM: optional for email
5. Render does not provide persistent disk by default for free plans, so for a real production deployment you should use a paid instance or a persistent volume approach.
6. After deploy, open the app and log in with the admin email/password you set.
