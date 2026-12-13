import { h, imageViewer } from './common.js';

/*
 * Rich text: a small editor (headings, bold, italic, underline, strike, lists, quote, links, rule, undo) and a viewer.
 * The server rebuilds every rich text field from an allowlist (src/richtext.ts) before storing it; this file cleans
 * again on paste and before showing anything, so nothing but plain formatting ever reaches the page.
 */
const KEEP = { P: 'p', DIV: 'p', BR: 'br', HR: 'hr', STRONG: 'strong', B: 'strong', EM: 'em', I: 'em', U: 'u', S: 's', STRIKE: 's', DEL: 's',
  H1: 'h2', H2: 'h2', H3: 'h3', H4: 'h4', UL: 'ul', OL: 'ol', LI: 'li', BLOCKQUOTE: 'blockquote', PRE: 'pre', CODE: 'code', A: 'a' };
const DROP = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'TEMPLATE', 'NOSCRIPT', 'TEXTAREA', 'SELECT', 'SVG', 'MATH', 'HEAD', 'TITLE', 'IMG', 'VIDEO', 'AUDIO', 'CANVAS', 'FORM', 'INPUT', 'BUTTON']);
const safeHref = (v) => { const s = String(v ?? '').replace(/[\u0000- \u007f-\u009f]+/g, ''); return /^(https?:\/\/|mailto:)/i.test(s) ? s : null; };

/** Photos and videos uploaded to the notice board; nothing else is ever shown. */
const MEDIA_SRC = /^\/api\/notices\/media\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const MEDIA_SIZES = [['s', 'Small'], ['m', 'Medium'], ['l', 'Large'], ['full', 'Full width']];
const sizeOf = (v) => (MEDIA_SIZES.some(([k]) => k === v) ? v : 'm');
/** A clean <img> or <video> for an uploaded file, or null. `editing` makes it a single, non-editable object. */
function mediaEl(n, editing) {
  const src = n.getAttribute('src') ?? '';
  if (!MEDIA_SRC.test(src)) return null;
  const el = document.createElement(n.nodeName === 'VIDEO' ? 'video' : 'img');
  el.setAttribute('src', src);
  el.dataset.size = sizeOf(n.getAttribute('data-size'));
  if (el.nodeName === 'IMG') { el.alt = (n.getAttribute('alt') ?? '').slice(0, 200); el.loading = 'lazy'; }
  else { el.controls = true; el.preload = 'metadata'; el.playsInline = true; el.setAttribute('playsinline', ''); }
  if (editing) el.contentEditable = 'false';
  return el;
}

/** Copies the allowed part of `src` into `dst` (an element of the live document). The parsed document is inert. */
function copyClean(src, dst, opts = {}) {
  for (const n of src.childNodes) {
    if (n.nodeType === 3) { dst.append(document.createTextNode(n.nodeValue)); continue; }
    if (n.nodeType !== 1) continue;
    if (opts.media && (n.nodeName === 'IMG' || n.nodeName === 'VIDEO')) { const m = mediaEl(n, opts.editing); if (m) dst.append(m); continue; }
    if (DROP.has(n.nodeName)) continue;
    const tag = KEEP[n.nodeName];
    if (!tag) { copyClean(n, dst, opts); continue; } // unknown wrapper (span, font...): keep its text
    if (tag === 'a') {
      const href = safeHref(n.getAttribute('href'));
      if (!href) { copyClean(n, dst, opts); continue; }
      const a = document.createElement('a');
      a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer nofollow';
      copyClean(n, a, opts); dst.append(a); continue;
    }
    const el = document.createElement(tag);
    if (tag !== 'br' && tag !== 'hr') copyClean(n, el, opts);
    dst.append(el);
  }
  return dst;
}
const parse = (html) => new DOMParser().parseFromString(`<body>${html ?? ''}</body>`, 'text/html').body;

const BLOCKS = new Set(['P', 'H2', 'H3', 'H4', 'UL', 'OL', 'BLOCKQUOTE', 'PRE', 'HR']);
/** Puts loose text at the top level into paragraphs and removes empty paragraphs. */
function tidy(box) {
  let run = null;
  for (const n of [...box.childNodes]) {
    if (n.nodeType === 1 && BLOCKS.has(n.nodeName)) { run = null; continue; }
    if (n.nodeName === 'BR' && !run) { n.remove(); continue; }
    if (!run) { run = document.createElement('p'); box.insertBefore(run, n); }
    run.append(n);
  }
  for (const el of box.querySelectorAll('p,h2,h3,h4,li,blockquote')) {
    if (!el.textContent.replace(/\u00a0/g, ' ').trim() && !el.querySelector('hr,img,video')) el.remove();
  }
  return box;
}
/** Cleaned HTML, as a string. */
export function cleanHtml(html, opts = {}) { return tidy(copyClean(parse(html), document.createElement('div'), { media: opts.media })).innerHTML; }
/** True when there is no text in it (an empty editor still holds an empty paragraph or a <br>). */
export const isBlank = (html) => !parse(html).textContent.trim() && !/<(hr|img|video)/i.test(html ?? '');

