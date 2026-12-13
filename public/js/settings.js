import { fmtDate, fmtMoney, sortFlights } from '/calc.js';
import { atText, syncSection, usageText } from './missing.js';
import {
  airfieldName, allDayToggle, S, api, app, cancelAction, confirmDialog, defaultPlaneId, fmtDateTime, fmtRange, form, h, modal, optionsOf, planeReg, pounds, toast,
} from './common.js';

const TABS = [
  ['users', 'Users'], ['aircraft', 'Aircraft'], ['email', 'Email'], ['opensky', 'Flight data'],
  ['logten', 'LogTen'], ['data', 'Import / export'], ['backup', 'Backup'], ['general', 'General'],
];

export async function render(view, parts) {
  const tab = TABS.some((t) => t[0] === parts[0]) ? parts[0] : 'users';
  const body = h('div', 'stack');
  view.append(h('div', 'wrap',
    h('header', 'page-head', h('h1', null, 'Settings')),
    h('nav', { class: 'subtabs', 'aria-label': 'Settings sections' }, TABS.map(([id, label]) => {
      const a = h('a', { href: '#/settings/' + id }, label);
      if (id === tab) a.setAttribute('aria-current', 'page');
      return a;
    })),
    body));
  view.querySelector('.subtabs [aria-current]')?.scrollIntoView({ inline: 'center', block: 'nearest' }); // the chosen tab is in view on a phone
  await sections[tab](body);
}

/** Gives the table inside `el` a class, so the phone layout can lay its rows out as cards. */
const tag = (cls, el) => { el.querySelector('table')?.classList.add(cls); return el; };
const saveBtn = (label, onClick) => h('button', { class: 'btn primary', type: 'button', onclick: onClick }, label);
const empty = (cols, text) => h('tr', 'empty-row', h('td', { colspan: cols }, text));
const row = (...cells) => h('tr', null, cells.map((c) => (c?.nodeType ? c : h('td', null, c))));
function table(head, rows, emptyText) {
  return h('div', 'scroll', h('table', null,
    h('thead', null, h('tr', null, head.map((x) => h('th', null, x)))),
    h('tbody', null, rows.length ? rows : empty(head.length, emptyText))));
}
const act = (...btns) => h('td', null, h('div', 'row-actions', btns));
const btn = (label, onClick, cls = '') => h('button', { class: 'btn small ' + cls, type: 'button', onclick: onClick }, label);
const done = async (msg) => { toast(msg); await app.rerender(); };

/* ================= users ================= */
/** Pending: added by an admin, has not registered yet. Registered: finished registering. Revoked: access removed by an admin. */
const STATUS = { invited: ['Pending', 'warn'], active: ['Registered', 'ok'], disabled: ['Revoked', 'bad'] };

function userDialog(u) {
  const registered = u && u.status !== 'invited';
  const f = form([
    { key: 'email', label: 'Email', type: 'email', value: u?.email ?? '', span: 4, autocomplete: 'off', hint: u ? '' : 'The invitation is sent to this address.' },
    { key: 'name', label: u && registered ? 'Name' : 'Name (optional)', value: u && u.name !== u.email ? u.name : '', span: 4, hint: registered ? '' : 'They enter their own name when they register.' },
    { key: 'role', label: 'Role', type: 'select', options: [['user', 'Pilot (no costs)'], ['admin', 'Administrator']], value: u?.role ?? 'user', span: 2 },
    ...(registered ? [{ key: 'status', label: 'Access', type: 'select', options: [['active', 'Registered'], ['disabled', 'Revoked']], value: u.status, span: 2 }] : []),
    { key: 'instructor', label: 'Instructor (can be added to bookings)', type: 'checkbox', value: !!u?.instructor, span: 4 },
    ...(registered ? [{ key: 'password', label: 'Set a new password (leave blank to keep)', type: 'password', hint: 'At least 10 characters. They can also reset it themselves.', span: 4, autocomplete: 'new-password' }] : []),
  ]);
  modal({
    title: u ? 'Edit ' + u.name : 'Add user', body: f.el,
    actions: [cancelAction, {
      label: u ? 'Save' : 'Add to list', kind: 'primary',
      onClick: async () => {
        const v = f.values();
        const body = { name: v.name, email: v.email, role: v.role, instructor: v.instructor };
        if (registered) { body.status = v.status; if (v.password) body.password = v.password; }
        if (u) await api('/api/admin/users/' + u.id, 'PUT', body);
        else await api('/api/admin/users', 'POST', body);
        await done(u ? 'User saved.' : 'Added to the list. Press Send invite when you are ready.');
      },
    }],
  });
}

const sendInvite = async (u, e) => {
  e.target.disabled = true;
  try { await api('/api/admin/users/' + u.id + '/invite', 'POST'); await done('Invitation sent to ' + u.email + '.'); }
  catch (err) { toast(err.message, true); e.target.disabled = false; }
};

async function users(box) {
  const { users: list } = await api('/api/admin/users');
  const pending = list.filter((u) => u.status === 'invited').length;
  box.append(h('section', 'panel',
    h('div', 'bar', h('h2', { class: 'grow' }, 'Users'), saveBtn('Add user', () => userDialog(null))),
    tag('userTable', table(['Name', 'Email', 'Contact', 'Licence no.', 'Role', 'Status', 'Last sign-in', ''], list.map((u) => {
      const [label, kind] = STATUS[u.status] ?? [u.status, 'muted'];
      const note = u.status === 'invited' ? (u.invitedAt ? 'Invited ' + fmtDateTime(u.invitedAt.slice(0, 16)).slice(0, 10) : 'Not invited yet')
        : u.status === 'active' && u.registeredAt ? 'Since ' + fmtDateTime(u.registeredAt.slice(0, 16)).slice(0, 10) : '';
      return row(u.name === u.email ? '–' : u.name, u.email, u.phone || '–', h('td', { class: 'mono' }, u.licenceNumber || '–'),
        h('td', null, u.role === 'admin' ? 'Administrator' : 'Pilot', u.instructor && h('span', { class: 'pill ok', style: 'margin-left:6px' }, 'Instructor')),
        h('td', null, h('span', { class: 'pill ' + kind }, label), note && h('div', { class: 'muted small' }, note)),
        u.lastLogin ? fmtDateTime(u.lastLogin.slice(0, 16)) : '–',
        act(
          btn('Edit', () => userDialog(u)),
          u.id === S.me.id ? null
            : u.status === 'invited' ? btn('Remove', () => confirmDialog('Remove ' + (u.name === u.email ? u.email : u.name) + '?', 'They are taken off the list and any invitation link stops working.', 'Remove', async () => { await api('/api/admin/users/' + u.id, 'DELETE'); await done('Removed.'); }), 'danger')
            : u.status === 'disabled' ? btn('Restore access', async () => { await api('/api/admin/users/' + u.id, 'PUT', { status: 'active' }); await done(u.name + ' can sign in again.'); })
            : btn('Revoke access', () => confirmDialog('Revoke access for ' + u.name + '?', 'They are signed out everywhere at once and cannot sign in until you restore their access. Their flights and bookings stay.', 'Revoke access', async () => { await api('/api/admin/users/' + u.id, 'PUT', { status: 'disabled' }); await done('Access revoked.'); }), 'danger'),
          u.status === 'disabled' && !u.inUse && u.id !== S.me.id ? btn('Delete', () => confirmDialog('Delete ' + u.name + '?', 'This cannot be undone.', 'Delete', async () => { await api('/api/admin/users/' + u.id, 'DELETE'); await done('User deleted.'); }), 'danger') : null,
          u.status === 'invited' ? h('button', { class: 'btn small primary', type: 'button', onclick: (e) => sendInvite(u, e) }, u.invitedAt ? 'Resend invite' : 'Send invite') : null));
    }), 'No users.')),
    h('p', { class: 'note' }, (pending ? `${pending} waiting to register. ` : '') + 'Only an administrator can add people. Press Send invite and they get an email with a link to give their name, contact number and pilot licence number, and to choose a password. Pending turns to Registered once they finish. Revoke access at any time; history keeps their name. Pilots see flights and tacho readings but never costs.')));
}

