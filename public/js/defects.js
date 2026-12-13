import { S, api, app, activePlanes, cancelAction, confirmDialog, defaultPlaneId, fmtDateTime, form, h, isAdmin, isPhone, modal, planeReg, toast, imageViewer, viewerLinks } from './common.js';
import { richEditor, richView } from './rich.js';

/*
 * Aircraft defects, as a tech log records them. Pilots report what they find and correct their own reports while a
 * defect is open; administrators move it through its status to rectified, record who fixed it and when, and comment.
 * Keep the lists in step with src/routes/defects.ts.
 */
export const CATEGORIES = [
  ['airframe', 'Airframe and structure'], ['doors', 'Doors, windows and seats'], ['controls', 'Flight controls and trim'],
  ['gear', 'Landing gear, brakes and tyres'], ['engine', 'Engine, oil and cooling'], ['propeller', 'Propeller'], ['fuel', 'Fuel system'],
  ['electrical', 'Electrical and lighting'], ['avionics', 'Radios, transponder and navigation'], ['instruments', 'Flight instruments and pitot-static'],
  ['cabin', 'Heating, ventilation and cabin'], ['safety', 'Safety equipment (extinguisher, ELT, first aid)'], ['documents', 'Documents, placards and checklists'], ['other', 'Other'],
];
export const SEVERITIES = [
  ['unserviceable', 'Unserviceable: do not fly'], ['restricted', 'Flyable with restrictions'], ['minor', 'Minor: does not affect airworthiness'],
];
export const PHASES = [
  ['preflight', 'Pre-flight inspection'], ['ground', 'Engine start or taxi'], ['flight', 'In flight'], ['postflight', 'After flight'], ['maintenance', 'During maintenance'], ['other', 'Other'],
];
export const STATUSES = [
  ['reported', 'Reported'], ['acknowledged', 'Acknowledged'], ['awaiting_parts', 'Awaiting parts'], ['scheduled', 'Scheduled for repair'],
  ['deferred', 'Deferred'], ['rectified', 'Rectified'], ['no_fault', 'No fault found'], ['withdrawn', 'Withdrawn'],
];
const CLOSED = new Set(['rectified', 'no_fault', 'withdrawn']);
const label = (list, k) => list.find((x) => x[0] === k)?.[1] ?? k;
const STATUS_CLS = { reported: 'warn', acknowledged: 'credit', awaiting_parts: 'credit', scheduled: 'credit', deferred: 'warn', rectified: 'ok', no_fault: 'ok', withdrawn: 'muted' };
const SEV_CLS = { unserviceable: 'bad', restricted: 'warn', minor: 'muted' };
const SEV_SHORT = { unserviceable: 'Unserviceable', restricted: 'Restricted', minor: 'Minor' };
const SEV_NOTE = { unserviceable: 'Must not fly until it is fixed', restricted: 'Can fly with a limitation', minor: 'Does not affect airworthiness' };
export const statusPill = (s) => h('span', { class: 'pill ' + (STATUS_CLS[s] ?? 'muted') }, label(STATUSES, s));
export const severityPill = (s) => h('span', { class: 'pill ' + (SEV_CLS[s] ?? 'muted'), title: label(SEVERITIES, s) }, SEV_SHORT[s] ?? s);
const dmy = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');
const p2 = (n) => String(n).padStart(2, '0');
const localNow = () => { const d = new Date(); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`; };
const isoLocal = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T${p2(d.getHours())}:${p2(d.getMinutes())}`; };

/** The latest tacho reading logged for an aircraft, in tenths, or null. */
const lastTacho = (planeId) => S.flights.filter((f) => f.planeId === planeId && f.tachoEnd != null).reduce((m, f) => Math.max(m, f.tachoEnd), -1);

let filters = { plane: '', show: 'open' };

/* ---------- photos ---------- */
const TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
const MAX_PHOTOS = 6;
const readDataUrl = (file) => new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = () => reject(new Error('Could not read ' + file.name)); r.readAsDataURL(file); });
/** Phone photos are large: anything over 1600 px or 1.5 MB is scaled down and saved as a JPEG before it is sent. */
async function shrink(file) {
  const url = await readDataUrl(file);
  if (file.type === 'image/gif') return { name: file.name, url };
  const img = await new Promise((resolve, reject) => { const i = new Image(); i.onload = () => resolve(i); i.onerror = () => reject(new Error(`"${file.name}" could not be read as an image.`)); i.src = url; });
  const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
  if (scale === 1 && file.size <= 1.5 * 1024 * 1024) return { name: file.name, url };
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return { name: file.name.replace(/\.\w+$/, '') + '.jpg', url: c.toDataURL('image/jpeg', 0.85) };
}