/** Shows stored rich text. With `media`, uploaded photos and videos are shown at their chosen size. */
export function richView(html, cls = '', opts = {}) {
  const box = copyClean(parse(html), h('div', { class: 'rich ' + cls }), { media: opts.media });
  // Photos open in the image viewer, with the others in the same text as previous / next.
  const imgs = [...box.querySelectorAll('img[data-size]')];
  imgs.forEach((im, n) => {
    im.classList.add('zoomable'); im.tabIndex = 0; im.setAttribute('role', 'button'); im.title = 'Open full size';
    const open = () => imageViewer(imgs.map((x) => ({ src: x.getAttribute('src'), name: x.alt })), n);
    im.addEventListener('click', open);
    im.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
  });
  return box;
}

/** Plain text of rich text, for previews in a list. */
export const richText = (html) => parse(html).textContent.replace(/\s+/g, ' ').trim();

const BUTTONS = [
  ['formatBlock:h2', 'H2', 'Heading'], ['formatBlock:h3', 'H3', 'Subheading'], ['formatBlock:p', '¶', 'Normal text'], null,
  ['bold', 'B', 'Bold (Ctrl+B)'], ['italic', 'I', 'Italic (Ctrl+I)'], ['underline', 'U', 'Underline (Ctrl+U)'], ['strikeThrough', 'S', 'Strikethrough'], null,
  ['insertUnorderedList', '•', 'Bulleted list'], ['insertOrderedList', '1.', 'Numbered list'], ['formatBlock:blockquote', '❝', 'Quote'], null,
  ['link', '🔗', 'Add a link'], ['unlink', '🔗✕', 'Remove the link'], ['insertHorizontalRule', '―', 'Dividing line'], ['removeFormat', '⌫', 'Clear formatting'], null,
  ['undo', '↶', 'Undo (Ctrl+Z)'], ['redo', '↷', 'Redo'],
];

/**
 * A rich text editor. Returns { el, value(), isEmpty(), focus() }. value() is cleaned HTML ('' when empty).
 * Formatting uses the browser's editing commands, which every current browser still supports.
 */
