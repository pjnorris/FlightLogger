import { api, app, dateTimeBox, h, S } from './common.js';

const PAGE = 100;
const f = { category: '', user: '', q: '', from: '', to: '', offset: 0 };

const LABELS = {
  'auth.login': 'Signed in', 'auth.logout': 'Signed out', 'auth.login-failed': 'Failed sign in', 'auth.locked-out': 'Locked out',
  'auth.register': 'Registered', 'auth.forgot-password': 'Asked for password reset', 'auth.reset-password': 'Reset password',
  'flight.create': 'Flight added', 'flight.update': 'Flight changed', 'flight.delete': 'Flight deleted',
  'calendar.booking-create': 'Booking made', 'calendar.booking-update': 'Booking changed', 'calendar.booking-delete': 'Booking cancelled',
  'calendar.block-create': 'Unavailable period added', 'calendar.block-update': 'Unavailable period changed', 'calendar.block-delete': 'Unavailable period removed',
  'user.create': 'Person added', 'user.invite': 'Invitation sent', 'user.update': 'Person changed', 'user.delete': 'Person deleted',
  'account.profile': 'Own details changed', 'account.password': 'Own password changed', 'account.reset-request': 'Reset link requested',
  'logten.prepare': 'Flights prepared for LogTen', 'logten.sent': 'Flights sent to LogTen',
  'feedback.create': 'Feedback sent', 'feedback.update': 'Feedback edited', 'feedback.acknowledge': 'Feedback acknowledged', 'feedback.delete': 'Feedback deleted',
  'aircraft.create': 'Aircraft added', 'aircraft.update': 'Aircraft changed', 'aircraft.delete': 'Aircraft deleted',
  'aircraft.service-create': 'Service recorded', 'aircraft.service-update': 'Service changed', 'aircraft.service-delete': 'Service deleted',
  'aircraft.maintenance-create': 'Maintenance item added', 'aircraft.maintenance-update': 'Maintenance item changed', 'aircraft.maintenance-delete': 'Maintenance item deleted',
  'settings.general': 'General settings changed', 'settings.smtp': 'Email settings changed', 'settings.smtp-test': 'Test email sent', 'settings.opensky': 'OpenSky settings changed', 'settings.fr24': 'Flightradar24 settings changed', 'settings.flight-source': 'Flight data source changed', 'settings.opensky-sync': 'Flight data sync started', 'settings.opensky-cancel': 'Flight data sync cancelled', 'notice.create': 'Notice added', 'notice.update': 'Notice changed', 'notice.delete': 'Notice deleted', 'notice.media': 'Notice photo or video uploaded', 'defect.create': 'Defect reported', 'defect.update': 'Defect changed', 'defect.delete': 'Defect deleted', 'defect.comment': 'Defect comment added', 'defect.status': 'Defect status changed', 'defect.comment-delete': 'Defect comment deleted', 'settings.opensky-nightly': 'Nightly OpenSky sync changed', 'flight.missing-dismiss': 'Missing flight dismissed', 'flight.missing-restore': 'Missing flight restored', 'settings.logten-mapping': 'LogTen field mappings changed',
  'data.import': 'Flights imported', 'data.backup': 'Backup made', 'data.backup-upload': 'Backup uploaded', 'data.restore': 'Backup restored',
  'data.backup-download': 'Backup downloaded', 'data.export': 'Data exported', 'data.logbook': 'Logbook CSV exported',
};
const BAD = new Set(['auth.login-failed', 'auth.locked-out', 'flight.delete', 'user.delete', 'aircraft.delete', 'data.restore']);

const stamp = (iso) => {
  const d = new Date(iso), p = (n) => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

const query = (extra = {}) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...f, ...extra })) if (v !== '' && v != null && v !== 0) q.set(k, v);
  return q.toString();
};

