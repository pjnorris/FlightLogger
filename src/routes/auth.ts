import type { Hono } from 'hono';
import { setCookie, deleteCookie } from 'hono/cookie';
import { hashPassword, newToken, passwordProblem, sha256, verifyPassword } from '../auth.ts';
import { MailError } from '../mail.ts';
import { baseUrl, clientKey, type Ctx, type Env } from '../ctx.ts';
import { ValidationError, parseEmail, parseName } from '../validate.ts';

const DUMMY_HASH = hashPassword('not-a-real-password');
const DAY = 86400000;

/** Public account routes: sign in, register, confirm email, forgot and reset password. */
export function authRoutes(app: Hono<Env>, ctx: Ctx) {
  const { store, mailer, sessions, throttle } = ctx;

  const startSession = (c: any, u: { id: string; sessionVersion: number }) =>
    setCookie(c, 'fl_session', sessions.issue(u), { httpOnly: true, sameSite: 'Lax', path: '/', maxAge: 30 * 86400, secure: ctx.secureCookie });

  app.get('/api/public', (c) =>
    c.json({ registration: store.kv('allow_registration') !== '0' && mailer.configured() }));

  app.post('/api/login', async (c) => {
    const ip = clientKey(c);
    const body = await c.req.json().catch(() => ({}));
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const wait = Math.max(throttle.locked('ip:' + ip), throttle.locked('em:' + email));
    if (wait) return c.json({ error: `Too many attempts. Try again in ${wait} seconds.` }, 429);
    const u = email ? store.getUserByEmail(email) : null;
    const ok = typeof body.password === 'string' && verifyPassword(body.password, u ? u.passwordHash : DUMMY_HASH);
    if (!u || !ok) {
      throttle.fail('ip:' + ip); throttle.fail('em:' + email);
      return c.json({ error: 'Wrong email or password.' }, 401);
    }
    if (u.status === 'pending_email') return c.json({ error: 'Please confirm your email address first. Check your inbox for the link.' }, 403);
    if (u.status === 'pending_approval') return c.json({ error: 'Your email is confirmed. An administrator still needs to approve your access.' }, 403);
    if (u.status === 'disabled') return c.json({ error: 'This account has been disabled.' }, 403);
    throttle.ok('ip:' + ip); throttle.ok('em:' + email);
    store.updateUser(u.id, { lastLogin: new Date().toISOString() });
    startSession(c, u);
    return c.json({ ok: true });
  });

  app.post('/api/logout', (c) => { deleteCookie(c, 'fl_session', { path: '/' }); return c.json({ ok: true }); });

  app.post('/api/register', async (c) => {
    if (store.kv('allow_registration') === '0') return c.json({ error: 'Registration is closed.' }, 403);
    if (!mailer.configured()) return c.json({ error: 'Registration needs email, which has not been set up yet. Ask an administrator for an account.' }, 503);
    const key = 'reg:' + clientKey(c);
    const wait = throttle.locked(key);
    if (wait) return c.json({ error: `Too many attempts. Try again in ${wait} seconds.` }, 429);
    throttle.fail(key);
    const body = await c.req.json().catch(() => ({}));
    const name = parseName(body.name), email = parseEmail(body.email);
    const problem = passwordProblem(body.password);
    if (problem) throw new ValidationError(problem);

    const existing = store.getUserByEmail(email);
    // Same answer whether or not the address is already known, so this cannot be used to probe for accounts.
    const generic = { ok: true, message: 'If that address can be registered, a confirmation link is on its way.' };
    if (existing && existing.status !== 'pending_email') return c.json(generic);
    const { token, hash } = newToken();
    const expires = new Date(Date.now() + DAY).toISOString();
    let id: string;
    if (existing) { // still unconfirmed: replace the details and send a fresh link
      store.updateUser(existing.id, { name, passwordHash: hashPassword(body.password), emailTokenHash: hash, emailTokenExpires: expires });
      id = existing.id;
    } else {
      id = store.insertUser({ email, name, passwordHash: hashPassword(body.password), role: 'user', status: 'pending_email' }).id;
      store.updateUser(id, { emailTokenHash: hash, emailTokenExpires: expires });
    }
    try {
      await mailer.send(email, 'Confirm your email address',
        `Hello ${name},\n\nConfirm your email address to finish registering:\n\n${baseUrl(ctx, c)}/verify?token=${token}\n\nThe link works for 24 hours. After you confirm, an administrator needs to approve your access before you can sign in.\n\nIf you did not register, ignore this email.`);
    } catch (e) {
      if (e instanceof MailError) return c.json({ error: e.message }, 502);
      throw e;
    }
    return c.json(generic);
  });

  app.get('/verify', async (c) => {
    const token = c.req.query('token') ?? '';
    const u = token ? store.getUserByToken('email', sha256(token)) : null;
    if (!u || u.status !== 'pending_email' || !u.emailTokenExpires || u.emailTokenExpires < new Date().toISOString()) {
      return c.redirect('/login?notice=badlink');
    }
    store.updateUser(u.id, { status: 'pending_approval', emailTokenHash: null, emailTokenExpires: null });
    const admins = store.listUsers().filter((a) => a.role === 'admin' && a.status === 'active').map((a) => a.email);
    if (admins.length && mailer.configured()) {
      void mailer.send(admins, `${u.name} is waiting for approval`,
        `${u.name} (${u.email}) has confirmed their email address and is waiting for access.\n\nApprove or reject them in Settings, Users:\n${baseUrl(ctx, c)}/#/settings/users`).catch(() => {});
    }
    return c.redirect('/login?notice=verified');
  });

  app.post('/api/forgot', async (c) => {
    const key = 'fg:' + clientKey(c);
    const wait = throttle.locked(key);
    if (wait) return c.json({ error: `Too many attempts. Try again in ${wait} seconds.` }, 429);
    throttle.fail(key);
    const body = await c.req.json().catch(() => ({}));
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const u = email ? store.getUserByEmail(email) : null;
    if (u && u.status === 'active' && mailer.configured()) {
      const { token, hash } = newToken();
      store.updateUser(u.id, { resetTokenHash: hash, resetTokenExpires: new Date(Date.now() + 3600000).toISOString() });
      void mailer.send(u.email, 'Reset your password',
        `Hello ${u.name},\n\nChoose a new password here:\n\n${baseUrl(ctx, c)}/login?reset=${token}\n\nThe link works for one hour. If you did not ask for this, ignore this email.`).catch(() => {});
    }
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
    return c.json({ ok: true });
  });
}