export function richEditor(html = '', { label = 'Text', placeholder = '', rows = 8, media = false, upload = null } = {}) {
  const area = h('div', { class: 'rte-area rich', contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-label': label, 'data-placeholder': placeholder, style: `min-height:${rows * 1.5}em` });
  area.append(...copyClean(parse(html), document.createElement('div'), { media, editing: true }).childNodes);
  /** An empty editor holds one empty paragraph, so the first line typed is a paragraph too. */
  const ensurePara = () => {
    if (area.textContent.trim() || area.querySelector('p,h2,h3,h4,ul,ol,blockquote,pre,hr')) return;
    area.innerHTML = '<p><br></p>';
    if (document.activeElement === area) { const r = document.createRange(); r.setStart(area.firstChild, 0); r.collapse(true); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); }
  };
  ensurePara();
  /** In an empty editor the cursor goes to the start of the first line, wherever it was clicked. */
  const caretToStart = () => {
    if (!isBlank(area.innerHTML)) return;
    const first = area.querySelector('p,h2,h3,h4,li,blockquote,pre') ?? area;
    const r = document.createRange(); r.setStart(first, 0); r.collapse(true);
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
  };
  area.addEventListener('focus', () => { ensurePara(); caretToStart(); });
  // A click lands after focus and would move the cursor to where it was clicked; put it back while still empty.
  area.addEventListener('mouseup', () => setTimeout(caretToStart, 0));
  area.addEventListener('touchend', () => setTimeout(caretToStart, 0));
  const cmd = (name, arg) => {
    area.focus();
    try { document.execCommand('styleWithCSS', false, false); document.execCommand('defaultParagraphSeparator', false, 'p'); } catch { /* older browsers */ }
    document.execCommand(name, false, arg);
    sync();
  };
  const buttons = [];
  const bar = h('div', { class: 'rte-bar', role: 'toolbar', 'aria-label': label + ' formatting' }, BUTTONS.map((b) => {
    if (!b) return h('span', 'rte-sep');
    const [action, text, title] = b;
    const btn = h('button', { type: 'button', class: 'rte-btn rte-' + action.replace(/[^a-z0-9]/gi, ''), title, 'aria-label': title }, text);
    // mousedown keeps the selection in the text while the button is pressed.
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', () => {
      if (action === 'link') {
        const sel = window.getSelection();
        const url = prompt('Link address (https://…)', 'https://');
        const href = url && safeHref(url.trim());
        if (!url) return;
        if (!href) { alert('Links must start with https://, http:// or mailto:'); return; }
        if (sel && sel.isCollapsed) cmd('insertHTML', `<a href="${href.replace(/"/g, '&quot;')}">${href.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))}</a>`);
        else cmd('createLink', href);
        return;
      }
      const [name, arg] = action.split(':');
      cmd(name, arg ? `<${arg}>` : undefined);
    });
    buttons.push([action, btn]);
    return btn;
  }));
  /** Shows which formatting applies where the cursor is. */
  const sync = () => {
    for (const [action, btn] of buttons) {
      let on = false;
      try {
        if (['bold', 'italic', 'underline', 'strikeThrough', 'insertUnorderedList', 'insertOrderedList'].includes(action)) on = document.queryCommandState(action);
        if (action === 'underline' && document.getSelection()?.anchorNode?.parentElement?.closest('a')) on = false; // links are drawn underlined
        else if (action.startsWith('formatBlock:')) on = String(document.queryCommandValue('formatBlock')).toLowerCase() === action.split(':')[1];
      } catch { /* not supported */ }
      btn.classList.toggle('on', on);
      if (['bold', 'italic', 'underline', 'strikeThrough', 'insertUnorderedList', 'insertOrderedList'].includes(action) || action.startsWith('formatBlock:')) btn.setAttribute('aria-pressed', String(on));
    }
    area.classList.toggle('rte-empty', isBlank(area.innerHTML)); // not 'empty': that class centres text elsewhere in the app
  };
  const onSel = () => { if (document.body.contains(area)) { if (area.contains(document.getSelection()?.anchorNode)) sync(); } else document.removeEventListener('selectionchange', onSel); };
  document.addEventListener('selectionchange', onSel);
  area.addEventListener('input', () => { ensurePara(); sync(); });
  // Pasted or dropped content is cleaned first: formatting from Word or a web page keeps its structure only.
  area.addEventListener('paste', (e) => {
    const cd = e.clipboardData;
    if (!cd) return;
    e.preventDefault();
    const pastedHtml = cd.getData('text/html');
    if (pastedHtml) document.execCommand('insertHTML', false, cleanHtml(pastedHtml, { media }));
    else document.execCommand('insertText', false, cd.getData('text/plain'));
    sync();
  });
  area.addEventListener('drop', (e) => {
    if (!e.dataTransfer?.files?.length) return;
    e.preventDefault();
    if (media && upload) { const r = document.caretRangeFromPoint?.(e.clientX, e.clientY); if (r) saved = r; addFiles([...e.dataTransfer.files]); }
  });
  // Links are not followed while editing; Ctrl/Cmd-click opens them.
  area.addEventListener('click', (e) => { const a = e.target.closest?.('a'); if (a && (e.ctrlKey || e.metaKey)) window.open(a.href, '_blank', 'noopener'); });
  // ---- Photos and videos (notice board) ----
  let saved = null; // where the cursor was before the file picker took focus
  let picked = null; // the photo or video being sized
  const status = h('div', { class: 'rte-status', role: 'status', 'aria-live': 'polite' });
  const mediaBar = h('div', { class: 'rte-mediabar', hidden: true, role: 'toolbar', 'aria-label': 'Photo or video size' });
  const sizeBtns = MEDIA_SIZES.map(([k, text]) => {
    const b = h('button', { type: 'button', class: 'rte-btn', 'data-size': k, 'aria-pressed': 'false' }, text);
    b.addEventListener('click', () => { if (picked) { picked.dataset.size = k; pick(picked); } });
    return b;
  });
  const removeBtn = h('button', { type: 'button', class: 'rte-btn danger' }, 'Remove');
  removeBtn.addEventListener('click', () => {
    if (!picked) return;
    const box = picked.parentElement;
    picked.remove();
    if (box && box !== area && !box.textContent.trim() && !box.querySelector('img,video,hr')) box.remove();
    pick(null); ensurePara(); sync();
  });
  mediaBar.append(h('span', 'rte-mediabar-label', 'Size:'), ...sizeBtns, removeBtn);
  const pick = (m) => {
    if (picked && picked !== m) picked.classList.remove('rte-picked');
    picked = m && area.contains(m) ? m : null;
    mediaBar.hidden = !picked;
    if (!picked) return;
    picked.classList.add('rte-picked');
    // A photo or video added now goes after the one picked.
    let top = picked; while (top.parentNode && top.parentNode !== area) top = top.parentNode;
    if (top.parentNode === area) { const r = document.createRange(); r.setStartAfter(top); r.collapse(true); saved = r; }
    for (const b of sizeBtns) { const on = b.dataset.size === picked.dataset.size; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
  };
  const remember = () => { const sel = getSelection(); if (sel?.rangeCount && area.contains(sel.anchorNode)) saved = sel.getRangeAt(0).cloneRange(); };
  /** Puts a block (the photo or video in its own paragraph, then an empty line) where the cursor was. */
  const insertBlock = (node) => {
    const p = document.createElement('p'); p.append(node);
    const after = document.createElement('p'); after.append(document.createElement('br'));
    let top = saved && area.contains(saved.startContainer) ? saved.startContainer : null;
    if (saved?.startContainer === area) top = area.childNodes[saved.startOffset - 1] ?? null;
    while (top && top.parentNode !== area) top = top.parentNode;
    if (top && top.nodeType === 1 && isBlank(top.innerHTML) && !top.querySelector('img,video,hr')) top.replaceWith(p);
    else if (top) top.after(p);
    else if (saved?.startContainer === area && saved.startOffset === 0) area.prepend(p);
    else area.append(p);
    p.after(after);
    // Typing goes on below the new photo or video.
    area.focus();
    const r = document.createRange(); r.setStart(after, 0); r.collapse(true); saved = r.cloneRange();
    const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
    sync();
  };
  const addFiles = async (files) => {
    for (const file of files) {
      if (!/^(image|video)\//.test(file.type)) { status.textContent = `${file.name}: only photos and videos can be added.`; continue; }
      status.textContent = `Uploading ${file.name}…`;
      try {
        const m = await upload(file, (done, total) => { status.textContent = `Uploading ${file.name}… ${total ? Math.round((done / total) * 100) : 0}%`; });
        const tmp = document.createElement(m.kind === 'video' ? 'video' : 'img');
        tmp.setAttribute('src', m.url); tmp.setAttribute('data-size', 'm'); if (m.kind !== 'video') tmp.setAttribute('alt', (m.name ?? '').replace(/\.[a-z0-9]+$/i, ''));
        const el = mediaEl(tmp, true);
        if (!el) throw new Error('The server did not return a usable address.');
        insertBlock(el);
        status.textContent = `${file.name} added. Click it to change its size.`;
      } catch (err) { status.textContent = `${file.name}: ${err.message || 'upload failed'}`; }
    }
  };
  if (media && upload) {
    const input = h('input', { type: 'file', accept: 'image/*,video/*', multiple: true, hidden: true });
    input.addEventListener('change', () => { const files = [...input.files]; input.value = ''; addFiles(files); });
    const btn = h('button', { type: 'button', class: 'rte-btn rte-media', title: 'Add a photo or video', 'aria-label': 'Add a photo or video' }, '🖼 Photo / video');
    btn.addEventListener('mousedown', (e) => { e.preventDefault(); remember(); });
    btn.addEventListener('click', () => { remember(); input.click(); });
    bar.append(h('span', 'rte-sep'), btn, input);
    area.addEventListener('click', (e) => { const m = e.target.closest?.('img,video'); pick(m && area.contains(m) ? m : null); });
    area.addEventListener('keyup', remember);
    area.addEventListener('mouseup', remember);
    area.addEventListener('input', () => { if (picked && !area.contains(picked)) pick(null); });
  }
  sync();
  const el = h('div', 'rte', bar, mediaBar, area, media && upload ? status : null);
  return {
    el,
    value: () => {
      if (isBlank(area.innerHTML)) return '';
      const copy = area.cloneNode(true);
      copy.querySelectorAll('.rte-picked').forEach((m) => m.classList.remove('rte-picked'));
      return cleanHtml(copy.innerHTML, { media });
    },
    isEmpty: () => isBlank(area.innerHTML),
    focus: () => area.focus(),
  };
}
