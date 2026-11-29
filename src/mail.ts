import nodemailer from 'nodemailer';
import { decrypt, encrypt } from './auth.ts';
import type { Store } from './db.ts';

export interface SmtpConfig { host: string; port: number; secure: boolean; user: string; from: string; passSet: boolean }

export class MailError extends Error {}

export class Mailer {
  private store: Store;
  private secret: string;
  constructor(store: Store, secret: string) { this.store = store; this.secret = secret; }

  config(): SmtpConfig {
    const k = (n: string) => this.store.kv('smtp.' + n) ?? '';
    return { host: k('host'), port: Number(k('port') || 587), secure: k('secure') === '1', user: k('user'), from: k('from'), passSet: !!k('pass') };
  }

  /** An empty `pass` keeps the stored password. */
  save(c: { host: string; port: number; secure: boolean; user: string; from: string; pass?: string }) {
    this.store.setKv('smtp.host', c.host.trim());
    this.store.setKv('smtp.port', String(c.port));
    this.store.setKv('smtp.secure', c.secure ? '1' : '0');
    this.store.setKv('smtp.user', c.user.trim());
    this.store.setKv('smtp.from', c.from.trim());
    if (c.pass) this.store.setKv('smtp.pass', encrypt(this.secret, c.pass));
  }

  configured(): boolean {
    const c = this.config();
    return !!c.host && !!c.from;
  }

  async send(to: string | string[], subject: string, text: string): Promise<void> {
    const c = this.config();
    if (!c.host || !c.from) throw new MailError('Email is not set up. Add the SMTP settings first.');
    const pass = this.store.kv('smtp.pass');
    const transport = nodemailer.createTransport({
      host: c.host, port: c.port, secure: c.secure,
      auth: c.user ? { user: c.user, pass: pass ? decrypt(this.secret, pass) : '' } : undefined,
      connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000,
    });
    try {
      await transport.sendMail({ from: c.from, to, subject, text });
    } catch (e: any) {
      throw new MailError(`Could not send the email: ${e?.message ?? 'unknown error'}`);
    } finally {
      transport.close();
    }
  }
}
