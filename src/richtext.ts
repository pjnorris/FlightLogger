/**
 * Rich text (notice board entries, defect descriptions) arrives as HTML from the browser's editor. It is rebuilt
 * here from an allowlist: only plain formatting tags survive, no attributes except a checked link address, and all
 * other text is escaped. The output is what is stored and later shown to everyone, so this is the line of defence
 * against one user's text running script in another user's browser. (The page's content security policy, which
 * allows no inline script, is a second one; the browser cleans again before showing it, a third.)
 */

/** Tags kept, with the name they are written as. Anything else is dropped (its text is kept). */
const KEEP: Record<string, string> = {
  p: 'p', div: 'p', br: 'br', hr: 'hr',
  strong: 'strong', b: 'strong', em: 'em', i: 'em', u: 'u', s: 's', strike: 's', del: 's',
  h1: 'h2', h2: 'h2', h3: 'h3', h4: 'h4',
  ul: 'ul', ol: 'ol', li: 'li', blockquote: 'blockquote', pre: 'pre', code: 'code', a: 'a',
};
const VOID = new Set(['br', 'hr']);
/** Tags whose contents are dropped along with them. */
const DROP = new Set(['script', 'style', 'iframe', 'object', 'embed', 'template', 'noscript', 'textarea', 'select', 'svg', 'math', 'head', 'title', 'xmp', 'noembed', 'noframes', 'frameset', 'frame', 'applet']);

export const MAX_RICH_INPUT = 200_000;
/** Photos and videos uploaded for notices. Only these addresses are allowed in an <img> or <video>. */
export const MEDIA_SRC = /^\/api\/notices\/media\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Display sizes for a photo or video: small, medium, large, full width. */
export const MEDIA_SIZES = new Set(['s', 'm', 'l', 'full']);
/** The media ids a cleaned notice refers to. */
export const mediaIds = (html: string) => [...String(html ?? '').matchAll(/\/api\/notices\/media\/([0-9a-f-]{36})/g)].map((m) => m[1]!);
export const MAX_RICH_OUTPUT = 60_000;

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', colon: ':', tab: '\t', newline: '\n' };

/** Turns character references into characters (enough to read a link address the way a browser would). */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);?/gi, (m, e: string) => {
    if (e[0] === '#') {
      const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '';
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

const escText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escAttr = (s: string) => escText(s).replace(/"/g, '&quot;');

/** A link address that is safe to keep: http, https or mailto only, after decoding as a browser would. */
export function safeHref(raw: string): string | null {
  // Browsers ignore control characters and whitespace inside a scheme ("java\tscript:"), so remove them before checking.
  const v = decodeEntities(raw).replace(/[\u0000- \u007f-\u009f]+/g, '');
  if (!/^(https?:\/\/|mailto:)/i.test(v)) return null;
  return v.slice(0, 2000);
}

const attr = (attrs: string, name: string) => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(attrs);
  return m ? decodeEntities(m[1] ?? m[2] ?? m[3] ?? '') : null;
};

/**
 * The cleaned HTML. Unknown tags are dropped, their text kept; open tags are closed; stray closing tags are ignored.
 * With `media`, photos and videos uploaded to the app (MEDIA_SRC) are kept, with a size and, for photos, a caption.
 */
export function sanitizeHtml(input: string, opts: { media?: boolean } = {}): string {
  if (typeof input !== 'string' || !input) return '';
  const out: string[] = [];
  const open: string[] = [];
  const re = /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<![^>]*>?|<\?[^>]*>?|<\/?([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|<|[^<]+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input))) {
    const tok = m[0];
    if (tok === '<') { out.push('&lt;'); continue; }
    if (tok[0] !== '<') { out.push(escText(decodeEntities(tok))); continue; }
    if (!m[1]) continue; // comment, doctype, CDATA, processing instruction: dropped
    const name = m[1].toLowerCase();
    const closing = tok[1] === '/';
    if (DROP.has(name)) {
      if (!closing && !/\/\s*>$/.test(tok)) {
        // Skip everything up to the matching close tag (or the end).
        const end = new RegExp(`</${name}\\s*>`, 'ig');
        end.lastIndex = re.lastIndex;
        const e = end.exec(input);
        re.lastIndex = e ? end.lastIndex : input.length;
      }
      continue;
    }
    if (name === 'img' || name === 'video') {
      if (closing) continue;
      const src = attr(m[2] ?? '', 'src') ?? '';
      const size = attr(m[2] ?? '', 'data-size') ?? 'm';
      const ok = opts.media && MEDIA_SRC.test(src);
      if (name === 'video') {
        // Its contents (fallback text, <source>, <track>) are dropped; the element is rebuilt with fixed attributes.
        const end = /<\/video\s*>/ig;
        end.lastIndex = re.lastIndex;
        const e = end.exec(input);
        re.lastIndex = e ? end.lastIndex : input.length;
        if (ok) out.push(`<video src="${src}" data-size="${MEDIA_SIZES.has(size) ? size : 'm'}" controls preload="metadata" playsinline></video>`);
      } else if (ok) out.push(`<img src="${src}" alt="${escAttr((attr(m[2] ?? '', 'alt') ?? '').slice(0, 200))}" data-size="${MEDIA_SIZES.has(size) ? size : 'm'}">`);
      continue;
    }
    const tag = KEEP[name];
    if (!tag) continue;
    if (closing) {
      const at = open.lastIndexOf(tag);
      if (at < 0) continue;
      while (open.length > at) out.push(`</${open.pop()}>`);
      continue;
    }
    if (VOID.has(tag)) { out.push(`<${tag}>`); continue; }
    if (tag === 'a') {
      const hm = /(?:^|\s)href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i.exec(m[2] ?? '');
      const href = hm ? safeHref(hm[1] ?? hm[2] ?? hm[3] ?? '') : null;
      if (!href) continue; // a link without a safe address keeps only its text
      out.push(`<a href="${escAttr(href)}" target="_blank" rel="noopener noreferrer nofollow">`);
    } else out.push(`<${tag}>`);
    open.push(tag);
  }
  while (open.length) out.push(`</${open.pop()}>`);
  // Empty paragraphs and headings that editors leave behind.
  return out.join('').replace(/<(p|h2|h3|h4)>(?:\s|&nbsp;|\u00a0|<br>)*<\/\1>/g, '').trim();
}

/** Plain text of cleaned HTML, for CSV exports, emails and the audit log. */
export function htmlToText(html: string): string {
  return decodeEntities(String(html ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|h[1-6]|li|blockquote|pre)>/gi, '\n')
    .replace(/<li>/gi, '• ')
    .replace(/<[^>]*>/g, ''))
    .replace(/ /g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