/** Photos on a defect: the ones it has (removable when allowed) and new ones to add. */
function photoField(existing = []) {
  const keep = existing.map((im) => ({ ...im, removed: false }));
  const added = [];
  const list = h('div', 'fb-thumbs');
  const msg = h('div', { class: 'hint', 'aria-live': 'polite' });
  const input = h('input', { type: 'file', accept: TYPES.join(','), multiple: true, hidden: true });
  const addBtn = h('button', { type: 'button', class: 'btn small', onclick: () => input.click() }, 'Add a photo');
  const count = () => keep.filter((k) => !k.removed).length + added.length;
  // A thumbnail opens the photo full size in the viewer, with the others as previous / next.
  const zoom = (img) => { img.classList.add('zoomable'); img.title = 'Open full size'; img.addEventListener('click', () => {
    const all = [...list.querySelectorAll('img')]; imageViewer(all.map((x) => ({ src: x.src, name: x.alt.replace(/^Preview of /, '') })), all.indexOf(img));
  }); return img; };
  const redraw = (note) => {
    list.replaceChildren(
      ...keep.filter((k) => !k.removed).map((k) => h('figure', 'fb-thumb',
        zoom(h('img', { src: '/api/defects/images/' + k.id, alt: k.name })),
        k.canRemove && h('button', { type: 'button', class: 'fb-x', title: 'Remove this photo', 'aria-label': 'Remove ' + k.name, onclick: () => { k.removed = true; redraw(); } }, '×'),
        h('figcaption', null, k.name))),
      ...added.map((p, i) => h('figure', 'fb-thumb',
        zoom(h('img', { src: p.url, alt: 'Preview of ' + p.name })),
        h('button', { type: 'button', class: 'fb-x', title: 'Remove this photo', 'aria-label': 'Remove ' + p.name, onclick: () => { added.splice(i, 1); redraw(); } }, '×'),
        h('figcaption', null, p.name))));
    addBtn.disabled = count() >= MAX_PHOTOS;
    msg.textContent = note ?? `Optional. Up to ${MAX_PHOTOS} photos; large ones are made smaller before they are sent.`;
  };
  input.addEventListener('change', async () => {
    const files = [...input.files]; input.value = '';
    let note;
    for (const f of files) {
      if (!TYPES.includes(f.type)) { note = `"${f.name}" is not a PNG, JPEG, GIF or WebP image.`; continue; }
      if (count() >= MAX_PHOTOS) { note = `A defect can have up to ${MAX_PHOTOS} photos.`; break; }
      try { added.push(await shrink(f)); } catch (e) { note = e.message; }
    }
    redraw(note);
  });
  redraw();
  return {
    el: h('div', 'field span4', h('label', null, 'Photos'), h('div', 'bar', addBtn, input), list, msg),
    images: () => added.map((p) => ({ name: p.name, data: p.url.split(',')[1] ?? '' })),
    removed: () => keep.filter((k) => k.removed).map((k) => k.id),
  };
}

