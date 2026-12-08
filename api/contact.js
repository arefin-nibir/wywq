/**
 * POST /api/contact — Vercel serverless function behind the website contact form.
 *
 * Sends the inquiry by email through Resend (https://resend.com) using plain
 * fetch, so there are no dependencies to install.
 *
 * Environment variables (Vercel → Project → Settings → Environment Variables):
 *   RESEND_API_KEY  required  API key from resend.com
 *   CONTACT_TO      optional  inbox that receives inquiries (default hello@wywq.net)
 *   CONTACT_FROM    optional  verified sender, e.g. "WYW Quantum <website@wywq.net>"
 *                             (default Resend's shared onboarding sender, which can
 *                             only deliver to the email that owns the Resend account)
 */

const LIMITS = { name: 120, email: 200, company: 160, message: 5000 };
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const str = (v) => (typeof v === 'string' ? v.trim() : '');
const oneLine = (v) => v.replace(/[\r\n]+/g, ' ');
const escapeHtml = (v) =>
  v.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function send(res, status, payload) {
  res.setHeader('Cache-Control', 'no-store');
  return res.status(status).json(payload);
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return send(res, 405, { ok: false, error: 'Method not allowed.' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = null; }
  }
  if (!body || typeof body !== 'object') {
    return send(res, 400, { ok: false, error: 'Invalid request.' });
  }

  // Spam traps: a hidden "website" field humans never fill, and a minimum time
  // on the form. Bots get a fake success so they don't learn to adapt.
  if (str(body.website) || Number(body.elapsed) < 2500) {
    return send(res, 200, { ok: true });
  }

  const name = oneLine(str(body.name));
  const email = oneLine(str(body.email));
  const company = oneLine(str(body.company));
  const message = str(body.message);

  const errors = {};
  if (!name) errors.name = 'Please enter your name.';
  if (!EMAIL_RE.test(email)) errors.email = 'Please enter a valid email address.';
  if (message.length < 10) errors.message = 'Please tell us a little more (at least 10 characters).';
  for (const [k, max] of Object.entries(LIMITS)) {
    const v = { name, email, company, message }[k];
    if (v.length > max) errors[k] = `Please keep this under ${max} characters.`;
  }
  if (Object.keys(errors).length) {
    return send(res, 422, { ok: false, error: 'Please check the highlighted fields.', fields: errors });
  }

  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    console.error('[contact] RESEND_API_KEY is not set');
    return send(res, 500, { ok: false, error: 'Our contact service is temporarily unavailable.' });
  }

  const to = process.env.CONTACT_TO || 'hello@wywq.net';
  const from = process.env.CONTACT_FROM || 'WYW Quantum Website <onboarding@resend.dev>';
  const subject = `New inquiry — ${name}${company ? ` (${company})` : ''}`.slice(0, 180);

  const text = [
    `Name: ${name}`,
    `Email: ${email}`,
    `Organization: ${company || '—'}`,
    '',
    message,
    '',
    '— Sent from the contact form on wywq.vercel.app',
  ].join('\n');

  const row = (k, v) =>
    `<tr><td style="padding:6px 16px 6px 0;color:#6b7086;font:12px monospace;text-transform:uppercase;letter-spacing:.08em;vertical-align:top">${k}</td>` +
    `<td style="padding:6px 0;color:#111220;font:15px/1.5 -apple-system,Segoe UI,Arial,sans-serif">${v}</td></tr>`;
  const html =
    `<div style="max-width:620px;margin:0 auto;padding:28px;border:1px solid #e4e6ef;border-radius:14px;font-family:-apple-system,Segoe UI,Arial,sans-serif">` +
    `<p style="margin:0 0 18px;color:#2C46E0;font:600 12px monospace;letter-spacing:.14em;text-transform:uppercase">New website inquiry</p>` +
    `<table style="border-collapse:collapse;margin-bottom:20px">` +
    row('Name', escapeHtml(name)) +
    row('Email', `<a href="mailto:${escapeHtml(email)}" style="color:#2C46E0">${escapeHtml(email)}</a>`) +
    row('Organization', escapeHtml(company || '—')) +
    `</table>` +
    `<div style="padding:18px 20px;background:#f6f7fb;border-radius:10px;color:#111220;font:15px/1.65 -apple-system,Segoe UI,Arial,sans-serif;white-space:pre-wrap">${escapeHtml(message)}</div>` +
    `<p style="margin:18px 0 0;color:#82869a;font-size:12px">Reply to this email to respond directly to ${escapeHtml(name)}.</p>` +
    `</div>`;

  try {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to: [to], reply_to: email, subject, text, html }),
    });
    if (!r.ok) {
      console.error('[contact] Resend error', r.status, await r.text().catch(() => ''));
      return send(res, 502, { ok: false, error: 'We couldn’t send your message just now. Please try again shortly.' });
    }
    return send(res, 200, { ok: true });
  } catch (err) {
    console.error('[contact] Network error', err);
    return send(res, 502, { ok: false, error: 'We couldn’t send your message just now. Please try again shortly.' });
  }
};
