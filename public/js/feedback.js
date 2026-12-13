import { S, api, app, cancelAction, confirmDialog, fmtDateTime, form, h, modal, toast, viewerLinks } from './common.js';

/** Keep the keys in step with FEEDBACK_CATEGORIES in src/validate.ts. */
export const CATEGORIES = [
  ['bug', 'Something is not working'],
  ['idea', 'An idea for a new feature'],
  ['easier', 'Something could be easier'],
  ['confusing', 'Something is confusing'],
  ['praise', 'Something I like'],
  ['other', 'Other'],
];
const label = (key) => CATEGORIES.find((c) => c[0] === key)?.[1] ?? key;
const MAX_IMAGES = 3;
const MAX_BYTES = 4 * 1024 * 1024;
const TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

const readDataUrl = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result));
  r.onerror = () => reject(new Error('Could not read ' + file.name));
  r.readAsDataURL(file);
});
const kb = (n) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');

/** A "Screenshots" field: choose files or paste an image, see a small thumbnail of each, and remove one added by mistake. */
function screenshotField(dlgBody) {
  const picked = []; // { name, size, url } where url is a data: URL, which the page's security policy allows
  const list = h('div', 'fb-thumbs');
  const msg = h('div', { class: 'hint', 'aria-live': 'polite' });
  const input = h('input', { type: 'file', accept: TYPES.join(','), multiple: true, hidden: true });
  const addBtn = h('button', { type: 'button', class: 'btn small', onclick: () => input.click() }, 'Add a screenshot');
  const redraw = (note) => {
    list.replaceChildren(...picked.map((p, i) => h('figure', 'fb-thumb',
      h('img', { src: p.url, alt: 'Preview of ' + p.name }),
      h('button', { type: 'button', class: 'fb-x', title: 'Remove this screenshot', 'aria-label': 'Remove ' + p.name, onclick: () => { picked.splice(i, 1); redraw(); } }, '×'),
      h('figcaption', null, p.name, h('span', null, kb(p.size))))));
    addBtn.disabled = picked.length >= MAX_IMAGES;
    msg.textContent = note ?? (picked.length ? `${picked.length} of ${MAX_IMAGES} attached. Use × to remove one.` : `Optional. Up to ${MAX_IMAGES} images, 4 MB each. You can also paste a screenshot into this window.`);
  };
  const add = async (files) => {
    let note;
    for (const f of files) {
      if (!TYPES.includes(f.type)) { note = `"${f.name}" is not a PNG, JPEG, GIF or WebP image.`; continue; }
      if (f.size > MAX_BYTES) { note = `"${f.name}" is larger than 4 MB.`; continue; }
      if (picked.length >= MAX_IMAGES) { note = `You can attach up to ${MAX_IMAGES} screenshots.`; break; }
      picked.push({ name: f.name || 'screenshot.png', size: f.size, url: await readDataUrl(f) });
    }
    redraw(note);
  };
  input.addEventListener('change', async () => { const chosen = [...input.files]; input.value = ''; await add(chosen); });
  dlgBody.addEventListener('paste', (e) => { const pics = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/')); if (pics.length) { e.preventDefault(); add(pics); } });
  redraw();
  const el = h('div', 'field span4', h('label', null, 'Screenshots'), h('div', 'bar', addBtn, input), list, msg);
  return { el, files: async () => picked.map((p) => ({ name: p.name, data: p.url.split(',')[1] ?? '' })) };
}

/** The feedback form. The name and the time are filled in for you; the server records them itself. */
export function openFeedback(onSent) {
  const now = new Date(), p = (n) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}T${p(now.getHours())}:${p(now.getMinutes())}`;
  const f = form([
    { key: 'name', label: 'Name', value: S.me.name, span: 2, disabled: true },
    { key: 'when', label: 'Date and time', value: fmtDateTime(stamp), span: 2, disabled: true },
    { key: 'category', label: 'About', type: 'select', options: CATEGORIES, value: 'idea', span: 4 },
    { key: 'message', label: 'Your feedback', type: 'textarea', value: '', span: 4 },
  ]);
  f.inputs.message.rows = 6;
  f.inputs.message.maxLength = 2000;
  f.inputs.message.placeholder = 'Tell us what happened, or what would help.';
  const shots = screenshotField(f.el);
  f.el.append(shots.el);
  modal({
    title: 'Give feedback', body: f.el,
    actions: [cancelAction, {
      label: 'Send feedback', kind: 'primary',
      onClick: async () => {
        const v = f.values();
        await api('/api/feedback', 'POST', { category: v.category, message: v.message, images: await shots.files() });
        toast('Thank you, your feedback has been sent.');
        await onSent?.();
      },
    }],
  });
  setTimeout(() => f.inputs.message.focus(), 0);
}

function editDialog(x) {
  const f = form([
    { key: 'category', label: 'About', type: 'select', options: CATEGORIES, value: x.category, span: 4 },
    { key: 'message', label: 'Feedback', type: 'textarea', value: x.message, span: 4 },
  ]);
  f.inputs.message.rows = 6;
  f.inputs.message.maxLength = 2000;
  modal({
    title: 'Edit feedback', body: f.el,
    actions: [cancelAction, {
      label: 'Save', kind: 'primary',
      onClick: async () => { const v = f.values(); await api('/api/admin/feedback/' + x.id, 'PUT', { category: v.category, message: v.message }); toast('Saved.'); await app.rerender(); },
    }],
  });
}

let openId = ''; // the row that was open, so an action does not collapse it

/* Admin: everything people have sent, one line each. Opening a row closes the one that was open. */
export async function render(view) {
  const { feedback } = await api('/api/admin/feedback');
  const open = feedback.filter((x) => !x.acknowledgedAt).length;
  const rows = feedback.map((x) => {
    const acked = !!x.acknowledgedAt;
    const meta = [
      acked ? `Acknowledged by ${x.acknowledgedBy} on ${fmtDateTime(x.acknowledgedAt)}.` : null,
      x.editedAt ? `Edited ${fmtDateTime(x.editedAt)}.` : null,
    ].filter(Boolean).join(' ');
    const row = h('details', { class: 'rn-day fb-row', open: x.id === openId },
      h('summary', null,
        h('span', 'rn-date fb-when', fmtDateTime(x.createdAt)),
        h('span', 'fb-who', x.userName),
        h('span', 'pill muted', label(x.category)),
        h('span', { class: 'pill ' + (acked ? 'ok' : 'warn') }, acked ? 'Acknowledged' : 'New'),
        x.images.length > 0 && h('span', { class: 'fb-clip', title: x.images.length + ' screenshot(s)' }, '📎 ' + x.images.length),
        h('span', 'fb-preview', x.message.replace(/\s+/g, ' '))),
      h('div', 'rn-body',
        h('p', 'fb-message', x.message),
        x.images.length > 0 && h('div', 'fb-shots', viewerLinks(x.images.map((im) => h('a', { href: '/api/admin/feedback/images/' + im.id, target: '_blank', rel: 'noopener', title: im.name + ' (open full size)' },
          h('img', { src: '/api/admin/feedback/images/' + im.id, alt: 'Screenshot: ' + im.name, loading: 'lazy' }))))),
        meta && h('p', { class: 'note' }, meta),
        h('div', 'row-actions',
          h('button', { class: 'btn small ' + (acked ? '' : 'primary'), type: 'button', onclick: async () => { await api(`/api/admin/feedback/${x.id}/acknowledge`, 'POST', { acknowledged: !acked }); toast(acked ? 'Marked as new.' : 'Acknowledged.'); await app.rerender(); } }, acked ? 'Mark as new' : 'Acknowledge'),
          h('button', { class: 'btn small', type: 'button', onclick: () => editDialog(x) }, 'Edit'),
          h('button', { class: 'btn small danger', type: 'button', onclick: () => confirmDialog('Delete this feedback?', `From ${x.userName}, ${fmtDateTime(x.createdAt)}.` + (x.images.length ? ` Its ${x.images.length} screenshot(s) will be deleted too.` : '') + ' This cannot be undone.', 'Delete', async () => { await api('/api/admin/feedback/' + x.id, 'DELETE'); toast('Deleted.'); await app.rerender(); }) }, 'Delete'))));
    row.addEventListener('toggle', () => { if (row.open) { openId = x.id; for (const o of rows) if (o !== row) o.open = false; } else if (openId === x.id) openId = ''; });
    return row;
  });
  view.append(h('div', 'wrap',
    h('header', 'page-head', h('h1', null, 'Feedback'),
      h('button', { class: 'btn primary', type: 'button', onclick: () => openFeedback(() => app.rerender()) }, 'Give feedback')),
    h('section', 'panel',
      h('p', { class: 'note' }, `${feedback.length} ${feedback.length === 1 ? 'entry' : 'entries'}, ${open} not yet acknowledged. Newest first.`),
      rows.length ? h('div', 'rn-list', rows) : h('p', { class: 'note' }, 'No feedback yet.'))));
}
