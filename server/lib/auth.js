// Operator-endpoint authentication (SECURITY_AUDIT_SPEC A-01/A-02).
// Everything except the public surface (/health, the Meta webhook, and the
// portal which carries its own token auth) requires the admin API key.
// Enforcement is gated on STUDIO_AUTH_REQUIRED so the server can deploy
// before the frontend ships its Authorization header — flip the flag on
// Railway once both sides are live.

import crypto from 'node:crypto';

// '/booster-webhook' carries its own bearer (BOT_WEBHOOK_SECRET, checked in
// the route itself) — it is the booster's outbox push, not an operator call.
const PUBLIC_PATHS = ['/health', '/wa-inbound', '/booster-webhook'];
// '/c/' is the short connect link a CLIENT opens — same public surface as
// '/oauth/', and it only redirects to a signed state that is validated there.
// '/meeting/' is the owner's one-tap approval page from the Telegram links —
// its one-time token is the credential (routes/meeting-approval.js).
// '/client-draft/' is the same pattern for client-mode shadow-week drafts
// (routes/client-drafts.js) — one-time token, same credential model.
// '/onboard' is the Embedded Signup launcher (routes/onboard.js) — public
// identifiers only; the Facebook login inside the popup is the credential.
// '/cron/' endpoints carry their own constant-time bearer (CRON_SECRET) —
// the global gate must let them through so that check can run at all.
const PUBLIC_PREFIXES = ['/portal/', '/oauth/', '/c/', '/meeting/', '/client-draft/', '/onboard', '/cron/'];

let warnedOff = false;

// The admin key itself, whatever STUDIO_AUTH_REQUIRED says — for surfaces that
// must be Diva's only (the tester screen). No ADMIN_API_KEY set → refused.
export function hasAdminKey(req) {
  const key = (req.headers?.authorization ?? '').replace(/^Bearer\s+/i, '');
  const expected = process.env.ADMIN_API_KEY ?? '';
  try {
    return !!expected && key.length === expected.length &&
      crypto.timingSafeEqual(Buffer.from(key), Buffer.from(expected));
  } catch { return false; }
}

export function studioAuth(req, res, next) {
  if (process.env.STUDIO_AUTH_REQUIRED !== 'true') {
    if (!warnedOff) {
      console.warn('[auth] STUDIO_AUTH_REQUIRED is not "true" — operator endpoints are OPEN');
      warnedOff = true;
    }
    return next();
  }

  if (PUBLIC_PATHS.includes(req.path) || PUBLIC_PREFIXES.some(p => req.path.startsWith(p))) {
    return next();
  }

  const key = (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
  const expected = process.env.ADMIN_API_KEY ?? '';
  try {
    if (expected && key.length === expected.length &&
        crypto.timingSafeEqual(Buffer.from(key), Buffer.from(expected))) {
      return next();
    }
  } catch { /* length mismatch */ }

  return res.status(401).json({ status: 'error', message: 'unauthorized' });
}
