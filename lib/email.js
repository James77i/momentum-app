/* ============================================================
   lib/email.js — transactional email via Resend.
   ------------------------------------------------------------
   Resend's free tier (no credit card required to sign up) gives
   you 3,000 emails/month / 100 a day, sent via a simple HTTPS API
   — no SMTP server to run, which matters here since Vercel
   functions are serverless.

   Setup:
     1. Create a free account at https://resend.com
     2. Grab an API key from the dashboard
     3. Set these in Vercel Project Settings > Environment Variables
        (and in your local .env):
          RESEND_API_KEY=re_xxxxxxxx
          EMAIL_FROM="Momentum <onboarding@resend.dev>"
            — "onboarding@resend.dev" works immediately with no setup.
              Once you verify your own domain in Resend, switch this
              to something like "Momentum <hello@yourdomain.com>".
          APP_URL=https://your-deployed-app.vercel.app
            — used to build the links inside emails.

   If RESEND_API_KEY isn't set, emails are logged to the console
   instead of sent — so signup/login/reset flows still work locally
   without an email account, you just won't get a real email.
   ============================================================ */

const RESEND_API_KEY = process.env.RESEND_API_KEY;
const EMAIL_FROM = process.env.EMAIL_FROM || 'Momentum <onboarding@resend.dev>';
const APP_URL = (process.env.APP_URL || 'http://localhost:3000').replace(/\/$/, '');

async function sendEmail({ to, subject, html }) {
  if (!RESEND_API_KEY) {
    console.log('--- EMAIL (no RESEND_API_KEY set, printing instead of sending) ---');
    console.log('To:', to, '\nSubject:', subject, '\n\n', html);
    console.log('--- END EMAIL ---');
    return { ok: true, simulated: true };
  }

  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ from: EMAIL_FROM, to: [to], subject, html }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      console.error('Resend send failed:', res.status, body);
      return { ok: false };
    }
    return { ok: true };
  } catch (err) {
    console.error('Resend send error:', err);
    return { ok: false };
  }
}

function wrapEmail(title, bodyHtml) {
  return `
  <div style="font-family: -apple-system, Helvetica, Arial, sans-serif; max-width: 480px; margin: 0 auto; padding: 32px 24px;">
    <div style="font-family: Helvetica, Arial, sans-serif; font-weight: 700; font-size: 20px; color: #40039d; letter-spacing: 0.02em; margin-bottom: 24px;">
      <span style="display:inline-flex; width:28px; height:28px; background:#40039d; color:#fff; border-radius:8px; text-align:center; line-height:28px; margin-right:8px;">M</span>MOMENTUM
    </div>
    <h1 style="font-size: 18px; color: #2b1250; margin: 0 0 16px;">${title}</h1>
    <div style="font-size: 14px; line-height: 1.6; color: #4b3d6b;">${bodyHtml}</div>
    <div style="margin-top: 32px; padding-top: 16px; border-top: 1px solid #eee; font-size: 12px; color: #8a7aa8;">
      If you didn't request this, you can safely ignore this email.
    </div>
  </div>`;
}

function sendVerificationEmail(to, name, token) {
  const link = `${APP_URL}/verify-email.html?token=${encodeURIComponent(token)}`;
  return sendEmail({
    to,
    subject: 'Confirm your Momentum account',
    html: wrapEmail('Confirm your email', `
      <p>Hi ${escapeHtml(name)},</p>
      <p>Welcome to Momentum — click below to activate your account:</p>
      <p style="margin: 24px 0;">
        <a href="${link}" style="background:#40039d; color:#fff; padding:12px 24px; border-radius:30px; text-decoration:none; font-weight:600; font-size:14px;">Activate my account</a>
      </p>
      <p>Or paste this link into your browser:<br>${link}</p>
      <p>This link expires in 24 hours.</p>
    `),
  });
}

function sendPasswordResetEmail(to, name, token) {
  const link = `${APP_URL}/reset-password.html?token=${encodeURIComponent(token)}`;
  return sendEmail({
    to,
    subject: 'Reset your Momentum password',
    html: wrapEmail('Reset your password', `
      <p>Hi ${escapeHtml(name)},</p>
      <p>We received a request to reset your Momentum password. Click below to choose a new one:</p>
      <p style="margin: 24px 0;">
        <a href="${link}" style="background:#40039d; color:#fff; padding:12px 24px; border-radius:30px; text-decoration:none; font-weight:600; font-size:14px;">Reset password</a>
      </p>
      <p>Or paste this link into your browser:<br>${link}</p>
      <p>This link expires in 1 hour. If you didn't request it, your password is still safe — just ignore this email.</p>
    `),
  });
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

module.exports = { sendEmail, sendVerificationEmail, sendPasswordResetEmail };
