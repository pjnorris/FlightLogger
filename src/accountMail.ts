import type { Context } from 'hono';
import { newToken } from './auth.ts';
import { baseUrl, HttpError, type Ctx } from './ctx.ts';
import type { UserRec } from './db.ts';

const NO_MAIL = 'Email is not set up yet. Add the SMTP settings under Settings, Email first.';
const DAY = 86400000;
export const INVITE_DAYS = 7;

/** Email an invitation to finish registering. A new link replaces any earlier one. */
export async function sendInvite(ctx: Ctx, c: Context, u: UserRec, invitedBy: string): Promise<void> {
  if (!ctx.mailer.configured()) throw new HttpError(503, NO_MAIL);
  const { token, hash } = newToken();
  ctx.store.updateUser(u.id, { inviteTokenHash: hash, inviteTokenExpires: new Date(Date.now() + INVITE_DAYS * DAY).toISOString() });
  const hello = u.name && u.name !== u.email ? `Hello ${u.name},` : 'Hello,';
  await ctx.mailer.send(u.email, 'You are invited to the flight log',
    `${hello}\n\n${invitedBy} has invited you to the aircraft flight log.\n\nFinish setting up your account here:\n\n${baseUrl(ctx, c)}/login?invite=${token}\n\nYou will be asked for your name, a contact number, your pilot licence number and a password. The link works for ${INVITE_DAYS} days and only once.\n\nIf you were not expecting this, ignore this email.`);
  ctx.store.updateUser(u.id, { invitedAt: new Date().toISOString() });
}

/** Email a one-hour link to choose a new password. */
export async function sendResetLink(ctx: Ctx, c: Context, u: UserRec): Promise<void> {
  if (!ctx.mailer.configured()) throw new HttpError(503, NO_MAIL);
  const { token, hash } = newToken();
  ctx.store.updateUser(u.id, { resetTokenHash: hash, resetTokenExpires: new Date(Date.now() + 3600000).toISOString() });
  await ctx.mailer.send(u.email, 'Reset your password',
    `Hello ${u.name},\n\nChoose a new password here:\n\n${baseUrl(ctx, c)}/login?reset=${token}\n\nThe link works for one hour. If you did not ask for this, ignore this email.`);
}
