/*
 * Every email the app sends, as HTML with a plain-text twin built from the same parts.
 * The HTML is table-based with inline styles, the only layout that works across mail apps (Outlook, Gmail, Apple Mail).
 * The logo is styled text, not an image, so it shows even when a mail app blocks pictures.
 */

export interface EmailParts {
  /** Shown by most inboxes next to the subject; not part of the visible message. */
  preheader: string;
  heading: string;
  greeting?: string;
  /** Plain text; each is a paragraph. */
  paragraphs: string[];
  /** A coloured banner above the text, for warnings. */
  alert?: { tone: 'bad' | 'warn' | 'info'; text: string };
  /** The main action; the address is also written out underneath for mail apps that block buttons. */
  button?: { label: string; url: string };
  /** Label and value rows, shown as a table. */
  details?: [string, string][];
  /** A block of already-sanitised HTML (rich text from the app) with its plain-text version. */
  quote?: { title: string; html: string; text: string };
  /** Small print under the button (how long a link lasts, and so on). */
  note?: string;
  /** "You are receiving this email because …". */
  reason: string;
  /** Who it was sent to, for the disclaimer. */
  recipient?: string;
  /** The app's address, linked in the footer. */
  site: string;
}

const esc = (s: string) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

const C = { ink: '#16232c', muted: '#566673', line: '#d9e1e7', page: '#eef2f5', card: '#ffffff', accent: '#0b6286', bad: '#b3261e', warn: '#8a5a00', info: '#0b6286' };
const FONT = "'IBM Plex Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const MONO = "'IBM Plex Mono', Menlo, Consolas, 'Courier New', monospace";
const TINT = { bad: '#fbeceb', warn: '#fdf4e3', info: '#e8f2f7' };

export function renderEmail(p: EmailParts): { html: string; text: string } {
  const host = p.site.replace(/^https?:\/\//, '');
  const para = (t: string) => `<p style="margin:0 0 14px;font:15px/1.55 ${FONT};color:${C.ink}">${esc(t)}</p>`;
  const alert = p.alert
    ? `<tr><td class="px" style="padding:0 32px 18px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td style="background:${TINT[p.alert.tone]};border-left:4px solid ${C[p.alert.tone]};border-radius:6px;padding:12px 14px;font:600 14px/1.45 ${FONT};color:${C[p.alert.tone]}">${esc(p.alert.text)}</td></tr></table></td></tr>`
    : '';
  const details = p.details?.length
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 18px;border:1px solid ${C.line};border-radius:8px;border-collapse:separate">${p.details.map(([k, v], i) =>
      `<tr><td style="padding:9px 14px;${i ? `border-top:1px solid ${C.line};` : ''}font:600 12px/1.4 ${FONT};letter-spacing:.04em;text-transform:uppercase;color:${C.muted};width:38%;vertical-align:top">${esc(k)}</td><td style="padding:9px 14px;${i ? `border-top:1px solid ${C.line};` : ''}font:15px/1.4 ${FONT};color:${C.ink}">${esc(v)}</td></tr>`).join('')}</table>`
    : '';
  const quote = p.quote
    ? `<p style="margin:0 0 6px;font:600 12px/1.4 ${FONT};letter-spacing:.04em;text-transform:uppercase;color:${C.muted}">${esc(p.quote.title)}</p><div style="margin:0 0 18px;padding:12px 16px;border-left:3px solid ${C.line};font:15px/1.55 ${FONT};color:${C.ink}">${p.quote.html}</div>`
    : '';
  const button = p.button
    ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 18px"><tr><td style="border-radius:8px;background:${C.accent}"><a href="${esc(p.button.url)}" style="display:inline-block;padding:13px 26px;font:600 16px/1 ${FONT};color:#ffffff;text-decoration:none;border-radius:8px">${esc(p.button.label)}</a></td></tr></table>
       <p style="margin:0 0 6px;font:13px/1.5 ${FONT};color:${C.muted}">If the button does not work, copy this address into your browser:</p>
       <p style="margin:0 0 16px;font:13px/1.5 ${MONO};word-break:break-all"><a href="${esc(p.button.url)}" style="color:${C.accent}">${esc(p.button.url)}</a></p>`
    : '';
  const note = p.note ? `<p style="margin:0;font:13px/1.5 ${FONT};color:${C.muted}">${esc(p.note)}</p>` : '';
  const forWhom = p.recipient ? ` for ${esc(p.recipient)}` : ' for the people it was addressed to';

  const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only"><title>${esc(p.heading)}</title>
<style>@media (max-width:480px){.px{padding-left:20px!important;padding-right:20px!important}.outer{padding:16px 6px!important}}</style></head>
<body style="margin:0;padding:0;background:${C.page}">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${esc(p.preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.page}"><tr><td align="center" class="outer" style="padding:28px 12px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px">
    <tr><td style="padding:0 4px 18px">
      <table role="presentation" cellpadding="0" cellspacing="0"><tr>
        <td style="border:2px solid ${C.ink};border-radius:7px;padding:7px 14px;font:700 18px/1 ${MONO};letter-spacing:4px;color:${C.ink};background:#ffffff">FLIGHT&nbsp;LOG</td>
        <td style="padding-left:12px;font:13px/1.3 ${FONT};color:${C.muted}">Aircraft flight log</td>
      </tr></table>
    </td></tr>
    <tr><td style="background:${C.card};border:1px solid ${C.line};border-radius:12px;border-top:4px solid ${C.accent}">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        <tr><td class="px" style="padding:28px 32px 6px"><h1 style="margin:0 0 16px;font:600 22px/1.3 ${FONT};color:${C.ink}">${esc(p.heading)}</h1></td></tr>
        ${alert}
        <tr><td class="px" style="padding:0 32px 26px">
          ${p.greeting ? para(p.greeting) : ''}
          ${p.paragraphs.map(para).join('')}
          ${details}${quote}${button}${note}
        </td></tr>
      </table>
    </td></tr>
    <tr><td style="padding:20px 8px 0;font:12px/1.6 ${FONT};color:${C.muted}">
      <p style="margin:0 0 8px">You are receiving this email because ${esc(p.reason)}.</p>
      <p style="margin:0 0 8px">This message is intended only${forWhom}. Links in it are personal to you, so please do not forward it. If you received it by mistake, please delete it; no action is needed. We will never ask for your password by email.</p>
      <p style="margin:0">Sent by Flight Log &middot; <a href="${esc(p.site)}" style="color:${C.muted}">${esc(host)}</a></p>
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;

  const text = [
    p.heading.toUpperCase(), '',
    p.alert ? `!! ${p.alert.text}\n` : null,
    p.greeting ? p.greeting + '\n' : null,
    ...p.paragraphs.map((t) => t + '\n'),
    p.details?.length ? p.details.map(([k, v]) => `${k}: ${v}`).join('\n') + '\n' : null,
    p.quote ? `${p.quote.title}:\n${p.quote.text}\n` : null,
    p.button ? `${p.button.label}:\n${p.button.url}\n` : null,
    p.note ? p.note + '\n' : null,
    '--',
    `You are receiving this email because ${p.reason}.`,
    `This message is intended only ${p.recipient ? 'for ' + p.recipient : 'for the people it was addressed to'}. Links in it are personal to you, so please do not forward it. If you received it by mistake, please delete it; no action is needed. We will never ask for your password by email.`,
    `Sent by Flight Log - ${p.site}`,
  ].filter((x) => x !== null).join('\n');

  return { html, text };
}
