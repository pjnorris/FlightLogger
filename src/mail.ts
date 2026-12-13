import nodemailer from 'nodemailer';
import { decrypt, encrypt } from './auth.ts';
import type { Store } from './db.ts';

export type SmtpSecurity = 'starttls' | 'tls' | 'none';
export interface SmtpConfig { host: string; port: number; security: SmtpSecurity; secure: boolean; verifyCert: boolean; user: string; from: string; passSet: boolean }

export class MailError extends Error {}

export class Mailer {
  private store: Store;
  private secret: string;
  constructor(store: Store, secret: string) { this.store = store; this.secret = secret; }

  config(): SmtpConfig {
    const k = (n: string) => this.store.kv('smtp.' + n) ?? '';
    // Older installs only stored a "secure" flag: 1 meant TLS from the start, 0 meant STARTTLS.
    const stored = k('security');
    const security: SmtpSecurity = stored === 'tls' || stored === 'none' || stored === 'starttls' ? stored : k('secure') === '1' ? 'tls' : 'starttls';
    return { host: k('host'), port: Number(k('port') || 587), security, secure: security === 'tls', verifyCert: k('verify_cert') !== '0', user: k('user'), from: k('from'), passSet: !!k('pass') };
  }

  /** An empty `pass` keeps the stored password. */
  save(c: { host: string; port: number; security: SmtpSecurity; verifyCert: boolean; user: string; from: string; pass?: string }) {
    this.store.setKv('smtp.host', c.host.trim());
    this.store.setKv('smtp.port', String(c.port));
    this.store.setKv('smtp.security', c.security);
    this.store.setKv('smtp.secure', c.security === 'tls' ? '1' : '0');
    this.store.setKv('smtp.verify_cert', c.verifyCert ? '1' : '0');
    this.store.setKv('smtp.user', c.user.trim());
    this.store.setKv('smtp.from', c.from.trim());
    if (c.pass) this.store.setKv('smtp.pass', encrypt(this.secret, c.pass));
  }

  configured(): boolean {
    const c = this.config();
    return !!c.host && !!c.from;
  }

  /** `html` is optional; the plain `text` is always sent too, for mail apps that do not show HTML. */
  async send(to: string | string[], subject: string, text: string, html?: string): Promise<void> {
    const c = this.config();
    if (!c.host || !c.from) throw new MailError('Email is not set up. Add the SMTP settings first.');
    const stored = this.store.kv('smtp.pass');
    let pass = '';
    try { pass = stored ? decrypt(this.secret, stored) : ''; } catch {
      throw new MailError('The saved SMTP password cannot be read: the secret it was saved with (SESSION_SECRET) has changed. Enter the password again under Settings, Email.');
    }
    const transport = nodemailer.createTransport({
      host: c.host, port: c.port, secure: c.security === 'tls',
      requireTLS: c.security === 'starttls', ignoreTLS: c.security === 'none',
      tls: { rejectUnauthorized: c.verifyCert },
      auth: c.user ? { user: c.user, pass } : undefined,
      connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
    });
    try {
      await transport.sendMail({ from: c.from, to, subject, text, ...(html ? { html } : {}) });
    } catch (e: any) {
      throw new MailError(`Could not send the email: ${e?.message ?? 'unknown error'}`);
    } finally {
      transport.close();
    }
  }
}
