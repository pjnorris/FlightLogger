import type { Hono } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { hashPassword, passwordProblem, sha256, verifyPassword } from '../auth.ts';
import { sendResetLink } from '../accountMail.ts';
import { clientKey, type Ctx, type Env } from '../ctx.ts';
import { recordAudit } from '../audit.ts';
import { ValidationError, parseLicence, parseName, parsePhone } from '../validate.ts';

const DUMMY_HASH = hashPassword('not-a-real-password');

/** Public account routes: sign in, finish registering from an invitation, forgot and reset password. */
export function authRoutes(app: Hono<Env>, ctx: Ctx) {
  const { store, mailer, sessions, throttle } = ctx;

  const startSession = (c: any, u: { id: string; sessionVersion: number }) =>
    setCookie(c, 'fl_session', sessions.issue(u), { httpOnly: true, sameSite: 'Lax', path: '/', maxAge: 30 * 86400, secure: ctx.secureCookie });

  app.post('/api/login', async (c) => {
    const ip = clientKey(c);
    const body = await c.req.json().catch(() => ({}));
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const wait = Math.max(throttle.locked('ip:' + ip), throttle.locked('em:' + email));
    const shown = email.slice(0, 100) || '(no email)';
    if (wait) { recordAudit(ctx, c, 'auth.locked-out', { name: shown }, `Too many attempts, paused for ${wait} seconds`); return c.json({ error: `Too many attempts. Try again in ${wait} seconds.` }, 429); }
    const u = email ? store.getUserByEmail(email) : null;
    const ok = typeof body.password === 'string' && verifyPassword(body.password, u ? u.passwordHash : DUMMY_HASH);
    if (!u || !ok) {
      throttle.fail('ip:' + ip); throttle.fail('em:' + email);
      recordAudit(ctx, c, 'auth.login-failed', u ? { id: u.id, name: u.name } : { name: shown }, u ? `Wrong password for ${u.email}` : 'No account with that email');
      return c.json({ error: 'Wrong email or password.' }, 401);
    }
    if (u.status === 'invited') { recordAudit(ctx, c, 'auth.login-failed', { id: u.id, name: u.name }, 'Has not finished registering'); return c.json({ error: 'You have not finished registering. Use the link in your invitation email.' }, 403); }
    if (u.status === 'disabled') { recordAudit(ctx, c, 'auth.login-failed', { id: u.id, name: u.name }, 'Access has been revoked'); return c.json({ error: 'Your access has been revoked. Contact an administrator.' }, 403); }
    throttle.ok('ip:' + ip); throttle.ok('em:' + email);
    store.updateUser(u.id, { lastLogin: new Date().toISOString() });
    startSession(c, u);
    recordAudit(ctx, c, 'auth.login', { id: u.id, name: u.name }, u.email, u.id);
    return c.json({ ok: true });
  });

  app.post('/api/logout', (c) => {
    const s = sessions.parse(getCookie(c, 'fl_session'));
    const u = s ? store.getUser(s.userId) : null;
    if (u) recordAudit(ctx, c, 'auth.logout', { id: u.id, name: u.name }, u.email, u.id);
    deleteCookie(c, 'fl_session', { path: '/' });
    return c.json({ ok: true });
  });

  /** What the registration page shows for a valid invitation link. */
  const invited = (token: unknown) => {
    const u = typeof token === 'string' && token ? store.getUserByToken('invite', sha256(token)) : null;
    return u && u.status === 'invited' && u.inviteTokenExpires && u.inviteTokenExpires > new Date().toISOString() ? u : null;
  };
  const BAD_INVITE = 'This invitation link is invalid or has expired. Ask an administrator to send you a new one.';

  app.get('/api/invite', (c) => {
    const u = invited(c.req.query('token'));
    if (!u) return c.json({ error: BAD_INVITE }, 400);
    return c.json({ email: u.email, name: u.name === u.email ? '' : u.name });
  });

  // Only a person an administrator has added and invited can register: they supply their details and a password.
  app.post('/api/invite/complete', async (c) => {
    const key = 'inv:' + clientKey(c);
    const wait = throttle.locked(key);
    if (wait) return c.json({ error: `Too many attempts. Try again in ${wait} seconds.` }, 429);
    const body = await c.req.json().catch(() => ({}));
    const u = invited(body.token);
    if (!u) { throttle.fail(key); return c.json({ error: BAD_INVITE }, 400); }
    const name = parseName(body.name), phone = parsePhone(body.phone), licenceNumber = parseLicence(body.licenceNumber);
    const problem = passwordProblem(body.password);
    if (problem) throw new ValidationError(problem);
    store.updateUser(u.id, {
      name, phone, licenceNumber, passwordHash: hashPassword(body.password), status: 'active', registeredAt: new Date().toISOString(),
      inviteTokenHash: null, inviteTokenExpires: null, lastLogin: new Date().toISOString(),
    });
    startSession(c, store.getUser(u.id)!);
    recordAudit(ctx, c, 'auth.register', { id: u.id, name }, `${u.email} finished registering and signed in`, u.id);
    return c.json({ ok: true });
  });

  app.post('/api/forgot', async (c) => {
    const key = 'fg:' + clientKey(c);
    const wait = throttle.locked(key);
    if (wait) return c.json({ error: `Too many attempts. Try again in ${wait} seconds.` }, 429);
    throttle.fail(key);
    const body = await c.req.json().catch(() => ({}));
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const u = email ? store.getUserByEmail(email) : null;
    if (u && u.status === 'active' && mailer.configured()) void sendResetLink(ctx, c, u).catch(() => {});
    recordAudit(ctx, c, 'auth.forgot-password', u ? { id: u.id, name: u.name } : { name: email.slice(0, 100) || '(no email)' }, u ? 'Asked for a password reset link' : 'Asked for a reset link; no account with that email', u?.id ?? '');
    return c.json({ ok: true, message: 'If that address has an account, a reset link is on its way.' });
  });

  app.post('/api/reset', async (c) => {
    const body = await c.req.json().catch(() => ({}));
    const problem = passwordProblem(body.password);
    if (problem) throw new ValidationError(problem);
    const u = typeof body.token === 'string' && body.token ? store.getUserByToken('reset', sha256(body.token)) : null;
    if (!u || u.status !== 'active' || !u.resetTokenExpires || u.resetTokenExpires < new Date().toISOString()) {
      return c.json({ error: 'This reset link is invalid or has expired. Ask for a new one.' }, 400);
    }
    store.updateUser(u.id, { passwordHash: hashPassword(body.password), resetTokenHash: null, resetTokenExpires: null, bumpSession: true });
    recordAudit(ctx, c, 'auth.reset-password', { id: u.id, name: u.name }, 'Chose a new password from a reset link', u.id);
    return c.json({ ok: true });
  });
}
