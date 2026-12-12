import { S, api, app, cancelAction, confirmDialog, form, h, isAdmin, modal, planeReg, toast, todayISO } from './common.js';
import { richEditor, richText, richView } from './rich.js';

/*
 * The notice board: the first page after signing in. Everyone reads the notices showing today, pinned ones first.
 * Administrators manage every notice (past, current and scheduled) on "Manage notices".
 */
const PER_PAGE = [5, 10, 20, 50];
const pageState = { board: { page: 1, per: 10 }, admin: { page: 1, per: 20 } };
for (const [k, st] of Object.entries(pageState)) { try { const v = Number(localStorage.getItem('fl.noticesPer.' + k)); if (PER_PAGE.includes(v)) st.per = v; } catch { /* private mode */ } }

/** "Newer / 1 2 3 / Older" and a per-page choice, under a paged list. Hidden when everything fits on one page. */
function pager(which, res) {
  const st = pageState[which];
  const go = (p) => { st.page = p; app.rerender(); window.scrollTo({ top: 0 }); };
  const nums = [];
  for (let p = 1; p <= res.pages; p++) {
    if (p === 1 || p === res.pages || Math.abs(p - res.page) <= 1) nums.push(p);
    else if (nums[nums.length - 1] !== '…') nums.push('…');
  }
  const per = h('select', { 'aria-label': 'Notices per page' }, PER_PAGE.map((n) => h('option', { value: String(n), selected: n === res.per }, `${n} per page`)));
  per.addEventListener('change', () => { st.per = Number(per.value); try { localStorage.setItem('fl.noticesPer.' + which, per.value); } catch { /* private mode */ } go(1); });
  const first = (res.page - 1) * res.per + 1;
  return h('nav', { class: 'pager', 'aria-label': 'Pages' },
    h('span', 'note', res.total ? `${first}–${Math.min(res.total, first + res.notices.length - 1)} of ${res.total}` : ''),
    res.pages > 1 && h('div', 'pager-pages',
      h('button', { type: 'button', class: 'btn small', disabled: res.page <= 1, onclick: () => go(res.page - 1) }, '‹ Newer'),
      nums.map((p) => (p === '…' ? h('span', 'pager-gap', '…') : h('button', { type: 'button', class: 'btn small' + (p === res.page ? ' primary' : ''), 'aria-current': p === res.page ? 'page' : null, onclick: () => go(p) }, String(p)))),
      h('button', { type: 'button', class: 'btn small', disabled: res.page >= res.pages, onclick: () => go(res.page + 1) }, 'Older ›')),
    res.total > PER_PAGE[0] && per);
}
async function loadPage(which, url) {
  const st = pageState[which];
  const res = await api(`${url}?page=${st.page}&per=${st.per}`);
  st.page = res.page; // the server clamps a page past the end
  return res;
}

/** Sends a photo or video to the server. Photos are scaled to 2000 px first; videos go as they are (100 MB at most). */
const MAX_VIDEO = 100 * 1024 * 1024;
async function shrinkPhoto(file) {
  if (file.type === 'image/gif' || file.type === 'image/svg+xml') return file;
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { return file; } // the server checks it and says why if it cannot be used
  const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  if (scale === 1 && file.size <= 2 * 1024 * 1024) return file;
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise((resolve) => c.toBlob(resolve, 'image/jpeg', 0.85));
  return blob ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
}
export async function uploadMedia(file, onProgress) {
  const video = file.type.startsWith('video/');
  if (video && file.size > MAX_VIDEO) throw new Error(`the video is ${(file.size / 1048576).toFixed(0)} MB; the limit is 100 MB. Trim it or export it at a lower resolution.`);
  const body = video ? file : await shrinkPhoto(file);
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', '/api/admin/notices/media');
    x.setRequestHeader('Content-Type', body.type || 'application/octet-stream');
    x.setRequestHeader('X-File-Name', encodeURIComponent(body.name || file.name));
    x.upload.onprogress = (e) => onProgress?.(e.loaded, e.total);
    x.onload = () => {
      let data = {};
      try { data = JSON.parse(x.responseText); } catch { /* not JSON */ }
      if (x.status === 401) { location.href = '/login'; return reject(new Error('not signed in')); }
      if (x.status >= 200 && x.status < 300 && data.media) resolve(data.media);
      else reject(new Error(data.error || `upload failed (HTTP ${x.status}). A reverse proxy may limit the upload size.`));
    };
    x.onerror = () => reject(new Error('cannot reach the server'));
    x.send(body);
  });
}