/* ---------- report and edit ---------- */
/** The status and the details it needs (a date, who rectified it…), shown or hidden to suit the status. Administrators only. */
function statusFields(d) {
  const st = form([
    { key: 'status', label: 'Status', type: 'select', options: STATUSES, value: d?.status ?? 'reported', span: 2 },
    { key: 'scheduledFor', label: 'Scheduled for', type: 'date', value: d?.scheduledFor ?? '', span: 2 },
    { key: 'deferredUntil', label: 'Deferred until', type: 'date', value: d?.deferredUntil ?? '', span: 2, hint: 'When it must be fixed by.' },
    { key: 'rectifiedAt', label: 'When', type: 'datetime', value: d?.rectifiedAt || localNow(), span: 2 },
    { key: 'rectifiedBy', label: 'By whom', value: d?.rectifiedBy || S.me.name, span: 2, placeholder: 'Engineer or maintenance organisation' },
    { key: 'crsRef', label: 'Certificate of release to service (CRS)', value: d?.crsRef ?? '', span: 2, placeholder: 'Reference, if any' },
    { key: 'rectification', label: 'Work done', type: 'textarea', value: d?.rectification ?? '', span: 4, max: 4000 },
  ]);
  st.inputs.rectification.rows = 3;
  const show = () => {
    const s = st.inputs.status.value;
    const done = s === 'rectified' || s === 'no_fault';
    const wrap = (k) => st.inputs[k].closest('.field');
    wrap('scheduledFor').hidden = s !== 'scheduled';
    wrap('deferredUntil').hidden = s !== 'deferred';
    for (const k of ['rectifiedAt', 'rectifiedBy', 'crsRef', 'rectification']) wrap(k).hidden = !done;
    wrap('rectifiedAt').querySelector('label').textContent = s === 'no_fault' ? 'Checked on' : 'Rectified on';
    wrap('rectifiedBy').querySelector('label').textContent = s === 'no_fault' ? 'Checked by' : 'Rectified by';
    wrap('rectification').querySelector('label').textContent = s === 'no_fault' ? 'What was checked' : 'Work done';
  };
  st.inputs.status.addEventListener('change', show);
  show();
  /** Whether anything differs from the defect as it is (only the fields the chosen status uses). */
  st.changed = () => {
    const v = st.values();
    if (v.status !== (d?.status ?? 'reported')) return true;
    const used = v.status === 'scheduled' ? ['scheduledFor'] : v.status === 'deferred' ? ['deferredUntil'] : (v.status === 'rectified' || v.status === 'no_fault') ? ['rectifiedAt', 'rectifiedBy', 'crsRef', 'rectification'] : [];
    return used.some((k) => (v[k] ?? '') !== (d?.[k] ?? ''));
  };
  return st;
}

function defectDialog(d, images = [], onSaved) {
  const admin = isAdmin();
  const planes = admin ? S.planes.filter((p) => p.active) : activePlanes();
  if (d && !planes.some((p) => p.id === d.planeId)) planes.push(S.planes.find((p) => p.id === d.planeId) ?? { id: d.planeId, registration: d.planeReg });
  const planeId = d?.planeId ?? (defaultPlaneId() || planes[0]?.id || '');
  if (!planes.length) { toast('There is no aircraft to report a defect on.', true); return; }
  const t = lastTacho(planeId);
  const f = form([
    { key: 'planeId', label: 'Aircraft', type: 'select', options: planes.map((p) => [p.id, p.registration + (p.description ? ' – ' + p.description : '')]), value: planeId, span: 2 },
    { key: 'reportedAt', label: 'When it was found', type: 'datetime', value: d?.reportedAt ?? localNow(), span: 2 },
    { key: 'title', label: 'Title', value: d?.title ?? '', span: 4, placeholder: 'e.g. Left landing light inoperative' },
    { key: 'severity', label: 'How serious is it?', type: 'select', options: [['', 'Choose…'], ...SEVERITIES], value: d?.severity ?? '', span: 4,
      hint: 'Unserviceable: the aircraft must not fly until it is fixed. Restricted: it can fly with a limitation (for example no night flying). Minor: cosmetic or comfort only.' },
    { key: 'category', label: 'Part of the aircraft', type: 'select', options: CATEGORIES, value: d?.category ?? 'other', span: 2 },
    { key: 'phase', label: 'Found during', type: 'select', options: [['', 'Not recorded'], ...PHASES], value: d?.phase ?? '', span: 2 },
    { key: 'tacho', label: 'Tacho reading', type: 'number', step: '0.1', min: '0', value: d ? (d.tachoT10 != null ? (d.tachoT10 / 10).toFixed(1) : '') : (t >= 0 ? (t / 10).toFixed(1) : ''), span: 2, hint: d ? '' : 'The last one logged; correct it if needed.' },
    { key: 'location', label: 'Where the aircraft is', value: d?.location ?? '', span: 2, placeholder: 'ICAO code, e.g. EGLK', hint: d ? '' : 'Blank: its home airfield.' },
    { key: 'techlogRef', label: 'Tech log entry (if any)', value: d?.techlogRef ?? '', span: 4, placeholder: 'e.g. page 42, entry 3' },
  ]);
  f.inputs.title.maxLength = 150;
  f.inputs.location.maxLength = 8;
  f.inputs.techlogRef.maxLength = 40;
  f.inputs.planeId.addEventListener('change', () => { if (!d) { const x = lastTacho(f.inputs.planeId.value); f.inputs.tacho.value = x >= 0 ? (x / 10).toFixed(1) : ''; } });
  const ed = richEditor(d?.description ?? '', { label: 'Description', placeholder: 'What you found, when it happens, what you checked, any warning lights or readings…', rows: 7 });
  const photos = photoField(images);
  const parts = [f.el, h('div', 'field', h('label', null, 'Description'), ed.el), photos.el];

  let st = null;
  if (admin) {
    st = statusFields(d);
    parts.push(h('h3', { class: 'sub' }, 'Status (administrators)'), st.el);
  }

  modal({
    title: d ? 'Edit defect' : 'Report a defect', wide: true,
    body: h('div', 'stack', ...parts),
    actions: [cancelAction, {
      label: d ? 'Save' : 'Report defect', kind: 'primary',
      onClick: async () => {
        const v = f.values();
        if (!v.severity) throw new Error('Choose how serious it is.');
        const body = { ...v, description: ed.value(), images: photos.images(), removeImages: photos.removed(), ...(st ? st.values() : {}) };
        const res = d ? await api('/api/defects/' + d.id, 'PUT', body) : await api('/api/defects', 'POST', body);
        toast(d ? 'Defect saved.' : 'Defect reported. Thank you.');
        await onSaved?.(res);
      },
    }],
  });
  if (!isPhone()) setTimeout(() => (d ? ed.focus() : f.inputs.title.focus()), 0); // on a phone, no keyboard until a field is tapped
}

