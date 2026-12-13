import type { Context } from 'hono';
import { newToken } from './auth.ts';
import { baseUrl, HttpError, type Ctx } from './ctx.ts';
import type { UserRec } from './db.ts';
import { renderEmail } from './emailTemplate.ts';

const NO_MAIL = 'Email is not set up yet. Add the SMTP settings under Settings, Email first.';
const DAY = 86400000;
export const INVITE_DAYS = 7;

/** Email an invitation to finish registering. A new link replaces any earlier one. */
export async function sendInvite(ctx: Ctx, c: Context, u: UserRec, invitedBy: string): Promise<void> {
  if (!ctx.mailer.configured()) throw new HttpError(503, NO_MAIL);
  const { token, hash } = newToken();
  ctx.store.updateUser(u.id, { inviteTokenHash: hash, inviteTokenExpires: new Date(Date.now() + INVITE_DAYS * DAY).toISOString() });
  const site = baseUrl(ctx, c);
  const named = u.name && u.name !== u.email;
  const m = renderEmail({
    preheader: `${invitedBy} has invited you to the flight log. Finish setting up your account.`,
    heading: 'You are invited to the flight log',
    greeting: named ? `Hello ${u.name},` : 'Hello,',
    paragraphs: [
      `${invitedBy} has invited you to the aircraft flight log, where you can book the aircraft, log your flights and see notices and defects.`,
      'To finish setting up your account, you will be asked for your name, a contact number, your pilot licence number and a password.',
    ],
    button: { label: 'Set up my account', url: `${site}/login?invite=${token}` },
    note: `The link works for ${INVITE_DAYS} days and only once. If you were not expecting this invitation, you can ignore this email.`,
    reason: `${invitedBy} added ${u.email} to the flight log`,
    recipient: u.email,
    site,
  });
  await ctx.mailer.send(u.email, 'You are invited to the flight log', m.text, m.html);
  ctx.store.updateUser(u.id, { invitedAt: new Date().toISOString() });
}

/** Email a one-hour link to choose a new password. */
export async function sendResetLink(ctx: Ctx, c: Context, u: UserRec): Promise<void> {
  if (!ctx.mailer.configured()) throw new HttpError(503, NO_MAIL);
  const { token, hash } = newToken();
  ctx.store.updateUser(u.id, { resetTokenHash: hash, resetTokenExpires: new Date(Date.now() + 3600000).toISOString() });
  const site = baseUrl(ctx, c);
  const m = renderEmail({
    preheader: 'Choose a new password for the flight log. The link works for one hour.',
    heading: 'Reset your password',
    greeting: `Hello ${u.name},`,
    paragraphs: ['Someone, hopefully you, asked to reset the password for your flight log account. Choose a new one with the button below.'],
    button: { label: 'Choose a new password', url: `${site}/login?reset=${token}` },
    note: 'The link works for one hour and only once. If you did not ask for this, ignore this email: your password stays as it is.',
    reason: `a password reset was requested for ${u.email}`,
    recipient: u.email,
    site,
  });
  await ctx.mailer.send(u.email, 'Reset your password', m.text, m.html);
}