const dmy = (d) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '');
const SEEN_KEY = 'fl.noticesSeen';

/** How many notices showing today changed since this browser last opened the board (for the menu badge). */
export function unseenCount() {
  let seen = '';
  try { seen = localStorage.getItem(SEEN_KEY) ?? ''; } catch { /* private mode */ }
  return (S.activeNotices ?? []).filter((n) => n.updatedAt > seen).length;
}
function markSeen(notices) {
  const latest = notices.reduce((m, n) => (n.updatedAt > m ? n.updatedAt : m), '');
  try { if (latest && latest > (localStorage.getItem(SEEN_KEY) ?? '')) localStorage.setItem(SEEN_KEY, latest); } catch { /* private mode */ }
}

const SEVERITY = { unserviceable: ['bad', 'Unserviceable'], restricted: ['warn', 'Restricted'] };

/** Open defects that ground or restrict an aircraft, as banners. Also used on the calendar. */
export function defectBanners(planeId) {
  return (S.defectWarnings ?? []).filter((w) => !planeId || w.planeId === planeId).map((w) => h('a', { class: 'banner defect-banner' + (w.severity === 'unserviceable' ? ' bad' : ''), href: '#/defects/' + w.id },
    h('b', null, planeReg(w.planeId)),
    `${w.severity === 'unserviceable' ? 'Unserviceable: do not fly' : 'Flyable with restrictions'}. ${w.title}`));
}

function noticeCard(n) {
  return h('article', { class: 'panel notice' + (n.pinned ? ' pinned' : '') },
    h('header', 'notice-head',
      h('h2', null, n.title),
      n.pinned && h('span', { class: 'pill credit', title: 'Pinned to the top' }, '📌 Pinned')),
    h('p', 'note notice-meta', [n.author && `${n.author} · `, `from ${dmy(n.activeFrom)}`, n.activeTo && ` until ${dmy(n.activeTo)}`].filter(Boolean).join('')),
    n.body ? richView(n.body, 'notice-body', { media: true }) : null);
}

export async function render(view) {
  const res = await loadPage('board', '/api/notices');
  const { notices } = res;
  markSeen([...notices, ...(S.activeNotices ?? [])]);
  document.querySelector('#nav a[href="#/notices"] .badge')?.remove();
  const warn = defectBanners();
  view.append(h('div', 'wrap',
    h('header', 'page-head', h('h1', null, 'Notice board'),
      isAdmin() && h('a', { class: 'btn', href: '#/noticeadmin' }, 'Manage notices')),
    warn.length ? h('div', 'notice-warnings', warn) : null,
    notices.length ? [h('div', 'notice-list', notices.map(noticeCard)), pager('board', res)]
      : h('section', 'panel', h('p', { class: 'note' }, 'No notices at the moment.'),
        h('div', 'bar', h('a', { class: 'btn', href: '#/calendar' }, 'Book the aircraft'), h('a', { class: 'btn', href: '#/log' }, 'Flight log'), h('a', { class: 'btn', href: '#/defects' }, 'Defects')))));
}

/* ---------- administrators: manage notices ---------- */
const STATE = { active: ['ok', 'Showing'], scheduled: ['credit', 'Scheduled'], expired: ['muted', 'Ended'] };