/* ================= aircraft ================= */
let selectedPlane = '';

/** What is recorded about each aircraft: key, label, kind, width, hint. */
const DETAILS = [
  ['manufacturer', 'Manufacturer / model', 'text', 2, 'e.g. Piper PA-28-161 Warrior II'],
  ['typeCode', 'ICAO type code (for LogTen)', 'text', 2, 'e.g. P28A, C172, PA38'],
  ['icao24', 'Mode S hex code (for OpenSky)', 'text', 2, 'e.g. ABC123. Blank: looked up from the registration'],
  ['aircraftMake', 'Aircraft make (for LogTen)', 'text', 2, 'e.g. PIPER AIRCRAFT CORP. (USA)'],
  ['aircraftModel', 'Aircraft model (for LogTen)', 'text', 2, 'e.g. PA-28RT Arrow 4, Turbo Arrow 4'],
  ['aircraftClass', 'Aircraft class (for LogTen)', 'select', 2, ''],
  ['engineType', 'Engine type (for LogTen)', 'select', 2, ''],
  ['serial', 'Serial number (c/n)', 'text', 2, ''],
  ['year', 'Year built', 'number', 1, ''],
  ['seats', 'Seats', 'number', 1, ''],
  ['engine', 'Engine', 'text', 2, 'e.g. Lycoming O-320-D3G'],
  ['propeller', 'Propeller', 'text', 2, ''],
  ['fuel', 'Fuel grade', 'text', 1, 'e.g. 100LL'],
  ['fuelLitres', 'Usable fuel (litres)', 'number', 1, ''],
  ['cruiseKt', 'Cruise (knots)', 'number', 1, ''],
  ['emptyKg', 'Empty weight (kg)', 'number', 1, ''],
  ['mtowKg', 'Max take-off weight (kg)', 'number', 2, ''],
  ['insuranceExpiry', 'Insurance expires', 'date', 2, ''],
  ['arcExpiry', 'Airworthiness review (ARC) expires', 'date', 2, ''],
  ['notes', 'Notes', 'text', 4, 'Anything else worth knowing'],
];
/** Aircraft classes, as LogTen names them. A class recorded earlier that is not listed is kept. */
const CLASSES = ['Single-Engine Land', 'Multi-Engine Land', 'Single-Engine Sea', 'Multi-Engine Sea', 'Helicopter', 'Gyroplane', 'Powered Lift', 'Glider', 'Airship', 'Balloon'];
const ENGINE_TYPES = ['Reciprocating', 'Turbo-prop', 'Turbo-jet', 'Turbo-fan', 'Turbo-shaft', 'Electric', 'Rotary'];
const SELECTS = { aircraftClass: CLASSES, engineType: ENGINE_TYPES };
const dmy = (iso) => (iso ? iso.split('-').reverse().join('/') : '–');
const hrs = (t10) => (t10 / 10).toFixed(1);

function planeDialog(p) {
  const d = p?.details ?? {};
  const f = form([
    { key: 'registration', label: 'Registration', value: p?.registration ?? '', span: 2 },
    { key: 'description', label: 'Type / description', value: p?.description ?? '', span: 2, placeholder: 'e.g. Piper PA-28' },
    { key: 'rate', label: 'Hourly rate (£ per tacho hour)', type: 'number', step: '0.01', min: '0', value: p ? pounds(p.ratePence) : '', span: 2 },
    { key: 'landing', label: 'Landing fee (£)', type: 'number', step: '0.01', min: '0', value: p ? pounds(p.landingPence) : '', span: 2 },
    { key: 'home', label: 'Home airfield (ICAO)', value: p?.home ?? '', span: 2 },
    { key: 'interval', label: 'Service every (tacho hours)', type: 'number', step: '0.1', min: '1', value: hrs(p?.serviceIntervalT10 ?? 500), span: 2 },
    { key: 'active', label: 'Active', type: 'checkbox', value: p ? p.active : true, span: 2, hint: 'Untick to retire it. Inactive aircraft are hidden everywhere.' },
    { key: 'bookable', label: 'Bookable', type: 'checkbox', value: p ? p.bookable !== false : true, span: 2, hint: 'Pilots can book it and log flights. Untick for one you only track on OpenSky.' },
    { key: 'isDefault', label: 'Default aircraft (everyone sees it first)', type: 'checkbox', value: p?.isDefault ?? false, span: 4, hint: 'Only one aircraft can be the default. Ticking this clears it on the others.' },
  ]);
  const det = form(DETAILS.map(([key, label, type, span, placeholder]) => ({
    key, label, type, span, placeholder, value: d[key] ?? '',
    ...(type === 'number' ? { step: 'any', min: '0' } : {}),
    ...(type === 'select' ? { options: [['', 'Not set'], ...(d[key] && !SELECTS[key].includes(d[key]) ? [[d[key], d[key]]] : []), ...SELECTS[key].map((c) => [c, c])] } : {}),
  })));
  const hint = h('p', { class: 'note' }, 'Rates apply to flights logged from now on. Each flight keeps the rates it was logged with.');
  modal({
    title: p ? 'Edit ' + p.registration : 'Add aircraft', wide: true,
    body: h('div', 'stack', h('div', 'dlg-2', h('div', null, h('h3', { class: 'sub first' }, 'Aircraft'), f.el), h('div', null, h('h3', { class: 'sub first' }, 'Details'), det.el)), hint),
    actions: [cancelAction, {
      label: 'Save', kind: 'primary',
      onClick: async () => {
        const v = f.values();
        const body = { registration: v.registration, description: v.description, ratePence: Math.round(Number(v.rate) * 100), landingPence: Math.round(Number(v.landing) * 100), home: v.home, active: v.active, bookable: v.bookable, isDefault: v.isDefault, serviceIntervalT10: Math.round(Number(v.interval) * 10), details: det.values() };
        if (v.rate === '' || v.landing === '') throw new Error('Enter the hourly rate and landing fee.');
        const res = p ? await api('/api/admin/planes/' + p.id, 'PUT', body) : await api('/api/admin/planes', 'POST', body);
        selectedPlane = res.plane.id;
        await done('Aircraft saved.');
      },
    }],
  });
}

function serviceDialog(p, tachoNow, s = null) {
  const f = form([
    { key: 'doneOn', label: 'Service date', type: 'date', value: s?.doneOn ?? new Date().toISOString().slice(0, 10), span: 2 },
    { key: 'tacho', label: 'Tacho at service', type: 'number', step: '0.1', min: '0', value: s ? hrs(s.tachoT10) : tachoNow != null ? hrs(tachoNow) : '', span: 2 },
    { key: 'notes', label: 'Notes', value: s?.notes ?? '', span: 4, placeholder: 'e.g. Oil and filter change, done by …' },
  ]);
  modal({
    title: (s ? 'Edit service for ' : 'Record service for ') + p.registration,
    body: h('div', 'stack', f.el, h('p', { class: 'note' }, `The next service becomes due ${hrs(p.serviceIntervalT10)} hours after this tacho reading.`)),
    actions: [cancelAction, {
      label: 'Save', kind: 'primary',
      onClick: async () => {
        const v = f.values();
        if (v.tacho === '') throw new Error('Enter the tacho reading at the service.');
        const body = { doneOn: v.doneOn, tachoT10: Math.round(Number(v.tacho) * 10), notes: v.notes };
        await (s ? api('/api/admin/services/' + s.id, 'PUT', body) : api('/api/admin/planes/' + p.id + '/services', 'POST', body));
        await done(s ? 'Service updated.' : 'Service recorded.');
      },
    }],
  });
  if (s) { f.inputs.notes.focus(); f.inputs.notes.setSelectionRange(f.inputs.notes.value.length, f.inputs.notes.value.length); } // editing: start in the notes
}