/* ---------- one defect ---------- */
export async function openDefect(id) {
  let data;
  try { data = await api('/api/defects/' + id); } catch (e) { toast(e.message, true); return; }
  const show = (x) => {
    const { defect: d, comments, images } = x;
    const facts = [
      ['Aircraft', planeReg(d.planeId) !== '–' ? planeReg(d.planeId) : d.planeReg],
      ['Status', statusPill(d.status)],
      ['Severity', h('span', null, severityPill(d.severity), ' ', SEV_NOTE[d.severity] ?? '')],
      ['Part of the aircraft', label(CATEGORIES, d.category)],
      ['Found', fmtDateTime(d.reportedAt) + (d.phase ? ', ' + label(PHASES, d.phase).toLowerCase() : '')],
      ['Reported by', d.reporterName || '–'],
      d.tachoT10 != null && ['Tacho', (d.tachoT10 / 10).toFixed(1)],
      d.location && ['Where the aircraft is', d.location],
      d.techlogRef && ['Tech log entry', d.techlogRef],
      d.status === 'scheduled' && d.scheduledFor && ['Scheduled for', dmy(d.scheduledFor)],
      d.status === 'deferred' && d.deferredUntil && ['Deferred until', dmy(d.deferredUntil)],
    ].filter(Boolean);
    const done = d.status === 'rectified' || d.status === 'no_fault';
    // Administrators update the status and comment right here, under the history: no need to open Edit.
    const addBox = isAdmin() ? h('textarea', { rows: 2, maxlength: 4000, placeholder: 'Add a comment (everyone can read it)…', 'aria-label': 'New comment' }) : null;
    const stf = isAdmin() ? statusFields(d) : null;
    const saveBtn = isAdmin() ? h('button', { class: 'btn small primary', type: 'button' }, 'Add comment') : null;
    const relabel = () => { const c = stf.changed(), t = addBox.value.trim(); saveBtn.textContent = c && t ? 'Update status and comment' : c ? 'Update status' : 'Add comment'; };
    if (isAdmin()) {
      stf.el.addEventListener('input', relabel); stf.el.addEventListener('change', relabel); addBox.addEventListener('input', relabel);
      saveBtn.addEventListener('click', async () => {
        const c = stf.changed(), t = addBox.value.trim();
        if (!c && !t) { toast('Choose a new status or write a comment.', true); return; }
        saveBtn.disabled = true;
        try {
          show(c ? await api(`/api/defects/${d.id}/status`, 'POST', { ...stf.values(), comment: t }) : await api(`/api/defects/${d.id}/comments`, 'POST', { body: t }));
          dirty = true; toast(c ? 'Status updated.' : 'Comment added.');
        } catch (x2) { toast(x2.message, true); saveBtn.disabled = false; }
      });
    }
    const body = h('div', 'stack defect-detail',
      h('dl', 'facts', facts.flatMap(([k, v]) => [h('dt', null, k), h('dd', null, v)])),
      d.description ? richView(d.description, 'defect-desc') : h('p', { class: 'note' }, 'No description.'),
      images.length > 0 && h('div', 'fb-shots thumbs', viewerLinks(images.map((im) => h('a', { href: '/api/defects/images/' + im.id, target: '_blank', rel: 'noopener', title: im.name + ' (open full size)' },
        h('img', { src: '/api/defects/images/' + im.id, alt: 'Photo: ' + im.name, loading: 'lazy' }))))),
      done && h('section', 'defect-done',
        h('h3', { class: 'sub first' }, d.status === 'rectified' ? 'Rectified' : 'No fault found'),
        h('p', null, `${fmtDateTime(d.rectifiedAt)} by ${d.rectifiedBy}`),
        d.crsRef && h('p', null, 'Certificate of release to service: ' + d.crsRef),
        d.rectification && h('p', 'fb-message', d.rectification)),
      // Administrators: the update form comes first, then the history it adds to.
      isAdmin() && h('section', 'defect-update', h('h3', { class: 'sub' }, 'Update status or add a comment'), stf.el, h('div', 'field', h('label', null, 'Comment'), addBox), h('div', 'bar', saveBtn)),
      h('h3', { class: 'sub' }, 'History and comments'),
      h('ol', 'defect-log',
        h('li', 'defect-log-item status', h('span', 'note', fmtDateTime(isoLocal(d.createdAt))), ` Reported by ${d.reporterName || 'someone'}.`),
        comments.map((c) => h('li', 'defect-log-item ' + c.kind,
          h('span', 'note', `${fmtDateTime(isoLocal(c.createdAt))} · ${c.userName}`),
          h('div', c.kind === 'comment' ? 'fb-message' : null, c.body),
          isAdmin() && c.kind === 'comment' && h('button', { class: 'btn small danger', type: 'button', onclick: () => confirmDialog('Delete this comment?', c.body.slice(0, 200), 'Delete', async () => { show(await api('/api/defects/comments/' + c.id, 'DELETE')); dirty = true; }) }, 'Delete')))),
      !d.canEdit && d.mine && d.closed && h('p', { class: 'note' }, 'This defect is closed. If the problem comes back, report it again.'),
      h('p', { class: 'note' }, `Last changed ${fmtDateTime(isoLocal(d.updatedAt))}${d.updatedByName ? ' by ' + d.updatedByName : ''}.`));
    dlg.dlg.querySelector('.dlg-body').replaceChildren(body, dlg.dlg.querySelector('.err'));
    dlg.dlg.querySelector('.dlg-head h2').textContent = d.title;
    const [del, edit] = dlg.buttons;
    del.hidden = !isAdmin();
    edit.hidden = !d.canEdit;
    current = x;
  };
  let current = data, dirty = false;
  const dlg = modal({
    title: data.defect.title, wide: true, body: h('div'),
    onClose: () => { if (location.hash.startsWith('#/defects/')) history.replaceState(null, '', '#/defects'); if (dirty) app.rerender(); },
    actions: [
      { label: 'Delete', kind: 'danger spacer', onClick: () => { confirmDialog('Delete this defect?', `"${current.defect.title}" on ${current.defect.planeReg}, with its photos and comments. Defects are the aircraft's history: usually set the status to Rectified or Withdrawn instead. This cannot be undone.`, 'Delete', async () => { await api('/api/defects/' + current.defect.id, 'DELETE'); dlg.close(); toast('Defect deleted.'); dirty = true; }); return false; } },
      { label: 'Edit', kind: '', onClick: () => { defectDialog(current.defect, current.images, async (res) => { dirty = true; show(res); }); return false; } },
      { label: 'Close', kind: 'primary' },
    ],
  });
  show(data);
}