function noticeDialog(n) {
  const f = form([
    { key: 'title', label: 'Title', value: n?.title ?? '', span: 4, placeholder: 'e.g. Runway 07/25 closed for resurfacing' },
    { key: 'activeFrom', label: 'Active from', type: 'date', value: n?.activeFrom ?? todayISO(), span: 2 },
    { key: 'activeTo', label: 'Active to', type: 'date', value: n?.activeTo ?? '', span: 2, hint: 'Leave blank to keep it up until you remove it.' },
    { key: 'pinned', label: 'Pin to the top of the notice board', type: 'checkbox', value: n?.pinned ?? false, span: 4 },
  ]);
  f.inputs.title.maxLength = 150;
  const ed = richEditor(n?.body ?? '', { label: 'Notice', placeholder: 'Write the notice…', rows: 10, media: true, upload: uploadMedia });
  const actions = [cancelAction, {
    label: 'Save', kind: 'primary',
    onClick: async () => {
      const v = f.values();
      const body = { title: v.title, activeFrom: v.activeFrom, activeTo: v.activeTo, pinned: v.pinned, body: ed.value() };
      if (n) await api('/api/admin/notices/' + n.id, 'PUT', body); else await api('/api/admin/notices', 'POST', body);
      toast('Notice saved.');
      await app.rerender();
    },
  }];
  if (n) actions.unshift({ label: 'Delete', kind: 'danger spacer', onClick: () => { confirmDialog('Delete this notice?', `"${n.title}" will be removed from the notice board. This cannot be undone.`, 'Delete', async () => { await api('/api/admin/notices/' + n.id, 'DELETE'); toast('Notice deleted.'); await app.rerender(); }); } });
  modal({ title: n ? 'Edit notice' : 'Add a notice', wide: true, body: h('div', 'stack', f.el, h('div', 'field', h('label', null, 'Notice'), ed.el)), actions });
  setTimeout(() => (n ? ed.focus() : f.inputs.title.focus()), 0);
}

export async function renderAdmin(view) {
  const res = await loadPage('admin', '/api/admin/notices');
  const { notices } = res;
  const rows = notices.map((n) => {
    const [cls, text] = STATE[n.state] ?? ['muted', n.state];
    return h('tr', { class: 'clickable', tabindex: '0', onclick: () => noticeDialog(n), onkeydown: (e) => { if (e.key === 'Enter') noticeDialog(n); } },
      h('td', 'notice-title-cell', n.pinned && h('span', { title: 'Pinned', 'aria-label': 'Pinned' }, '📌 '), h('b', null, n.title), h('div', 'note', richText(n.body).slice(0, 120) || (/<(img|video)/i.test(n.body) ? 'Photo or video' : ''))),
      h('td', null, h('span', { class: 'pill ' + cls }, text)),
      h('td', null, dmy(n.activeFrom)),
      h('td', null, n.activeTo ? dmy(n.activeTo) : 'No end'),
      h('td', 'note', `${n.updatedByName || n.createdByName}, ${dmy(n.updatedAt.slice(0, 10))}`),
      h('td', null, h('button', { class: 'btn small', type: 'button', onclick: (e) => { e.stopPropagation(); noticeDialog(n); } }, 'Edit')));
  });
  view.append(h('div', 'wrap',
    h('header', 'page-head', h('h1', null, 'Manage notices'),
      h('div', 'bar', h('a', { class: 'btn', href: '#/notices' }, 'View the board'), h('button', { class: 'btn primary', type: 'button', onclick: () => noticeDialog(null) }, 'Add a notice'))),
    h('section', 'panel',
      h('p', { class: 'note' }, 'Everyone sees the notices that are showing today, pinned ones first, on the notice board, the first page after signing in. A notice shows from its "active from" date to its "active to" date (no end when blank). Add photos and videos with the Photo / video button; click one to choose its size.'),
      rows.length
        ? h('div', 'scroll', h('table', 'noticeTable', h('thead', null, h('tr', null, ['Notice', 'Status', 'Active from', 'Active to', 'Last changed', ''].map((t) => h('th', null, t)))), h('tbody', null, rows)), pager('admin', res))
        : h('p', { class: 'note' }, 'No notices yet. Add one for news, airfield changes, NOTAMs or club events.'))));
}