function maintenanceDialog(planeId, m) {
  const f = form([
    { key: 'title', label: 'What is due', value: m?.title ?? '', span: 4, placeholder: 'e.g. Annual inspection, 50 hour check' },
    { key: 'dueDate', label: 'Due date', type: 'date', value: m?.dueDate ?? '', span: 2 },
    { key: 'dueTacho', label: 'Due at tacho', type: 'number', step: '0.1', min: '0', value: m?.dueTachoT10 != null ? (m.dueTachoT10 / 10).toFixed(1) : '', span: 2 },
    { key: 'notes', label: 'Notes', type: 'textarea', value: m?.notes ?? '' },
    ...(m ? [{ key: 'done', label: 'Completed', type: 'checkbox', value: !!m.doneAt, span: 4 }] : []),
  ]);
  modal({
    title: m ? 'Edit maintenance' : 'Add maintenance', body: f.el,
    actions: [cancelAction, {
      label: 'Save', kind: 'primary',
      onClick: async () => {
        const v = f.values();
        const body = { title: v.title, dueDate: v.dueDate, dueTachoT10: v.dueTacho === '' ? null : Math.round(Number(v.dueTacho) * 10), notes: v.notes, done: v.done };
        await (m ? api('/api/admin/maintenance/' + m.id, 'PUT', body) : api('/api/admin/planes/' + planeId + '/maintenance', 'POST', body));
        await done('Saved.');
      },
    }],
  });
}

function blockDialog(planeId, b = null) {
  const f = form([
    { key: 'start', label: 'Unavailable from', type: 'datetime', minuteStep: 15, value: b?.start ?? '', span: 2 },
    { key: 'end', label: 'Until', type: 'datetime', minuteStep: 15, value: b?.end ?? '', span: 2 },
    { key: 'allDay', label: 'All day (whole days, midnight to midnight)', type: 'checkbox', value: false, span: 4 },
    { key: 'reason', label: 'Reason', value: b?.reason ?? '', span: 4, placeholder: 'e.g. Annual, away for repair' },
  ]);
  allDayToggle(f.inputs.start, f.inputs.end, f.inputs.allDay);
  modal({
    title: b ? 'Edit unavailable period' : 'Mark aircraft unavailable', body: h('div', 'stack', f.el, h('p', { class: 'note' }, 'Nobody can book across this period. Bookings already made are kept; you will be told how many overlap.')),
    actions: [cancelAction, {
      label: 'Save', kind: 'primary',
      onClick: async () => {
        const res = await (b ? api('/api/admin/blocks/' + b.id, 'PUT', f.values()) : api('/api/admin/planes/' + planeId + '/blocks', 'POST', f.values()));
        toast(res.affectedBookings ? `Saved. ${res.affectedBookings} existing booking(s) overlap this period; check the calendar.` : 'Saved.', !!res.affectedBookings);
        await app.rerender();
      },
    }],
  });
}

async function aircraft(box) {
  const planes = S.planes;
  if (!planes.some((p) => p.id === selectedPlane)) selectedPlane = defaultPlaneId() || planes[0]?.id || '';
  const p = planes.find((x) => x.id === selectedPlane);
  const sel = h('select', { class: 'compact', 'aria-label': 'Aircraft', onchange: (e) => { selectedPlane = e.target.value; app.rerender(); } },
    planes.map((x) => h('option', { value: x.id }, x.registration + (x.active ? '' : ' (inactive)'))));
  sel.value = selectedPlane;
  box.append(h('div', 'bar', sel, saveBtn('Add aircraft', () => planeDialog(null))));
  if (!p) { box.append(h('p', { class: 'muted' }, 'No aircraft yet.')); return; }

  const tachoNow = (() => { const l = sortFlights(S.flights.filter((f) => f.planeId === p.id && f.tachoEnd != null)); return l.length ? l[l.length - 1].tachoEnd : null; })();
  const { blocks: allBlocks } = await api(`/api/admin/planes/${p.id}/blocks`);
  const nowIso = new Date().toISOString().slice(0, 16);
  const upcoming = allBlocks.filter((b) => b.end > nowIso);
  const pastBlocks = allBlocks.filter((b) => b.end <= nowIso).reverse();

  box.append(h('section', 'panel',
    h('div', 'bar', h('h2', { class: 'grow' }, p.registration + (p.description ? ' – ' + p.description : '')),
      btn('Edit', () => planeDialog(p)),
      btn('Delete', () => confirmDialog('Delete ' + p.registration + '?', 'Only possible while it has no flights or bookings. Otherwise mark it inactive.', 'Delete', async () => { await api('/api/admin/planes/' + p.id, 'DELETE'); selectedPlane = ''; await done('Aircraft deleted.'); }), 'danger')),
    h('p', null, `${fmtMoney(p.ratePence)} per tacho hour · ${fmtMoney(p.landingPence)} landing fee · home ${p.home} · `, h('span', { class: 'pill ' + (p.active ? 'ok' : 'muted') }, p.active ? 'Active' : 'Inactive'), p.active && p.bookable === false && h('span', { class: 'pill muted', style: 'margin-left:6px' }, 'Not bookable'), p.isDefault && h('span', { class: 'pill ok', style: 'margin-left:6px' }, 'Default'),
      tachoNow != null ? ` · tacho now ${(tachoNow / 10).toFixed(1)}` : '')));

  box.append(h('section', 'panel',
    h('div', 'bar', h('h2', { class: 'grow' }, 'Aircraft details'), btn('Edit', () => planeDialog(p))),
    h('dl', 'facts', DETAILS.flatMap(([key, label, type]) => {
      const v = p.details?.[key];
      return v ? [h('dt', null, label), h('dd', null, type === 'date' ? dmy(v) : v)] : [];
    })),
    !Object.keys(p.details ?? {}).length && h('p', { class: 'note' }, 'Nothing recorded yet. Use Edit to add the serial number, engine, weights and when the insurance and ARC expire.')));

  // The service record. Recording a service restarts the count to the next one.
  const hist = S.services.filter((s) => s.planeId === p.id).sort((a, b) => b.tachoT10 - a.tachoT10 || b.doneOn.localeCompare(a.doneOn));
  const last = hist[0];
  const dueAt = last ? last.tachoT10 + p.serviceIntervalT10 : null;
  const left = dueAt != null && tachoNow != null ? dueAt - tachoNow : null;
  let st = ['No service recorded', 'warn'];
  if (last) st = left == null ? ['Recorded', 'muted'] : left < 0 ? ['Overdue', 'bad'] : left <= 50 ? ['Due soon', 'warn'] : ['OK', 'ok'];
  box.append(h('section', 'panel',
    h('div', 'bar', h('h2', { class: 'grow' }, `${hrs(p.serviceIntervalT10)}-hour service`), saveBtn(last ? 'Record service (reset)' : 'Record service', () => serviceDialog(p, tachoNow))),
    h('p', { class: 'svc' }, h('span', { class: 'pill ' + st[1] }, st[0]),
      last ? `Last done at tacho ${hrs(last.tachoT10)} on ${dmy(last.doneOn)}. Next due at ${hrs(dueAt)}` + (left != null ? (left < 0 ? `, ${hrs(-left)} h over.` : `, ${hrs(left)} h to go.`) : '.') : 'Record the last service to start the count.'),
    hist.length > 0 && table(['Done', 'At tacho', 'Notes', ''], hist.map((s) => row(dmy(s.doneOn), hrs(s.tachoT10), s.notes || '–',
      act(btn('Edit', () => serviceDialog(p, tachoNow, s)), btn('Delete', () => confirmDialog('Delete this service record?', `${dmy(s.doneOn)} at ${hrs(s.tachoT10)}. The previous record becomes the latest again.`, 'Delete', async () => { await api('/api/admin/services/' + s.id, 'DELETE'); await done('Deleted.'); }), 'danger'))))),
  ));

  const items = S.maintenance.filter((m) => m.planeId === p.id);
  const today = new Date().toISOString().slice(0, 10);
  box.append(h('section', 'panel',
    h('div', 'bar', h('h2', { class: 'grow' }, 'Maintenance'), saveBtn('Add maintenance', () => maintenanceDialog(p.id, null))),
    table(['What', 'Due date', 'Due at tacho', 'Status', ''], items.map((m) => {
      let st = ['Open', 'muted'];
      if (m.doneAt) st = ['Done', 'ok'];
      else if ((m.dueDate && m.dueDate < today) || (m.dueTachoT10 != null && tachoNow != null && tachoNow >= m.dueTachoT10)) st = ['Overdue', 'bad'];
      else if ((m.dueDate && m.dueDate <= new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10)) || (m.dueTachoT10 != null && tachoNow != null && m.dueTachoT10 - tachoNow <= 100)) st = ['Due soon', 'warn'];
      return row(h('td', { class: 'wrapcell' }, m.title, m.notes && h('span', 's', m.notes)), m.dueDate ? m.dueDate.split('-').reverse().join('/') : '–', m.dueTachoT10 != null ? (m.dueTachoT10 / 10).toFixed(1) : '–',
        h('td', null, h('span', { class: 'pill ' + st[1] }, st[0])),
        act(btn('Edit', () => maintenanceDialog(p.id, m)), btn('Delete', () => confirmDialog('Delete this item?', m.title, 'Delete', async () => { await api('/api/admin/maintenance/' + m.id, 'DELETE'); await done('Deleted.'); }), 'danger')));
    }), 'Nothing recorded. Add annual inspections, 50-hour checks and so on.')));

  const blockRow = (b) => row(fmtRange(b.start, b.end)[0], fmtRange(b.start, b.end)[1], b.reason || '–',
    act(btn('Edit', () => blockDialog(p.id, b)), btn('Remove', () => confirmDialog('Remove this period?', fmtRange(b.start, b.end).join(' to '), 'Remove', async () => { await api('/api/admin/blocks/' + b.id, 'DELETE'); await done('Removed.'); }), 'danger')));
  box.append(h('section', 'panel',
    h('div', 'bar', h('h2', { class: 'grow' }, 'Unavailable periods'), saveBtn('Add period', () => blockDialog(p.id))),
    table(['From', 'Until', 'Reason', ''], upcoming.map(blockRow), 'No upcoming unavailable periods.'),
    pastBlocks.length > 0 && h('h3', { class: 'sub' }, 'Past unavailable periods'),
    pastBlocks.length > 0 && table(['From', 'Until', 'Reason', ''], pastBlocks.map(blockRow))));
}