/* ---------- the list ---------- */
/** Table rows for a list of defects; a row opens the defect. */
export function defectRows(list) {
  return list.map((d) => h('tr', { class: 'clickable' + (d.closed ? ' closed' : ''), tabindex: '0', onclick: () => openDefect(d.id), onkeydown: (e) => { if (e.key === 'Enter') openDefect(d.id); } },
    h('td', 'nowrap', fmtDateTime(d.reportedAt)),
    h('td', null, d.planeReg),
    h('td', 'defect-title-cell', h('b', null, d.title), ' ', d.images > 0 && h('span', { class: 'note', title: d.images + ' photo(s)' }, '📷' + d.images), ' ', d.comments > 0 && h('span', { class: 'note', title: d.comments + ' comment(s)' }, '💬' + d.comments)),
    h('td', null, severityPill(d.severity)),
    h('td', null, statusPill(d.status), d.status === 'scheduled' && d.scheduledFor ? h('div', 'note', dmy(d.scheduledFor)) : null, (d.status === 'rectified' || d.status === 'no_fault') && d.rectifiedAt ? h('div', 'note', dmy(d.rectifiedAt)) : null),
    h('td', null, d.reporterName + (d.mine ? ' (you)' : ''))));
}
export const defectTable = (rows) => h('div', 'scroll', h('table', 'defectTable', h('thead', null, h('tr', null, ['Found', 'Aircraft', 'Defect', 'Severity', 'Status', 'Reported by'].map((t) => h('th', null, t)))), h('tbody', null, rows)));
/** "Report a defect": opens the form, then the new defect. */
export const reportButton = (cls = 'btn primary') => h('button', { class: cls, type: 'button', onclick: () => defectDialog(null, [], async (res) => { await app.rerender(); openDefect(res.defect.id); }) }, 'Report a defect');