/** Audit log for administrators: who signed in and out, and what each person changed. */
export async function render(view) {
  const { entries, total, categories } = await api('/api/admin/audit?' + query({ limit: PAGE }));
  const redo = (reset = true) => { if (reset) f.offset = 0; app.rerender(); };
  const field = (label, el) => h('label', 'audit-field', h('span', null, label), el);

  const cat = h('select', { class: 'compact', onchange: (e) => { f.category = e.target.value; redo(); } },
    h('option', { value: '' }, 'Everything'), Object.entries(categories).map(([k, l]) => h('option', { value: k, selected: k === f.category }, l)));
  const who = h('select', { class: 'compact', onchange: (e) => { f.user = e.target.value; redo(); } },
    h('option', { value: '' }, 'Everyone'), S.users.slice().sort((a, b) => a.name.localeCompare(b.name)).map((u) => h('option', { value: u.id, selected: u.id === f.user }, u.name)));
  const date = (k) => {
    const el = h('input', { type: 'text', class: 'compact', 'aria-label': k === 'from' ? 'From date' : 'To date' });
    dateTimeBox(el, { mode: 'date' });
    el.value = f[k];
    el.addEventListener('change', () => { f[k] = el.value; redo(); });
    return el;
  };
  const search = h('input', { type: 'search', class: 'compact', placeholder: 'Name, detail or IP', value: f.q, 'aria-label': 'Search' });
  search.addEventListener('keydown', (e) => { if (e.key === 'Enter') { f.q = search.value.trim(); redo(); } });
  search.addEventListener('search', () => { if (search.value.trim() !== f.q) { f.q = search.value.trim(); redo(); } });

  const first = total ? f.offset + 1 : 0, last = Math.min(f.offset + PAGE, total);
  const pager = h('div', 'bar',
    h('span', 'note', total ? `${first}–${last} of ${total}` : 'No entries'),
    h('button', { class: 'btn small', type: 'button', disabled: f.offset === 0, onclick: () => { f.offset = Math.max(0, f.offset - PAGE); redo(false); } }, 'Newer'),
    h('button', { class: 'btn small', type: 'button', disabled: last >= total, onclick: () => { f.offset += PAGE; redo(false); } }, 'Older'));

  view.append(h('div', 'wrap',
    h('header', 'page-head', h('h1', null, 'Audit log'),
      h('div', 'bar', h('a', { class: 'btn', href: '/api/admin/audit.csv?' + query() + '&_=' + Date.now(), download: '' }, 'Export CSV'))),
    h('section', 'panel',
      h('p', 'note', 'Every sign in and out, failed sign in, and change made by anyone: flights, bookings, people, aircraft, settings, imports and backups. Times are in your time zone. Entries are kept for two years.'),
      h('div', 'bar audit-filters', field('Show', cat), field('Person', who), field('From', date('from')), field('To', date('to')), h('span', 'audit-search', field('Search', search)),
        (f.category || f.user || f.q || f.from || f.to) && h('button', { class: 'btn small', type: 'button', onclick: () => { Object.assign(f, { category: '', user: '', q: '', from: '', to: '' }); redo(); } }, 'Clear filters')),
      pager,
      entries.length ? h('div', 'scroll', h('table', 'auditTable',
        h('thead', null, h('tr', null, ['When', 'Person', 'Action', 'Details', 'IP address'].map((t) => h('th', null, t)))),
        h('tbody', null, entries.map((e) => h('tr', null,
          h('td', 'mono au-when', stamp(e.at)),
          h('td', 'au-who', e.userName),
          h('td', 'au-act', h('span', { class: 'pill ' + (BAD.has(e.action) ? 'owe' : e.action.startsWith('auth.') ? 'credit' : 'ok') }, LABELS[e.action] ?? e.action)),
          h('td', 'au-det', e.detail),
          h('td', 'mono au-ip', e.ip)))))) : h('p', 'note', 'Nothing matches.'),
      entries.length > 20 && pager)));
}