/* ================= email ================= */
async function email(box) {
  const { config, configured } = await api('/api/admin/smtp');
  const f = form([
    { key: 'host', label: 'SMTP host', value: config.host, span: 2, placeholder: 'smtp.example.com' },
    { key: 'port', label: 'Port', type: 'number', value: config.port, span: 1 },
    { key: 'security', label: 'Connection security', type: 'select', value: config.security, span: 2, options: [['starttls', 'STARTTLS (usually port 587)'], ['tls', 'SSL/TLS (usually port 465)'], ['none', 'None (not encrypted, port 25)']] },
    { key: 'verifyCert', label: 'Check the server certificate', type: 'checkbox', value: config.verifyCert, span: 2 },
    { key: 'user', label: 'Username', value: config.user, span: 2, autocomplete: 'off' },
    { key: 'pass', label: 'Password', type: 'password', value: '', span: 2, autocomplete: 'new-password', placeholder: config.passSet ? 'Saved. Leave blank to keep.' : '' },
    { key: 'from', label: 'From address', value: config.from, span: 4, placeholder: 'Flight log <log@example.com>' },
  ]);
  const msg = h('div', 'err');
  box.append(h('section', 'panel',
    h('h2', null, 'Email (SMTP)'),
    h('p', { class: 'note' }, 'Used to send invitations and password reset links. Connection security: STARTTLS (port 587) starts plain and upgrades to TLS; SSL/TLS (port 465) is encrypted from the first byte; None sends everything unencrypted. Untick the certificate check only for a server with a self-signed certificate. The password is stored encrypted and is never shown again.'),
    h('p', null, h('span', { class: 'pill ' + (configured ? 'ok' : 'warn') }, configured ? 'Email is set up' : 'Not set up. Registration is unavailable until it is.')),
    f.el, msg,
    h('div', 'bar',
      saveBtn('Save', async () => {
        msg.textContent = '';
        const v = f.values();
        try { await api('/api/admin/smtp', 'PUT', { ...v, port: Number(v.port) }); await done('Email settings saved.'); }
        catch (e) { msg.textContent = e.message; }
      }),
      btn('Send a test email to me', async (e) => {
        msg.textContent = '';
        e.target.disabled = true;
        try { const r = await api('/api/admin/smtp/test', 'POST'); toast('Test email sent to ' + r.to + '.'); }
        catch (err) { msg.textContent = err.message; }
        finally { e.target.disabled = false; }
      }))));
}