export async function render(view, parts = []) {
  const { defects } = await api('/api/defects');
  if (isAdmin()) {
    // Keep the menu badge in step with the list (it is otherwise refreshed with the rest of the app's data).
    S.newDefects = defects.filter((d) => d.status === 'reported').length;
    const nav = document.querySelector('#nav a[href="#/defects"]');
    nav?.querySelector('.badge')?.remove();
    if (nav && S.newDefects) nav.append(h('span', { class: 'badge', title: 'Defects reported and not yet acknowledged' }, S.newDefects));
  }
  const planes = [...new Map(defects.map((d) => [d.planeId, d.planeReg])).entries()];
  if (filters.plane && !planes.some(([id]) => id === filters.plane)) filters.plane = '';
  const shown = defects.filter((d) => (!filters.plane || d.planeId === filters.plane)
    && (filters.show === 'all' || (filters.show === 'open' ? !d.closed : filters.show === 'mine' ? d.mine : d.closed)));
  const redraw = () => { view.replaceChildren(); render(view); };
  const open = defects.filter((d) => !d.closed).length;
  const rows = defectRows(shown);
  const sel = (key, options) => h('select', { class: 'compact', 'aria-label': key, onchange: (e) => { filters[key] = e.target.value; redraw(); } }, options.map(([v, l]) => h('option', { value: v, selected: filters[key] === v }, l)));
  view.append(h('div', 'wrap',
    h('header', 'page-head', h('h1', null, 'Defects'),
      reportButton()),
    h('section', 'panel',
      h('div', 'bar defect-filters',
        planes.length > 1 && sel('plane', [['', 'All aircraft'], ...planes]),
        sel('show', [['open', `Open (${open})`], ['closed', 'Closed'], ['mine', 'Reported by me'], ['all', 'All']])),
      rows.length
        ? defectTable(rows)
        : h('p', { class: 'note' }, filters.show === 'open' ? 'No open defects.' : 'Nothing to show.'),
      h('p', { class: 'note' }, isAdmin()
        ? 'Open a defect to edit it, change its status, comment, or record its rectification. Pilots can report defects and correct their own while they are open.'
        : 'Found something wrong with an aircraft? Report it here, before the next flight if you can. You can correct your own reports while they are open; an administrator updates the status. If it makes the aircraft unsafe, also tell the club straight away.'))));
  if (parts[0]) openDefect(parts[0]);
}