/* ================= Flight data: OpenSky Network or Flightradar24 ================= */
const SOURCE_NAME = { opensky: 'OpenSky Network', fr24: 'Flightradar24' };
const num = (n) => Number(n).toLocaleString('en-GB');
async function opensky(box) {
  const fd = await api('/api/admin/flight-data');
  const { config, configured, credits } = fd.opensky;
  const fr = fd.fr24 ?? { configured: false, usage: null };

  // 1. The source: one or the other, never a fallback.
  const choice = h('div', { class: 'source-choice', role: 'radiogroup', 'aria-label': 'Flight data source' },
    [['opensky', 'OpenSky Network', 'Free. Volunteer ADS-B receivers; airfields are estimated from the track. Often blocked from cloud servers.', configured],
      ['fr24', 'Flightradar24', 'Paid API (Explorer plan from $9 a month). Wider coverage, with take off and landing times and airfields worked out by Flightradar24.', fr.configured]]
      .map(([id, name, about, ready]) => h('label', { class: 'source-option' + (fd.source === id ? ' on' : '') },
        h('input', { type: 'radio', name: 'flight-source', value: id, checked: fd.source === id, onchange: async (e) => {
          try { await api('/api/admin/flight-data/source', 'PUT', { source: id }); await done(`${name} is now the flight data source.`); }
          catch (x) { toast(x.message, true); e.target.checked = false; }
        } }),
        h('span', 'source-text', h('strong', null, name), ' ', h('span', { class: 'pill ' + (ready ? 'ok' : 'warn') }, ready ? 'Set up' : 'Not set up'), h('span', 'note', about)))));
  const chosenReady = fd.source === 'fr24' ? fr.configured : configured;
  box.append(h('section', 'panel',
    h('h2', null, 'Flight data source'),
    h('p', { class: 'note' }, 'Where Missing flights and the nightly sync get the flights each aircraft made. Only the chosen source is used: if it fails, the sync stops and says why, rather than trying the other. Each source keeps its own stored days and flights, so switching back and forth loses nothing.'),
    choice,
    !chosenReady && h('p', { class: 'err' }, `${SOURCE_NAME[fd.source]} has no API key yet. Add it below.`)));

  // 2. The sync panel for the chosen source (Missing flights: nightly sync, Sync now, credits).
  if (chosenReady) box.append(await syncSection());

  // 3. Flightradar24 key.
  const frForm = form([{ key: 'apiKey', label: 'API key (token)', type: 'password', value: '', span: 4, autocomplete: 'new-password', placeholder: fr.configured ? 'Saved. Leave blank to keep.' : 'Paste the key from Key management' }]);
  const frMsg = h('div', 'err');
  const usageLine = h('p', { class: 'note' }, usageText(fr.usage));
  const frKeys = h('div', 'stack', frForm.el, frMsg,
    h('div', 'bar',
      saveBtn('Save key', async () => {
        frMsg.textContent = '';
        try { await api('/api/admin/fr24', 'PUT', frForm.values()); await done('Flightradar24 key saved.'); }
        catch (e) { frMsg.textContent = e.message; }
      }),
      fr.configured && btn('Cancel', () => { frKeys.hidden = true; frEdit.hidden = false; frForm.inputs.apiKey.value = ''; frMsg.textContent = ''; })));
  const frEdit = h('div', 'bar',
    h('span', { class: 'pill ok' }, 'Key saved'),
    btn('Check key', async (e) => {
      e.target.disabled = true;
      try { const r = await api('/api/admin/fr24/check', 'POST', {}); usageLine.textContent = usageText(r.usage); toast('Flightradar24 accepted the key.'); }
      catch (x) { toast(x.message, true); } finally { e.target.disabled = false; }
    }),
    btn('Change key', () => { frEdit.hidden = true; frKeys.hidden = false; frForm.inputs.apiKey.focus(); }),
    fd.source !== 'fr24' && btn('Remove key', () => confirmDialog('Remove the Flightradar24 key?', 'Flights already fetched stay stored.', 'Remove', async () => {
      await api('/api/admin/fr24', 'PUT', { remove: true }); await done('Flightradar24 key removed.');
    }), 'danger'));
  if (fr.configured) frKeys.hidden = true; else frEdit.hidden = true;
  box.append(h('section', 'panel',
    h('h2', null, 'Flightradar24 API'),
    h('p', { class: 'note' }, 'Subscribe at fr24api.flightradar24.com (the Explorer plan is enough for a club: 30,000 credits a month, 10 requests a minute, 30 days of history), open Key management and paste the API key here. It is stored encrypted and never shown again. Each flight found costs 2 credits (3 when older than 30 days), a day with no flights 1, and each track 40. The sync asks for up to 14 days in one request and fetches the track of every new flight.'),
    frEdit, frKeys, fr.configured && usageLine));

  // 4. OpenSky keys.
  const f = form([
    { key: 'clientId', label: 'Client id', value: config.clientId, span: 2, autocomplete: 'off', placeholder: 'yourname-api-client' },
    { key: 'clientSecret', label: 'Client secret', type: 'password', value: '', span: 2, autocomplete: 'new-password', placeholder: config.secretSet ? 'Saved. Leave blank to keep.' : '' },
  ]);
  const msg = h('div', 'err');
  // Pasting the whole credentials.json that OpenSky downloads fills both boxes.
  f.inputs.clientId.addEventListener('paste', (e) => {
    try {
      const j = JSON.parse(e.clipboardData.getData('text'));
      if (j.clientId) { e.preventDefault(); f.inputs.clientId.value = j.clientId; if (j.clientSecret) f.inputs.clientSecret.value = j.clientSecret; }
    } catch { /* plain text */ }
  });
  const keys = h('div', 'stack', f.el, msg,
    h('div', 'bar',
      saveBtn('Save', async () => {
        msg.textContent = '';
        try { await api('/api/admin/opensky', 'PUT', f.values()); await done('OpenSky settings saved.'); }
        catch (e) { msg.textContent = e.message; }
      }),
      configured && btn('Cancel', () => { keys.hidden = true; editBar.hidden = false; f.inputs.clientId.value = config.clientId; f.inputs.clientSecret.value = ''; msg.textContent = ''; })));
  const editBar = h('div', 'bar',
    h('span', { class: 'pill ok' }, 'Keys saved'),
    btn('Edit API keys', () => { editBar.hidden = true; keys.hidden = false; f.inputs.clientId.focus(); }));
  if (configured) keys.hidden = true; else editBar.hidden = true;
  box.append(h('section', 'panel',
    h('h2', null, 'OpenSky Network API'),
    h('p', { class: 'note' }, 'Sign in at opensky-network.org, open Account, create an API client and paste its client id and secret here (pasting the downloaded credentials.json into the client id box fills both). The secret is stored encrypted and is never shown again. Clear the client id and save to remove them.'),
    editBar, keys));

  // 5. Test box: flights for one aircraft on a day or over a period (up to 62 days), from either source.
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const yesterday = iso(new Date(Date.now() - 86400000));
  const t = form([
    { key: 'source', label: 'Source', type: 'select', options: [['opensky', 'OpenSky Network'], ['fr24', 'Flightradar24']], value: fd.source, span: 4 },
    { key: 'aircraft', label: 'Registration or hex code', value: planeReg(defaultPlaneId()) === '–' ? '' : planeReg(defaultPlaneId()), span: 2, placeholder: 'G-ABCD or ABC123' },
    { key: 'from', label: 'From', type: 'date', value: yesterday, span: 1 },
    { key: 'to', label: 'To (blank for one day)', type: 'date', value: '', span: 1 },
  ]);
  // Quick periods. Today is left out of "this month": OpenSky has not processed it yet.
  const setPeriod = (from, to) => { t.inputs.from.value = from; t.inputs.to.value = to === from ? '' : to; };
  const now = new Date();
  const quick = h('div', 'bar',
    btn('Yesterday', () => setPeriod(yesterday, yesterday)),
    btn('Last 7 days', () => setPeriod(iso(new Date(Date.now() - 7 * 86400000)), yesterday)),
    btn('This month', () => setPeriod(iso(new Date(now.getFullYear(), now.getMonth(), 1)), now.getDate() === 1 ? iso(now) : yesterday)),
    btn('Last month', () => setPeriod(iso(new Date(now.getFullYear(), now.getMonth() - 1, 1)), iso(new Date(now.getFullYear(), now.getMonth(), 0)))));
  const tmsg = h('div', 'err');
  const out = h('div');
  // What the lookup cost: OpenSky's balance from its last answer, or Flightradar24's usage report.
  const creditLine = h('p', { class: 'note' });
  const showCredits = (c, usage) => {
    if (usage) { creditLine.replaceChildren(usageText(usage)); return; }
    const parts = [];
    if (c?.remaining != null) {
      parts.push(h('strong', null, `OpenSky credits left: ${num(c.remaining)}`), ` (as of ${atText(c.at)})`);
      if (c.used != null) parts.push(`. This lookup used ${num(c.used)}`);
      parts.push('.');
    } else parts.push('OpenSky credits left: not known yet. OpenSky reports the balance with each answer, so it shows after the first lookup.');
    if (c?.retryAt && new Date(c.retryAt) > new Date()) parts.push(' ', h('span', { class: 'pill warn' }, `Out of credits until ${atText(c.retryAt)}`));
    creditLine.replaceChildren(...parts);
  };
  const srcNote = h('p', { class: 'note' });
  const syncNote = () => {
    srcNote.textContent = t.inputs.source.value === 'fr24'
      ? 'Enter a registration, or a 6-digit ICAO hex code (turned into a registration with hexdb.io), and a day or a period of up to 62 days. Flightradar24 answers 14 days at a time and only as far back as the plan allows (30 days on Explorer). Each flight found costs 2 or 3 credits.'
      : 'Enter a registration (looked up on hexdb.io) or the aircraft\'s 6-digit ICAO hex code, and a day or a period of up to 62 days. OpenSky answers two days at a time, so a month takes a few seconds.';
  };
  t.inputs.source.addEventListener('change', syncNote);
  syncNote();
  const hm = (m) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`;
  const field = (code) => (code ? h('span', { title: airfieldName(code) || '' }, code) : h('span', { class: 'muted' }, '?'));
  const look = async (e) => {
    tmsg.textContent = ''; out.replaceChildren();
    const v = t.values();
    if (!v.aircraft.trim()) { tmsg.textContent = 'Enter a registration or hex code.'; return; }
    if (!v.from) { tmsg.textContent = 'Choose a date.'; return; }
    const period = v.to && v.to !== v.from;
    e.target.disabled = true; e.target.textContent = period ? 'Looking up (a few seconds a week)…' : 'Looking up…';
    try {
      const r = await api('/api/admin/opensky/flights', 'POST', { source: v.source, aircraft: v.aircraft, from: v.from, to: v.to || v.from });
      const fr24 = r.source === 'fr24';
      showCredits(r.credits, fr24 ? r.usage : null);
      const multi = r.to !== r.from;
      const who = [r.registration, r.icao24.toUpperCase(), r.type].filter(Boolean).join(' · ');
      const when = multi ? `from ${fmtDate(r.from)} to ${fmtDate(r.to)}` : `on ${fmtDate(r.from)}`;
      const total = r.flights.reduce((n, x) => n + x.minutes, 0);
      // On a one-day lookup a date is shown only when a time falls on another day; over a period the Date column says it.
      const other = (d) => (!multi && d !== r.from ? ` (${fmtDate(d)})` : '');
      out.append(...[
        h('p', null, h('strong', null, who), ` ${when}: ${r.flights.length ? `${r.flights.length} ${r.flights.length === 1 ? 'flight' : 'flights'}, ${hm(total)} in all` : 'no flights found'}.`),
        r.flights.length > 0 && table([...(multi ? ['Date'] : []), 'Callsign', 'From', fr24 ? 'Take off' : 'Seen from', 'To', fr24 ? 'Landing' : 'Seen until', 'Duration'], r.flights.map((x) => row(
          ...(multi ? [h('td', { class: 'mono' }, fmtDate(x.departDate))] : []),
          h('td', { class: 'mono' }, x.callsign || '–'), h('td', null, field(x.from)),
          h('td', { class: 'mono' }, x.departLocal + other(x.departDate)),
          h('td', null, field(x.to)),
          h('td', { class: 'mono', title: fr24 && !x.exact ? 'No landing time: when the aircraft was last seen' : '' }, x.arriveLocal + (x.arriveDate !== x.departDate || other(x.arriveDate) ? ` (${fmtDate(x.arriveDate)})` : '') + (fr24 && !x.exact ? ' *' : '')),
          h('td', { class: 'mono' }, hm(x.minutes))))),
        h('p', { class: 'note' }, fr24
          ? 'Times are local. Take off and landing are Flightradar24\'s; where one is missing (*), the time the aircraft was first or last seen is used. Airfields are Flightradar24\'s, with the actual destination if it diverted.'
          : 'Times are local, from when OpenSky first and last received the aircraft, so they are close to take off and landing rather than off and on blocks. Airfields are OpenSky\'s estimate (? when it could not tell). Light aircraft at low level are not always picked up, so a flight can be missing. OpenSky processes flights overnight, so today\'s flights usually appear tomorrow.'),
      ].filter(Boolean)); // append() would print a false as text
    } catch (err) {
      tmsg.textContent = err.message;
      if (v.source === 'opensky') api('/api/admin/opensky').then((x) => showCredits(x.credits)).catch(() => {}); // a refusal (out of credits) updates the balance too
    } finally { e.target.disabled = false; e.target.textContent = 'Find flights'; }
  };
  box.append(h('section', 'panel',
    h('h2', null, 'Test: find an aircraft\'s flights'),
    srcNote, t.el, quick, tmsg,
    h('div', 'bar', h('button', { class: 'btn primary', type: 'button', onclick: look }, 'Find flights')),
    creditLine,
    out));
  if (!chosenReady && fd.source === 'opensky') showCredits(credits);
}

/* ================= import / export ================= */
const KIND_LABEL = { flights: 'Flights export', bookings: 'Bookings export', aircraft: 'Aircraft export', settings: 'Settings export' };

function download(path, v) {
  const q = new URLSearchParams();
  if (v.plane) q.set('plane', v.plane);
  if (v.user) q.set('user', v.user);
  q.set('_', String(Date.now())); // a new address every time, so no proxy (Cloudflare caches .csv) can answer from an old copy
  location.href = path + '?' + q;
}

async function data(box) {
  const activeUsers = S.users.filter((u) => u.status === 'active');
  const planeOpts = optionsOf(S.planes, (p) => p.registration);
  const ex = form([
    { key: 'plane', label: 'Aircraft', type: 'select', options: [['', 'All aircraft'], ...planeOpts], span: 2 },
    { key: 'user', label: 'Pilot', type: 'select', options: [['', 'All pilots'], ...optionsOf(S.users, (u) => u.name)], span: 2 },
  ]);
  box.append(h('section', 'panel',
    h('h2', null, 'Export'),
    h('p', { class: 'note' }, 'Flights: the same columns as the sheet, plus aircraft, pilot, passengers, type, notes and the rates each flight was charged at. It can be imported again. Bookings: every calendar booking and maintenance slot, past and future. Aircraft: each aircraft’s settings, details and latest service. The flights and bookings files use the aircraft and pilot chosen below; the aircraft file uses the aircraft only. Settings: the public address and email server details, never any passwords.'),
    ex.el,
    h('div', 'bar',
      h('button', { class: 'btn primary', type: 'button', onclick: () => download('/api/admin/export.csv', ex.values()) }, 'Download flights CSV'),
      h('button', { class: 'btn primary', type: 'button', onclick: () => download('/api/admin/export-bookings.csv', ex.values()) }, 'Download bookings CSV'),
      h('button', { class: 'btn primary', type: 'button', onclick: () => download('/api/admin/export-aircraft.csv', ex.values()) }, 'Download aircraft CSV'),
      h('button', { class: 'btn primary', type: 'button', onclick: () => download('/api/admin/export-settings.csv', {}) }, 'Download settings CSV'))));

  const im = form([
    { key: 'plane', label: 'Aircraft', type: 'select', options: planeOpts, value: defaultPlaneId() || S.planes[0]?.id || '', span: 2 },
    { key: 'user', label: 'Pilot', type: 'select', options: optionsOf(activeUsers, (u) => u.name), value: S.me.id, span: 2 },
  ]);
  const file = h('input', { type: 'file', accept: '.csv,text/csv', 'aria-label': 'CSV file' });
  const result = h('div', 'stack');
  const run = async (commit) => {
    result.replaceChildren();
    const f = file.files?.[0];
    if (!f) { result.append(h('div', 'err', 'Choose a CSV file first.')); return; }
    const v = im.values();
    try {
      const r = await api('/api/admin/import', 'POST', { csv: await f.text(), planeId: v.plane, userId: v.user, commit });
      const noun = (n) => (n === 1 && r.noun.endsWith('s') ? r.noun.slice(0, -1) : r.noun);
      const parts = [];
      if (r.toAdd) parts.push(`${r.toAdd} ${noun(r.toAdd)} ${r.committed ? 'added' : 'would be added'}`);
      if (r.toUpdate) parts.push(`${r.toUpdate} ${r.committed ? 'updated' : 'would be updated'}`);
      if (r.duplicates) parts.push(`${r.duplicates} already ${r.kind === 'aircraft' || r.kind === 'settings' ? 'up to date' : 'exist'}`);
      if (r.errors.length) parts.push(`${r.errors.length} row${r.errors.length === 1 ? ' has' : 's have'} errors`);
      const STATUS = { add: ['New', 'ok'], update: ['Update', 'warn'], exists: ['Already there', 'muted'], error: ['Error', 'bad'] };
      result.append(...[
        h('div', { class: 'banner info' }, h('b', null, KIND_LABEL[r.kind] + ': '), parts.join(', ') || 'nothing to import', '.'),
        r.items.length ? h('div', 'scroll', h('table', null,
          h('thead', null, h('tr', null, ['Line', 'Record', 'What happens', 'Detail'].map((x) => h('th', null, x)))),
          h('tbody', null, r.items.map((it) => h('tr', { class: 'imp-' + it.status },
            h('td', null, String(it.line)),
            h('td', { class: 'wrapcell' }, it.title),
            h('td', null, h('span', { class: 'pill ' + STATUS[it.status][1] }, STATUS[it.status][0])),
            h('td', { class: 'wrapcell' }, it.detail)))))) : null,
        r.truncated ? h('p', { class: 'note' }, 'Only the first 500 records are listed. All of them are imported.') : null,
        !r.committed && (r.toAdd || r.toUpdate) && !r.errors.length ? saveBtn(`Import ${[r.toAdd && `${r.toAdd} ${noun(r.toAdd)}`, r.toUpdate && `update ${r.toUpdate}`].filter(Boolean).join(' and ')}`, () => run(true)) : null,
      ].filter(Boolean));
      if (r.committed) { toast('Imported.'); await app.rerender(); }
    } catch (e) { result.append(h('div', { class: 'banner bad' }, e.message, e.data?.errors?.slice(0, 20).map((x) => h('div', null, `Line ${x.line}: ${x.error}`)))); }
  };
  box.append(h('section', 'panel',
    h('h2', null, 'Import'),
    h('p', { class: 'note' }, 'The file is read to see which export it is: flights, bookings, aircraft or settings (the sheet’s CSV and a plain CSV of date, from, to, times and tacho count as flights). Flights and bookings use the aircraft and pilot named in the file; the boxes below are only used when the file does not name them. Anything that already exists is skipped, and aircraft already in the app are updated. You see a preview first.'),
    im.el, h('div', 'field', h('label', null, 'CSV file'), file),
    h('div', 'bar', h('button', { class: 'btn', type: 'button', onclick: () => run(false) }, 'Preview')),
    result));
}

/* ================= backup ================= */
async function backup(box) {
  const { backups, keep } = await api('/api/admin/backups');
  const size = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB');
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  /** Confirm dialog: shows what is in the backup and asks for RESTORE to be typed. `source` is {name} or {token}. */
  const restoreDialog = (label, info, source) => {
    const typed = h('input', { type: 'text', autocomplete: 'off', placeholder: 'RESTORE', 'aria-label': 'Type RESTORE to confirm' });
    const go = { label: 'Restore', kind: 'danger', onClick: async (m) => {
      if (typed.value.trim() !== 'RESTORE') { m.error('Type RESTORE to confirm.'); return false; }
      const r = await api('/api/admin/backups/restore', 'POST', { ...source, confirm: 'RESTORE' });
      toast(`Restored. The data from before is saved as ${r.safety}.`);
      location.reload();
    } };
    modal({
      title: 'Restore this backup?',
      body: h('div', null,
        h('p', null, h('b', { class: 'mono' }, label)),
        h('p', null, plural(info.flights, 'flight') + (info.lastFlight ? ` (latest ${fmtDate(info.lastFlight)})` : '') + ' · ' + plural(info.bookings, 'booking') + ' · ' + plural(info.users, 'user') + ' · ' + plural(info.planes, 'aircraft')),
        h('p', null, 'This replaces everything now in the app (flights, bookings, users, aircraft and settings) with what is in the backup. A backup of the current data is made first, so you can undo this by restoring that one.'),
        h('p', { class: 'note' }, 'The sign-in key is kept, so people stay signed in unless their account is not in the backup. If the backup came from a different install, the email (SMTP) password may need entering again.'),
        h('div', { class: 'field', style: 'margin-top:12px' }, h('label', null, 'Type RESTORE to confirm'), typed)),
      actions: [cancelAction, go],
    });
  };

  const restoreFrom = async (b, btn) => {
    btn.disabled = true;
    try {
      const { info } = await api('/api/admin/backups/' + encodeURIComponent(b.name) + '/info');
      restoreDialog(b.name, info, { name: b.name });
    } catch (err) { toast(err.message, true); } finally { btn.disabled = false; }
  };

  const file = h('input', { type: 'file', accept: '.db,application/octet-stream', 'aria-label': 'Backup file to restore' });
  const upload = async (e) => {
    const f = file.files[0];
    if (!f) { toast('Choose a backup file first.', true); return; }
    e.target.disabled = true;
    try {
      const { token, info } = await api('/api/admin/backups/upload', 'POST', f);
      restoreDialog(f.name, info, { token });
    } catch (err) { toast(err.message, true); } finally { e.target.disabled = false; }
  };

  box.append(h('section', 'panel',
    h('div', 'bar', h('h2', { class: 'grow' }, 'Database backups'),
      saveBtn('Back up now', async (e) => {
        e.target.disabled = true;
        try { await api('/api/admin/backups', 'POST'); await done('Backup created.'); } catch (err) { toast(err.message, true); } finally { e.target.disabled = false; }
      })),
    h('p', { class: 'note' }, `Backups run automatically every day and the newest ${keep} are kept. Each file is a complete copy of the database, including users, bookings and settings.`),
    table(['File', 'Created', 'Size', ''], backups.map((b) => row(h('td', { class: 'mono' }, b.name), fmtDateTime(b.modified.slice(0, 16)), size(b.size),
      act(h('a', { class: 'btn small', href: '/api/admin/backups/' + encodeURIComponent(b.name) }, 'Download'),
        h('button', { class: 'btn small', type: 'button', onclick: (e) => restoreFrom(b, e.target) }, 'Restore')))), 'No backups yet.')),
  h('section', 'panel',
    h('h2', null, 'Restore from a file'),
    h('p', { class: 'note' }, 'Choose a backup you downloaded earlier (a flightlogger-….db file), for example to move the app to a new server. You see what is in it before anything changes.'),
    h('div', 'field', h('label', null, 'Backup file'), file),
    h('div', 'bar', h('button', { class: 'btn', type: 'button', onclick: upload }, 'Check file'))));
}

/* ================= general ================= */
async function general(box) {
  const g = await api('/api/admin/general');
  const f = form([
    { key: 'baseUrl', label: 'Public address of this app', value: g.baseUrl, span: 4, placeholder: g.detectedBaseUrl, hint: 'Used for links in emails, e.g. https://flights.example.com. Blank uses the address you are browsing from now.' },
    { key: 'aboutCreator', label: 'About box: created by', value: g.aboutCreator, span: 4 },
    { key: 'aboutBio', label: 'About box: short biography', type: 'textarea', value: g.aboutBio, span: 4, hint: 'Shown when someone clicks the logo. Up to 1000 characters.' },
  ]);
  f.inputs.aboutBio.rows = 5;
  f.inputs.aboutBio.maxLength = 1000;
  const msg = h('div', 'err');
  box.append(h('section', 'panel', h('h2', null, 'General'), f.el, msg,
    h('div', 'bar', saveBtn('Save', async () => {
      msg.textContent = '';
      try { await api('/api/admin/general', 'PUT', f.values()); await done('Saved.'); } catch (e) { msg.textContent = e.message; }
    }))));
}

/** Which of our data goes into which LogTen field. LogTen cannot be asked for its fields, so the list is built in. */
async function logten(box) {
  const note = h('p', 'note', 'LogTen Pro X has no way for an app to ask it which fields it has, so the app carries the field list from LogTen\'s published API reference (a curated set of the Flight fields). Choose for each LogTen field which of this app\'s data goes into it. Leave a field on "Not sent" to leave it alone. This applies to every pilot, the next time they send a flight; flights already sent will show as changed.');
  const area = h('div', 'logten-map');
  const status = h('p', 'note');
  const load = h('button', { class: 'btn primary', type: 'button' }, 'Reload LogTen fields');
  box.append(h('section', 'panel', h('div', 'bar', h('h2', { class: 'grow' }, 'LogTen field mappings'), load), note, status, area));
  let data = null;
  const choices = {};

  const KINDS = [['text', 'Text'], ['number', 'Number'], ['int', 'Whole number'], ['duration', 'Time (h:mm)'], ['date', 'Date'], ['datetime', 'Date and time']];
  const okCompat = (t, k) => t === k || t === 'text' || (t === 'number' && k === 'int');
  /** Change the name, field name or kind of one of the administrator's own fields. */
  const editOwn = (f) => {
    const key = h('input', { type: 'text', value: f.key, 'aria-label': 'LogTen field name', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    const name = h('input', { type: 'text', value: f.label, 'aria-label': 'Name to show here', autocomplete: 'off', maxlength: '60' });
    const type = h('select', { 'aria-label': 'Kind of data' }, KINDS.map(([v, l]) => h('option', { value: v }, l)));
    type.value = f.type;
    modal({
      title: 'Edit ' + f.label,
      body: h('div', 'stack',
        h('div', 'field', h('label', null, 'LogTen field name'), key, h('span', 'hint', 'Exactly as LogTen names it, such as flight_customNote1.')),
        h('div', 'field', h('label', null, 'Name'), name),
        h('div', 'field', h('label', null, 'Kind of data'), type)),
      actions: [cancelAction, { label: 'Done', kind: 'primary', onClick: (m) => {
        const k = key.value.trim();
        if (!/^flight_[A-Za-z0-9_]{1,60}$/.test(k)) { m.error('The field name should look like flight_customNote1.'); return false; }
        if (k !== f.key && data.fields.some((x) => x.key === k)) { m.error(k + ' is already in the list.'); return false; }
        const picked = choices[f.key] ?? '';
        const src = data.sources.find((x) => x.id === picked);
        if (k !== f.key) delete choices[f.key];
        choices[k] = src && okCompat(type.value, src.kind) ? picked : ''; // a choice that no longer fits the kind is cleared
        Object.assign(f, { key: k, label: name.value.trim() || k.slice(7), type: type.value });
        draw();
      } }],
    });
  };

  const draw = () => {
    area.replaceChildren();
    const OWN = 'My own fields';
    const cats = [...new Set(data.fields.map((f) => f.category).filter((c) => c !== OWN)), OWN];
    const compat = (t, k) => t === k || t === 'text' || (t === 'number' && k === 'int');
    for (const cat of cats) {
      const rows = data.fields.filter((f) => f.category === cat).map((f) => {
        const sel = h('select', { class: 'compact', 'aria-label': `${cat}: ${f.label}` },
          h('option', { value: '' }, 'Not sent'),
          [...new Set(data.sources.filter((s) => compat(f.type, s.kind)).map((s) => s.category))].map((sc) =>
            h('optgroup', { label: sc }, data.sources.filter((s) => s.category === sc && compat(f.type, s.kind)).map((s) => h('option', { value: s.id }, s.label)))));
        sel.value = choices[f.key] ?? '';
        sel.addEventListener('change', () => { choices[f.key] = sel.value; row.classList.toggle('mapped', !!sel.value); });
        const row = h('div', 'map-row' + (sel.value ? ' mapped' : ''),
          h('div', 'map-name', h('b', null, f.label), h('span', 'mono s', f.key),
            h('span', 's', ({ date: 'Date', datetime: 'Date and time', duration: 'Time (h:mm)', number: 'Number', int: 'Whole number', text: 'Text' })[f.type]),
            cat === OWN && h('div', 'map-own',
              h('button', { class: 'btn small', type: 'button', 'aria-label': 'Edit ' + f.label, onclick: () => editOwn(f) }, 'Edit'),
              h('button', { class: 'btn small', type: 'button', 'aria-label': 'Remove ' + f.label, onclick: () => { data.fields = data.fields.filter((x) => x !== f); delete choices[f.key]; draw(); } }, 'Remove'))),
          sel);
        return row;
      });
      const adder = cat === OWN && (() => {
        const key = h('input', { type: 'text', placeholder: 'flight_customNote1', 'aria-label': 'LogTen field name', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
        const name = h('input', { type: 'text', placeholder: 'Name, e.g. Club number', 'aria-label': 'Name to show here', autocomplete: 'off', maxlength: '60' });
        const type = h('select', { 'aria-label': 'Kind of data' }, KINDS.map(([v, l]) => h('option', { value: v }, l)));
        return h('div', 'map-add',
          h('p', 'note', 'Add a field of your own, such as a custom field you have set up in LogTen. Use its exact field name: custom fields are named like flight_customNote1, flight_customTime1 or flight_selectedCrewCustom1 (the list above already has the standard ones), and your own renamed ones keep that name. Choose the kind of data it holds, then pick what to send into it.'),
          h('div', 'map-addrow', key, name, type, h('button', { class: 'btn', type: 'button', onclick: () => {
            const k = key.value.trim();
            if (!/^flight_[A-Za-z0-9_]{1,60}$/.test(k)) { toast('The field name should look like flight_customNote1.', true); return; }
            if (data.fields.some((x) => x.key === k)) { toast(k + ' is already in the list.', true); return; }
            data.fields.push({ key: k, label: name.value.trim() || k.slice(7), category: OWN, type: type.value });
            choices[k] = ''; draw();
          } }, 'Add field')));
      })();
      area.append(h('details', { class: 'map-cat', open: cat === 'Flight' || cat === 'Times (clock)' || cat === OWN },
        h('summary', null, cat, h('span', 's', ` ${data.fields.filter((f) => f.category === cat && choices[f.key]).length} of ${data.fields.filter((f) => f.category === cat).length} sent`)),
        h('div', 'map-rows', h('div', 'map-head', h('span', null, 'LogTen field'), h('span', null, 'Our data')), rows), adder));
    }
    area.append(h('div', 'row',
      saveBtn('Save mappings', async () => {
        try {
          const r = await api('/api/admin/logten/mapping', 'PUT', { mapping: choices, ownFields: data.fields.filter((f) => f.category === 'My own fields').map(({ key, label, type }) => ({ key, label, type })) });
          data.custom = true; status.textContent = `Saved. ${r.fields} fields will be sent.`; toast('LogTen mappings saved.');
        } catch (e) { toast(e.message, true); }
      }),
      h('button', { class: 'btn', type: 'button', onclick: () => {
        for (const f of data.fields) choices[f.key] = data.defaults[f.key] ?? '';
        draw(); status.textContent = 'Defaults filled in. Press Save mappings to keep them.';
      } }, 'Fill in the defaults'),
      data.custom && h('button', { class: 'btn danger', type: 'button', onclick: () => confirmDialog('Reset the mappings?', 'The app goes back to sending what it always has.', 'Reset', async () => {
        const r = await api('/api/admin/logten/mapping', 'PUT', { reset: true });
        data.custom = false; data.fields = data.fields.filter((f) => f.category !== 'My own fields'); for (const f of data.fields) choices[f.key] = r.mapping[f.key] ?? ''; draw(); status.textContent = 'Reset to the defaults.';
      }) }, 'Reset to defaults')));
  };
  load.addEventListener('click', async () => {
    load.disabled = true;
    try {
      data = await api('/api/admin/logten/fields');
      for (const f of data.fields) choices[f.key] = data.mapping[f.key] ?? '';
      status.textContent = `${data.fields.length} LogTen fields in ${new Set(data.fields.map((f) => f.category)).size} groups. ` + (data.custom ? 'Using your saved mapping.' : 'Showing the default mapping.');
      load.textContent = 'Reload LogTen fields';
      draw();
    } catch (e) { toast(e.message, true); } finally { load.disabled = false; }
  });
  load.click();
}

const sections = { users, aircraft, email, opensky, logten, data, backup, general };
