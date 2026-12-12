import {
  buildLedger, derive, fmtDate, utcToLocal, fmtMoney, fmtTenths, hhmm, nightMinutes, sunTimes, parsePence, parseTenths, sortFlights, span, timeProblem,
} from '/calc.js';
import { openLogten, openSendChoice } from './logten.js';
import {
  $, S, addMonth, iconButton, airfieldCode, airfieldLabel, airfieldName, airfieldPositions, loadAirfields, searchAirfields, api, app, activePlanes, activeUsers, defaultPlaneId, newDefaultPlane, h, isAdmin, monthLabel, monthPopup, monthNow, plane, planeReg, dateTimeBox, pounds, toast, todayISO, twoDecimals, userName,
} from './common.js';

/* Flight log: one month at a time. Standard users see no money at all; admins see everything. */
/* The filters are remembered in this browser. */
const KEY = 'fl.logPeriod';
const saved = (() => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } })();
let month = /^\d{4}-\d{2}$/.test(saved.month) ? saved.month : monthNow();
let showAll = saved.showAll === true; // true: every flight, not just one month
const rememberPeriod = () => { try { localStorage.setItem(KEY, JSON.stringify({ month, showAll, planeFilter, pilotFilter })); } catch { /* storage unavailable */ } };
/* The aircraft last chosen in the flight editor is the default for the next new flight. */
const EDITOR_KEY = 'fl.editorPlane';
const lastEditorPlane = () => { try { return localStorage.getItem(EDITOR_KEY) || ''; } catch { return ''; } };
const rememberEditorPlane = (id) => { try { if (id) localStorage.setItem(EDITOR_KEY, id); } catch { /* storage unavailable */ } };
const periodLabel = () => (showAll ? 'All time' : monthLabel(month));
let planeFilter = typeof saved.planeFilter === 'string' ? saved.planeFilter : '';
let pilotFilter = typeof saved.pilotFilter === 'string' ? saved.pilotFilter : null; // 'me' | 'all' | user id. Admins start on their own flights.

function tile(k, v, n, extra = {}) {
  const t = h('div', 'tile' + (extra.cls ? ' ' + extra.cls : ''), h('span', 'k', k), h('span', 'v', v));
  if (extra.state) t.dataset.state = extra.state;
  if (n) t.append(h('span', 'n', n));
  return t;
}
/** Hours left to the next service on the chosen aircraft (or the one closest to being due). */
function serviceTile() {
  const tachoNow = (id) => {
    const l = sortFlights(S.flights.filter((f) => f.planeId === id && f.tachoEnd != null));
    return l.length ? l[l.length - 1].tachoEnd : null;
  };
  const left = (p) => (p.serviceDueT10 != null && tachoNow(p.id) != null ? p.serviceDueT10 - tachoNow(p.id) : null);
  const pool = planeFilter ? S.planes.filter((p) => p.id === planeFilter) : activePlanes();
  const withData = pool.map((p) => ({ p, left: left(p) })).filter((x) => x.left != null).sort((a, b) => a.left - b.left);
  const title = 'Next service';
  if (!withData.length) return tile(title, '–', pool.length && pool.every((p) => p.serviceDueT10 == null) ? 'No service recorded' : 'Needs a tacho reading');
  const { p, left: l } = withData[0];
  const state = l < 0 ? 'owe' : l <= 50 ? 'warn' : 'ok';
  const t = tile(title, (l < 0 ? '-' : '') + fmtTenths(Math.abs(l)) + ' h', (l < 0 ? 'overdue' : 'to go') + ' · ' + (pool.length > 1 ? p.registration + ' · ' : '') + 'due at ' + fmtTenths(p.serviceDueT10));
  t.classList.add('svc-' + state);
  return t;
}
const dayName = (iso) => new Date(iso + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'long' });

function routeCell(f) {
  const a = airfieldName(f.from), b = airfieldName(f.to);
  const c = h('td', 'route', h('span', 'm', (f.from || '–') + ' → ' + (f.to || '–')));
  if (a || b) c.append(h('span', 's names', (a || '–') + (f.from === f.to ? '' : ' → ' + (b || '–'))));
  return c;
}

function td(cls, main, sub) {
  const c = h('td', cls, h('span', 'm', main));
  if (sub != null) c.append(h('span', 's', sub));
  return c;
}

/** Each pilot has their own running balance across all their flights. */
function adminLedger() {
  const first = S.planes[0];
  const fallback = first ? { ratePence: first.ratePence, landingPence: first.landingPence, home: first.home } : { ratePence: 0, landingPence: 0, home: '' };
  const byPilot = new Map();
  for (const f of S.flights) byPilot.set(f.userId, [...(byPilot.get(f.userId) ?? []), f]);
  const rows = new Map(), outstanding = new Map();
  for (const [uid, list] of byPilot) {
    const l = buildLedger(list, fallback);
    l.rows.forEach((r) => rows.set(r.f.id, r));
    outstanding.set(uid, l.totals.outstandingPence);
  }
  return { rows, outstanding };
}

export async function render(view) {
  await Promise.all([loadAirfields(), loadPassengers()]);
  const admin = isAdmin();
  const fresh = newDefaultPlane('log');
  if (fresh) planeFilter = fresh;
  if (planeFilter && !S.planes.some((p) => p.id === planeFilter)) planeFilter = '';
  if (pilotFilter != null && pilotFilter !== 'me' && pilotFilter !== 'all' && !S.users.some((u) => u.id === pilotFilter)) pilotFilter = null;
  if (pilotFilter == null) pilotFilter = admin ? 'me' : 'all';
  rememberPeriod();
  const ledger = admin ? adminLedger() : null;
  const sentStatus = await api('/api/logten/status').then((r) => r.status).catch(() => ({}));
  const pilotId = pilotFilter === 'me' ? S.me.id : pilotFilter;
  const visible = sortFlights(S.flights.filter((f) =>
    (showAll || f.date.startsWith(month)) && (!planeFilter || f.planeId === planeFilter) && (pilotFilter === 'all' || f.userId === pilotId)));
  const multiPlane = activePlanes().length > 1 || S.planes.length > 1;

  /* header and filters */
  const planeSel = h('select', { class: 'compact', 'aria-label': 'Aircraft', onchange: (e) => { planeFilter = e.target.value; app.rerender(); } },
    h('option', { value: '' }, 'All aircraft'), S.planes.map((p) => h('option', { value: p.id }, p.registration)));
  planeSel.value = planeFilter;
  const pilotSel = h('select', { class: 'compact', 'aria-label': 'Pilot', onchange: (e) => { pilotFilter = e.target.value; app.rerender(); } },
    h('option', { value: 'me' }, 'My flights'), h('option', { value: 'all' }, 'All pilots'),
    S.users.filter((u) => u.id !== S.me.id).map((u) => h('option', { value: u.id }, u.name)));
  pilotSel.value = pilotFilter;
  const monthInput = h('input', { type: 'month', 'aria-label': 'Month', value: month, class: 'compact', style: 'width:auto', onchange: (e) => { if (e.target.value) { month = e.target.value; app.rerender(); } } });

  view.append(h('div', 'wrap',
    h('header', 'page-head logHead',
      h('h1', null, 'Flight log'),
      h('div', 'logActions',
        iconButton('logten', 'Send or export flights', () => openSendChoice(), 'hdr'),
        h('button', { class: 'btn primary', type: 'button', onclick: () => openEditor(null) }, 'Add flight'))),
    h('div', 'bar logBar',
      h('div', 'month-nav',
        !showAll && h('button', { class: 'btn small', type: 'button', 'aria-label': 'Previous month', onclick: () => { month = addMonth(month, -1); app.rerender(); } }, '‹'),
        showAll ? h('span', { class: 'label', 'aria-live': 'polite' }, periodLabel()) : h('button', { class: 'label monthBtn', type: 'button', 'aria-live': 'polite', 'aria-label': 'Choose a month: ' + periodLabel(), onclick: (e) => monthPopup(e.currentTarget, month, (k) => { month = k; app.rerender(); }) }, periodLabel()),
        !showAll && h('button', { class: 'btn small', type: 'button', 'aria-label': 'Next month', onclick: () => { month = addMonth(month, 1); app.rerender(); } }, '›'),
        !showAll && month !== monthNow() && h('button', { class: 'btn small', type: 'button', onclick: () => { month = monthNow(); app.rerender(); } }, 'This month')),
      !showAll && monthInput,
      h('span', 'grow'),
      h('button', { class: 'btn small', type: 'button', 'aria-pressed': String(showAll), onclick: () => { showAll = !showAll; app.rerender(); } }, showAll ? 'By month' : 'All flights'),
      planeSel, pilotSel),
    h('section', { class: 'tiles', id: 'tiles', 'aria-label': 'Summary' }),
    h('section', { class: 'ledger', 'aria-label': 'Flights' },
      h('div', 'scroll', h('table', null, h('thead', { id: 'thead' }), h('tbody', { id: 'rows' }), h('tfoot', { id: 'foot' }))),
      h('div', { id: 'emptyMsg', class: 'empty', hidden: true }))));

  renderTable(visible, ledger, multiPlane, pilotId, sentStatus);
}

function renderTable(visible, ledger, multiPlane, pilotId, sentStatus = {}) {
  const admin = isAdmin();
  const rowsFor = visible.map((f) => ({ f, d: derive(f, plane(f.planeId) ?? { ratePence: 0, landingPence: 0 }), r: ledger?.rows.get(f.id) }));
  const T = { n: rowsFor.length, night: 0, nightKnown: 0, block: 0, air: 0, t10: 0, charge: 0, cost: 0, landing: 0, paid: 0 };
  for (const x of rowsFor) {
    T.block += x.d.block ?? 0; T.air += x.d.air ?? 0; T.t10 += x.d.t10;
    const nt = x.f.kind === 'maintenance' ? null : nightMinutes(x.f, airfieldPositions());
    if (nt != null) { T.night += nt; T.nightKnown++; }
    if (admin && x.r) { T.charge += x.r.d.chargePence; T.cost += x.r.d.costPence; T.landing += x.r.d.landingPence; T.paid += x.r.paidPence; }
  }

  /* tiles */
  const tiles = $('#tiles');
  const service = serviceTile();
  tiles.style.setProperty('--cols', admin ? 7 : 6); // the big tile takes two columns
  if (admin) {
    const out = pilotFilter === 'all' ? [...ledger.outstanding.values()].reduce((a, b) => a + b, 0) : (ledger.outstanding.get(pilotId) ?? 0);
    const who = pilotFilter === 'all' ? 'all pilots' : pilotFilter === 'me' ? 'you' : userName(pilotId);
    tiles.append(
      tile('Outstanding balance', fmtMoney(out), (out > 0 ? 'Still to transfer' : out < 0 ? 'Overpaid' : 'Fully paid up') + ' · ' + who, { cls: 'lead', state: out > 0 ? 'owe' : 'ok' }),
      tile('Charges' + (showAll ? '' : ' this month'), fmtMoney(T.charge), fmtMoney(T.cost) + ' flying + ' + fmtMoney(T.landing) + ' landing'),
      tile('Paid' + (showAll ? '' : ' this month'), fmtMoney(T.paid), T.n + (T.n === 1 ? ' flight' : ' flights')),
      tile('Tacho time', fmtTenths(T.t10) + ' h', showAll ? 'All time' : 'This month'),
      tile('PIC / airborne', hhmm(T.block), hhmm(T.air) + ' airborne · ' + hhmm(T.night) + ' night'), service);
  } else {
    tiles.append(
      tile(showAll ? 'Flights' : 'Flights this month', String(T.n), 'Everyone’s flights, no costs shown', { cls: 'lead', state: 'ok' }),
      tile('Tacho time', fmtTenths(T.t10) + ' h', showAll ? 'All time' : 'This month'),
      tile('PIC time', hhmm(T.block), hhmm(T.night) + ' night'),
      tile('Airborne', hhmm(T.air)), service);
  }

  /* header row */
  const cols = admin
    ? ['Date', 'Pilot', ...(multiPlane ? ['Aircraft'] : []), 'Route', 'Block', 'Airborne', 'Tacho', 'Flight cost', 'Landing', 'Brought fwd', 'Paid', 'Balance', '']
    : ['Date', 'Pilot', ...(multiPlane ? ['Aircraft'] : []), 'Route', 'Block', 'Airborne', 'Tacho', ''];
  const right = new Set(['Block', 'Airborne', 'Tacho', 'Flight cost', 'Landing', 'Brought fwd', 'Paid', 'Balance', '']);
  $('#thead').append(h('tr', null, cols.map((c) => h('th', { class: right.has(c) ? 'r' : '' }, c === '' ? h('span', { class: 'sr', style: 'position:absolute;left:-9999px' }, 'Actions') : c))));

  const body = $('#rows'), foot = $('#foot'), empty = $('#emptyMsg');
  if (!rowsFor.length) {
    empty.hidden = false;
    empty.textContent = showAll ? 'No flights yet.' : 'No flights in ' + monthLabel(month) + '.';
    return;
  }

  for (const x of rowsFor) {
    const f = x.f, d = x.d, tr = h('tr');
    const cells = [
      td('', fmtDate(f.date), dayName(f.date)),
      td('', userName(f.userId), f.kind === 'maintenance' ? 'Maintenance' : f.passengers ? `${1 + f.passengers} on board` : null),
      ...(multiPlane ? [td('', planeReg(f.planeId))] : []),
      routeCell(f),
      td('r', hhmm(d.block), (f.off || '–') + '–' + (f.on || '–') + ' UTC'),
      td('r', hhmm(d.air), (f.takeoff || '–') + '–' + (f.land || '–') + ' UTC'),
      td('r', fmtTenths(d.t10), fmtTenths(f.tachoStart) + ' → ' + fmtTenths(f.tachoEnd)),
    ];
    if (admin && !x.r) {
      cells.push(td('r dim', '–', f.notes || null), td('r dim', '–'), td('r dim', '–'), td('r dim', '–'), td('r dim', '–'));
    } else if (admin) {
      const r = x.r;
      cells.push(
        td('r', fmtMoney(r.d.costPence)),
        td('r' + (r.d.landingPence ? '' : ' dim'), r.d.landingPence ? fmtMoney(r.d.landingPence) : '–', f.landings > 1 ? f.landings + ' landings' : null),
        td('r' + (r.bfPence ? '' : ' dim'), r.bfPence ? fmtMoney(r.bfPence) : '–'),
        td('r', r.paidPence ? fmtMoney(r.paidPence) : '–', r.paidPence && f.paidOn ? fmtDate(f.paidOn) : null));
      const b = h('td', 'r bal' + (r.status === 'owing' ? ' owe' : ''), h('span', 'm', fmtMoney(r.balPence)));
      if (r.carried) b.append(h('span', 's', 'carried fwd'));
      if (r.status !== 'settled') b.append(h('span', 'pill ' + (r.status === 'owing' ? 'owe' : 'credit'), r.status === 'owing' ? 'Owing' : 'Credit'));
      cells.push(b);
    }
    const act = h('td', 'r');
    const route = fmtDate(f.date) + ' from ' + f.from + ' to ' + f.to;
    const buttons = h('div', 'row-actions');
    if (f.userId === S.me.id && f.kind !== 'maintenance') {
      const st = sentStatus[f.id];
      const label = (st === 'sent' ? 'Sent to LogTen. Send or export again: ' : st === 'changed' ? 'Changed since it was sent to LogTen. Send or export again: ' : 'Send or export: ') + route;
      buttons.append(iconButton('logten', label, () => openSendChoice(f.id), st === 'sent' ? 'sent' : st === 'changed' ? 'changed' : ''));
    }
    if (admin || f.userId === S.me.id) buttons.append(iconButton('edit', 'Edit flight on ' + route, () => openEditor(f.id)));
    act.append(buttons);
    cells.push(act);
    tr.append(...cells);
    body.append(tr);
  }

  const blank = (n) => Array.from({ length: n }, () => h('td'));
  const lead = 1 + 1 + (multiPlane ? 1 : 0);
  foot.append(h('tr', null,
    td('', T.n + (T.n === 1 ? ' flight' : ' flights')), ...blank(lead),
    td('r', hhmm(T.block)), td('r', hhmm(T.air)), td('r', fmtTenths(T.t10)),
    ...(admin ? [td('r', fmtMoney(T.cost)), td('r', fmtMoney(T.landing)), h('td'), td('r', fmtMoney(T.paid)), h('td')] : []),
    h('td')));
}

/* ---------- flight editor (markup lives in index.html) ---------- */
let tachoAuto = false; // tacho end was estimated from the block times and not yet typed over
let paidAuto = false; // the amount transferred was filled in by the app and not yet typed over
let editingId = null, confirmDelete = false, editRates = { ratePence: 0, landingPence: 0 }, startTouched = false;

function F() {
  const f = {};
  ['plane', 'user', 'date', 'from', 'to', 'off', 'on', 'takeoff', 'land', 'start', 'end', 'landings', 'paidOn', 'paid', 'rate', 'landingFee', 'kind', 'notes', 'dayTo', 'dayLd', 'nightTo', 'nightLd'].forEach((k) => { f[k] = $('#f-' + k); });
  return f;
}

/** Passengers on board besides the pilot (PIC), and the names of passengers 1, 2 and 3. */
let passengers = 0;
let crewNames = ['', '', ''];
let picName = ''; // the PIC's name when edited away from the account name
let extraPax = 0; // passengers on an older flight without a name; the count is these plus the named ones
const named = () => crewNames.filter((n) => n.trim()).length;
function renderCrew() {
  const list = $('#f-crewList');
  const pilot = isAdmin() ? userName($('#f-user').value) : S.me.name;
  list.replaceChildren(
    h('div', 'crewRow picRow', h('span', 'crewTag pic', 'PIC'),
      h('input', { id: 'f-pic', type: 'text', maxlength: '60', value: picName || pilot || '', placeholder: 'Pilot in command', 'aria-label': 'Person 1, pilot in command (PIC)', autocomplete: 'off',
        oninput: (e) => { picName = e.target.value.trim() === (pilot || '') ? '' : e.target.value; } })),
    h('div', 'crewRow', h('label', { class: 'paxLabel', for: 'f-passengers' }, 'Passengers'), paxInput(), h('label', { class: 'paxLabel', for: 'f-capacity' }, 'Flight type'), capacitySelect()),
    ...[1, 2, 3].map((n, i) => {
      const input = h('input', {
        type: 'text', maxlength: '60', placeholder: `Passenger ${n} name`, 'aria-label': `Passenger ${n}`, autocomplete: 'off', value: crewNames[i] ?? '',
        oninput: (e) => { crewNames[i] = e.target.value; syncPassengers(); },
      });
      const clear = h('button', { type: 'button', class: 'paxClear', 'aria-label': `Clear passenger ${n}`, title: 'Clear name',
        onclick: () => { input.value = ''; crewNames[i] = ''; syncPassengers(); input.focus(); } }, '×'); // shown by CSS whenever the box has text, however the name got there
      const row = h('div', 'crewRow', h('span', 'crewTag', 'P' + n), h('div', { class: 'field paxField' }, input, clear));
      pickPassenger(input, i);
      return row;
    }));
  countCrew();
}

/** Remembered passengers: the names this person has entered before. */
let savedPax = [];
export async function loadPassengers() { try { savedPax = (await api('/api/passengers')).passengers; } catch { /* suggestions are optional */ } }
/** Suggestions under a passenger box. Each has a x to take the name off the saved list. */
function pickPassenger(input, slot) {
  const list = h('ul', { class: 'ac', role: 'listbox', hidden: true });
  input.parentElement.append(list);
  const hide = () => { list.hidden = true; };
  const choose = (name) => { input.value = name; crewNames[slot] = name; syncPassengers(); hide(); };
  const show = () => {
    const q = input.value.trim().toLowerCase();
    const used = new Set(crewNames.map((n, i) => (i === slot ? '' : n.trim().toLowerCase())));
    const items = savedPax.filter((n) => !used.has(n.toLowerCase()) && n.toLowerCase() !== q && (!q || n.toLowerCase().includes(q))).slice(0, 8);
    if (!items.length) { hide(); return; }
    list.replaceChildren(...items.map((name) => {
      const li = h('li', { role: 'option', class: 'paxItem' }, h('span', null, name),
        h('button', { type: 'button', class: 'paxDel', 'aria-label': 'Remove ' + name + ' from the saved list', title: 'Remove from saved list' }, '×'));
      li.addEventListener('mousedown', (e) => { e.preventDefault(); if (!e.target.closest('.paxDel')) choose(name); });
      li.querySelector('.paxDel').addEventListener('click', async (e) => {
        e.preventDefault(); e.stopPropagation();
        try { savedPax = (await api('/api/passengers', 'DELETE', { name })).passengers; toast(name + ' removed from the saved list.'); } catch (err) { toast(err.message, true); }
        show();
      });
      return li;
    }));
    list.hidden = false;
  };
  input.addEventListener('focus', show);
  input.addEventListener('input', show);
  input.addEventListener('blur', () => setTimeout(hide, 150));
  input.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !list.hidden) { e.preventDefault(); e.stopPropagation(); hide(); } });
}
/** A passenger with a name is a passenger: raise the count to match. */
function syncPassengers() {
  passengers = Math.min(20, extraPax + named());
  const i = $('#f-passengers'); if (i) i.value = String(passengers);
  countCrew();
}
const CAPACITIES = { pic: 'PIC', dualReceived: 'Dual received', dualGiven: 'Dual given (instructing)', sic: 'SIC', p1us: 'PIC under supervision' };
let capacity = 'pic';
function capacitySelect() {
  const s = h('select', { id: 'f-capacity', class: 'capSel', 'aria-label': 'Flight type: what you are flying as', onchange: (e) => { capacity = e.target.value; updatePreview(); } },
    ...Object.entries(CAPACITIES).map(([k, v]) => h('option', { value: k }, v)));
  s.value = capacity;
  return s;
}
function paxInput() {
  const i = h('input', { id: 'f-passengers', type: 'number', min: '0', max: '20', step: '1', value: String(passengers), class: 'pax', readonly: true, tabindex: '-1', 'aria-label': 'Number of passengers, counted from the names' });
  return i;
}
const countCrew = () => { const n = 1 + passengers; $('#f-onboard').textContent = n + (n === 1 ? ' person' : ' people'); };

/** The latest tacho reading on an aircraft, whoever flew it. */
/** Defaults for a new flight, in UTC: off blocks an hour ago, on blocks now, take off +10 min and landing -10 min. */
function defaultTimes() {
  const p2 = (n) => String(n).padStart(2, '0');
  const at = (d) => `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`;
  const on = new Date(); on.setSeconds(0, 0);
  const off = new Date(on.getTime() - 3600000);
  return {
    date: `${off.getUTCFullYear()}-${p2(off.getUTCMonth() + 1)}-${p2(off.getUTCDate())}`, // the UTC date, which is yesterday when it is under an hour past midnight
    off: at(off), on: at(on),
    takeoff: at(new Date(off.getTime() + 600000)), land: at(new Date(on.getTime() - 600000)),
  };
}

function lastTacho(planeId) {
  const list = sortFlights(S.flights.filter((f) => f.planeId === planeId && f.tachoEnd != null));
  return list.length ? list[list.length - 1].tachoEnd : null;
}

const tenthsStr = (t) => (t == null ? '' : (t / 10).toFixed(1));

const count = (v) => Math.max(0, Math.min(20, Math.round(Number(v) || 0)));
function readForm(f) {
  const admin = isAdmin();
  const out = {
    planeId: f.plane.value, date: f.date.value, from: airfieldCode(f.from.value), to: airfieldCode(f.to.value),
    off: f.off.value, on: f.on.value, takeoff: f.takeoff.value, land: f.land.value,
    tachoStart: parseTenths(f.start.value), tachoEnd: parseTenths(f.end.value),
    passengers, capacity, crew: [...crewNames.map((n) => n.trim()), picName.trim()],
    dayTakeoffs: count(f.dayTo.value), dayLandings: count(f.dayLd.value), nightTakeoffs: count(f.nightTo.value), nightLandings: count(f.nightLd.value),
  };
  if (admin) {
    Object.assign(out, {
      userId: f.user.value, kind: f.kind.value, notes: f.notes.value.trim(), landings: Math.max(0, Math.min(20, Math.round(Number(f.landings.value) || 0))), paidOn: f.paidOn.value, paidPence: parsePence(f.paid.value),
      ratePence: parsePence(f.rate.value) ?? editRates.ratePence, landingPence: parsePence(f.landingFee.value) ?? editRates.landingPence,
    });
  }
  return out;
}

/** Time problems, ignoring a saved flight's times when they have not been touched. */
function timesBad(v) {

  const old = editingId ? S.flights.find((x) => x.id === editingId) : null;
  if (old && old.off === v.off && old.on === v.on && old.takeoff === v.takeoff && old.land === v.land) return '';
  return timeProblem(v);
}

function validate(v) {
  if (!v.date) return 'Enter the flight date.';
  if (!v.planeId) return 'Choose an aircraft.';
  if (!v.from || !v.to) return 'Enter both airfields.';
  if (!/^[A-Z]{4}$/.test(v.from) || !/^[A-Z]{4}$/.test(v.to)) return 'Choose each airfield from the list, or enter its 4-letter ICAO code.';
  const bad = timesBad(v);
  if (bad) return bad;
  if (v.tachoStart == null || v.tachoEnd == null) return 'Enter the tacho start and end readings.';
  if (v.tachoEnd < v.tachoStart) return 'Tacho end is lower than tacho start.';
  if (v.paidPence != null && v.paidPence < 0) return 'Amount transferred must be zero or more.';
  return '';
}

/** Under each UTC time, the same moment on UK clocks. */
function localHints(f, date) {
  for (const k of ['off', 'on', 'takeoff', 'land']) {
    const el = $('#f-' + k + '-local'), t = f[k].value.trim();
    if (!el) continue;
    if (!date || !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) { el.textContent = ''; continue; }
    const l = utcToLocal(date, t);
    el.textContent = `Local ${l.time} ${l.zone}` + (l.dayShift > 0 ? ' (next day)' : l.dayShift < 0 ? ' (previous day)' : '');
  }
}

const SUN_UP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 18h18"/><path d="M7 18a5 5 0 0 1 10 0"/><path d="M12 5v4"/><path d="M9.5 6.5L12 4l2.5 2.5"/></svg>';
const SUN_DOWN = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 18h18"/><path d="M7 18a5 5 0 0 1 10 0"/><path d="M12 4v4"/><path d="M9.5 6L12 8.5 14.5 6"/></svg>';
/** Sunrise and sunset (UTC) at the destination on the flight date, next to the Times heading. */
function sunLine(v) {
  const el = $('#f-sun'), at = airfieldPositions()[String(v.to || '').toUpperCase()];
  const s = at && v.date ? sunTimes(v.date, at[0], at[1]) : null;
  if (!s || typeof s === 'string') { el.replaceChildren(); el.title = ''; return; }
  const t = (m) => hhmm(((Math.round(m) % 1440) + 1440) % 1440);
  const icon = (svg, label, m) => { const i = h('span', { class: 'sunIcon', title: label }); i.innerHTML = svg; return h('span', { class: 'sunItem' }, i, label + ' ', h('b', null, t(m))); };
  el.title = 'At ' + v.to + ' on ' + fmtDate(v.date) + ', UTC. Night starts 30 minutes after sunset.';
  el.replaceChildren(icon(SUN_UP, 'Sunrise', s.rise), icon(SUN_DOWN, 'Sunset', s.set));
}
function updatePreview() {
  const f = F(), v = readForm(f), p = $('#preview');
  localHints(f, v.date);
  sunLine(v);
  $('#f-dayname').textContent = v.date ? dayName(v.date) : '';
  p.replaceChildren();
  const item = (label, val) => p.append(h('div', 'pv', h('span', null, label), h('b', null, val)));
  const d = derive({ ...v, landings: v.landings ?? 0 }, { ratePence: v.ratePence ?? 0, landingPence: v.landingPence ?? 0 });
  if (v.kind !== 'maintenance') {
    item(CAPACITIES[capacity] || 'PIC', hhmm(d.block)); // the pilot flies the whole block time
    const nt = nightMinutes(v, airfieldPositions());
    item('Day', nt == null || d.block == null ? '–' : hhmm(Math.max(0, d.block - nt))); // PIC minus night
    item('Night', nt == null ? 'unknown airfield' : hhmm(nt));
  }
  item('Airborne', hhmm(d.air));
  item('Tacho', fmtTenths(d.t10) + ' h');
  if (isAdmin()) {
    $('#f-total').value = (d.chargePence / 100).toFixed(2);
    $('#f-cost').value = (d.costPence / 100).toFixed(2);
    $('#f-landingCharge').value = (d.landingPence / 100).toFixed(2);
  }
  $('#err').textContent = timesBad(v) || (v.tachoStart != null && v.tachoEnd != null && v.tachoEnd < v.tachoStart ? validate(v) : '');
}

/** A maintenance flight is never charged: hide the money fields and say so. */
function applyKind() {
  const maintenance = $('#f-kind').value === 'maintenance';
  const admin = isAdmin();
  document.querySelectorAll('#dlg .chargeOnly').forEach((e) => { e.hidden = !admin || maintenance; });
  $('#pilotLabel').textContent = maintenance ? 'Pilot / engineer' : 'Pilot';
  if (!editingId) $('#dlgTitle').textContent = maintenance ? 'Add maintenance flight' : 'Add flight';
}

function landingsLabel() {
  const pl = plane($('#f-plane').value);
  $('#f-landingsLabel').textContent = 'Landings at ' + (pl?.home || 'the home airfield');
}

function applyPlane(f, isNew) {
  landingsLabel();
  const pl = plane(f.plane.value);
  if (!pl) return;
  if (isNew) {
    if (isAdmin()) {
      f.rate.value = pounds(pl.ratePence); f.landingFee.value = pounds(pl.landingPence);
      editRates = { ratePence: pl.ratePence, landingPence: pl.landingPence };
    }
    if (!startTouched) f.start.value = tenthsStr(lastTacho(pl.id));
    f.from.value = f.from.value || airfieldLabel(pl.home);
  }
}

export function openEditor(id, preset = null) {
  loadPassengers(); // refreshed in the background; the suggestions read it when a box is used
  const f = F(), admin = isAdmin();
  editingId = id; confirmDelete = false; paidAuto = false; tachoAuto = false; startTouched = !!id;
  const old = id ? S.flights.find((x) => x.id === id) : null;
  if (id && !old) return;
  document.querySelectorAll('.adminOnly').forEach((e) => { e.hidden = !admin; });
  $('#pilotField').hidden = !admin;
  $('#dlgTitle').textContent = id ? 'Edit flight' : 'Add flight';
  $('#delBtn').hidden = !id; $('#delBtn').textContent = 'Delete flight';
  $('#err').textContent = '';

  // Bookable aircraft, plus (for an admin) the one this flight is already on, or the one Missing flights chose.
  const keep = admin ? old?.planeId ?? preset?.planeId : null;
  const choices = [...activePlanes(), ...S.planes.filter((p) => p.id === keep && !activePlanes().includes(p))];
  f.plane.replaceChildren(...choices.map((p) => h('option', { value: p.id }, p.registration + (p.description ? ' – ' + p.description : ''))));
  f.user.replaceChildren(...(admin ? S.users.filter((u) => u.status === 'active' || u.id === old?.userId) : []).map((u) => h('option', { value: u.id }, u.name)));
  f.plane.disabled = !admin && !!id;

  const pid = old?.planeId ?? preset?.planeId ?? (activePlanes().some((p) => p.id === lastEditorPlane()) ? lastEditorPlane() : (defaultPlaneId() || planeFilter));
  f.plane.value = (S.planes.some((p) => p.id === pid) && pid) || activePlanes()[0]?.id || '';
  if (admin) f.user.value = old?.userId ?? S.me.id;
  const pl = plane(f.plane.value);

  const def = old ? null : defaultTimes();
  f.date.value = old?.date ?? def.date;
  f.from.value = airfieldLabel(old?.from ?? pl?.home ?? '');
  f.to.value = airfieldLabel(old?.to ?? pl?.home ?? '');
  f.off.value = old ? old.off ?? '' : def.off; f.on.value = old ? old.on ?? '' : def.on;
  f.takeoff.value = old ? old.takeoff ?? '' : def.takeoff; f.land.value = old ? old.land ?? '' : def.land;
  f.start.value = old ? tenthsStr(old.tachoStart) : tenthsStr(lastTacho(f.plane.value));
  f.end.value = old ? tenthsStr(old.tachoEnd) : '';
  if (preset) { // e.g. filling a tacho gap (readings known, times not) or a flight OpenSky saw (times and airfields known)
    if (preset.date) f.date.value = preset.date;
    if (preset.tachoStart != null) { f.start.value = tenthsStr(preset.tachoStart); startTouched = true; }
    if (preset.tachoEnd != null) f.end.value = tenthsStr(preset.tachoEnd);
    if (preset.from) f.from.value = airfieldLabel(preset.from);
    if (preset.to) f.to.value = airfieldLabel(preset.to);
    f.off.value = preset.off ?? ''; f.on.value = preset.on ?? '';
    f.takeoff.value = preset.takeoff ?? ''; f.land.value = preset.land ?? '';
  }
  f.kind.value = old?.kind ?? preset?.kind ?? 'flight';
  f.notes.value = old?.notes ?? preset?.notes ?? '';
  passengers = old?.passengers ?? preset?.passengers ?? 0;
  capacity = old?.capacity in CAPACITIES ? old.capacity : 'pic';
  crewNames = [0, 1, 2].map((i) => old?.crew?.[i] ?? '');
  picName = old?.crew?.[3] ?? '';
  extraPax = Math.max(0, passengers - named()); // an older flight's unnamed passengers stay counted
  f.dayTo.value = String(old?.dayTakeoffs ?? 1); f.dayLd.value = String(old?.dayLandings ?? 1); // a new flight starts with one of each by day
  f.nightTo.value = String(old?.nightTakeoffs ?? 0); f.nightLd.value = String(old?.nightLandings ?? 0);
  renderCrew();
  if (admin) {
    editRates = { ratePence: old?.ratePence ?? pl?.ratePence ?? 0, landingPence: old?.landingPence ?? pl?.landingPence ?? 0 };
    f.rate.value = pounds(editRates.ratePence); f.landingFee.value = pounds(editRates.landingPence);
    f.landings.value = String(old ? old.landings : 1); // a new flight starts with one landing
    f.paidOn.value = old?.paidOn ?? ''; f.paid.value = old?.paidPence == null ? '' : (old.paidPence / 100).toFixed(2);
  }
  landingsLabel();
  applyKind();
  if (!old && preset?.tachoEnd == null) { tachoAuto = true; refreshTacho(); }
  updatePreview();
  $('#dlg').showModal();
  $('#dlgTitle').focus({ preventScroll: true }); // nothing in the form takes the focus on opening (it would open the aircraft list on a phone)
}

/** Suggestions under an airfield input: type 2+ letters of the ICAO code or the name. */
function pickAirfield(input) {
  const field = input.closest('.field');
  const list = h('ul', { class: 'ac', role: 'listbox', hidden: true });
  field.append(list);
  let items = [], active = -1;
  const hide = () => { list.hidden = true; active = -1; };
  const mark = () => [...list.children].forEach((li, i) => li.classList.toggle('on', i === active));
  const choose = (i) => {
    const it = items[i];
    if (!it) return;
    input.value = airfieldLabel(it.code); hide();
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const show = () => {
    items = searchAirfields(input.value);
    const typed = input.value.trim().toUpperCase();
    if (!items.length || (items.length === 1 && items[0].code === typed) || items[0]?.code === typed && /^[A-Z]{4}$/.test(typed)) { hide(); return; }
    list.replaceChildren(...items.map((it, i) => {
      const li = h('li', { role: 'option' }, h('b', null, it.code), ' ', it.name);
      li.addEventListener('mousedown', (e) => { e.preventDefault(); choose(i); });
      return li;
    }));
    active = -1; list.hidden = false;
  };
  input.addEventListener('input', (e) => {
    const typed = input.value.trim();
    // A complete, known code typed in fills the full entry straight away (not when deleting, so it can still be edited down).
    if (String(e.inputType || '').startsWith('insert') && /^[A-Za-z]{4}$/.test(typed) && airfieldName(typed)) { input.value = airfieldLabel(typed); hide(); return; }
    show();
  });
  input.addEventListener('focus', () => input.select());
  input.addEventListener('blur', () => {
    hide();
    const code = airfieldCode(input.value);
    if (/^[A-Z]{4}$/.test(code) && airfieldName(code) && input.value.trim().toUpperCase() === code) input.value = airfieldLabel(code); // typed a bare code: show the full entry
  });
  input.addEventListener('keydown', (e) => {
    if (list.hidden) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); active = (active + 1) % items.length; mark(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); active = (active - 1 + items.length) % items.length; mark(); }
    else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); choose(active); }
    else if (e.key === 'Escape') { e.preventDefault(); hide(); }
  });
}

/** Total due for the flight in the editor: the pilot's brought-forward balance plus this flight's charge. */
function suggestedPayment() {
  const v = readForm(F());
  const first = S.planes[0];
  const fallback = first ? { ratePence: first.ratePence, landingPence: first.landingPence, home: first.home } : { ratePence: 0, landingPence: 0, home: '' };
  const draftId = editingId ?? '__draft';
  const others = S.flights.filter((x) => x.userId === v.userId && x.id !== editingId);
  const draft = { ...v, id: draftId, paidPence: null, landings: v.landings ?? 0 };
  const row = buildLedger([...others, draft], fallback).rows.find((r) => r.f.id === draftId);
  return row ? row.totalPence : 0;
}

/** How many tacho hours this aircraft has run per block hour, from its past flights (1 when there is too little history). */
function tachoRatio(planeId) {
  let t10 = 0, blockMin = 0, n = 0;
  for (const x of S.flights) {
    if (x.planeId !== planeId || x.tachoStart == null || x.tachoEnd == null) continue;
    const b = span(x.off, x.on);
    if (!b) continue;
    t10 += x.tachoEnd - x.tachoStart; blockMin += b; n++;
  }
  if (n < 3 || !blockMin) return 1;
  return Math.min(1.5, Math.max(0.5, t10 / (blockMin / 6)));
}

/** While the tacho end is still an estimate, work it out from the tacho start and the block time. */
function refreshTacho() {
  const f = F(), hint = $('#f-endhint');
  if (!tachoAuto) return;
  const start = parseTenths(f.start.value), blk = f.off.value && f.on.value ? span(f.off.value, f.on.value) : null;
  if (start == null || !blk) { f.end.value = ''; hint.textContent = ''; return; }
  const t10 = Math.max(0, Math.round((blk / 6) * tachoRatio(f.plane.value)));
  f.end.value = tenthsStr(start + t10);
  hint.textContent = 'Est. from the block time';
}

/** While the amount transferred is still the app's suggestion, keep it in step with the flight being edited. */
function refreshSuggestion() {
  const f = F();
  if (!paidAuto || !f.paidOn.value) return;
  const due = suggestedPayment();
  f.paid.value = due > 0 ? (due / 100).toFixed(2) : '';
}

export function wireEditor() {
  $('#f-user').addEventListener('change', renderCrew);
  // The same date and time pickers as the booking dialog, in every browser.
  dateTimeBox($('#f-date'), { mode: 'date', clearable: false });
  dateTimeBox($('#f-paidOn'), { mode: 'date' });
  for (const k of ['off', 'on', 'takeoff', 'land']) dateTimeBox($('#f-' + k), { mode: 'time' });
  ['#f-rate', '#f-landingFee', '#f-paid'].forEach((id) => twoDecimals($(id)));
  // Entering a paid date with no amount yet suggests the amount that clears what is due.
  $('#f-paidOn').addEventListener('change', () => {
    const f = F();
    if (!f.paidOn.value || f.paid.value.trim() !== '') return;
    const due = suggestedPayment();
    if (due > 0) { f.paid.value = (due / 100).toFixed(2); paidAuto = true; updatePreview(); }
  });
  pickAirfield($('#f-from'));
  pickAirfield($('#f-to'));
  const dlg = $('#dlg');
  $('#cancelBtn').addEventListener('click', () => dlg.close());
  $('#form').addEventListener('input', (e) => {
    const f = F();
    if (e.target === f.start) startTouched = true;
    if (e.target === f.paid) paidAuto = false; // typed over: leave it alone from now on
    if (e.target === f.end) { tachoAuto = false; $('#f-endhint').textContent = ''; }
    else refreshTacho();
    if (e.target !== f.paid) refreshSuggestion();
    updatePreview();
  });
  $('#f-kind').addEventListener('change', () => { applyKind(); updatePreview(); });
  $('#f-plane').addEventListener('change', () => { if (!editingId) { rememberEditorPlane($('#f-plane').value); applyPlane(F(), true); refreshTacho(); refreshSuggestion(); updatePreview(); } });
  $('#form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = readForm(F()), msg = validate(v);
    if (msg) { $('#err').textContent = msg; return; }
    try {
      await (editingId ? api('/api/flights/' + editingId, 'PUT', v) : api('/api/flights', 'POST', v));
      if (!editingId) rememberEditorPlane(v.planeId);
      dlg.close();
      toast('Flight saved.');
      await app.rerender();
    } catch (err) { $('#err').textContent = err.message; }
  });
  $('#delBtn').addEventListener('click', async function () {
    if (!confirmDelete) { confirmDelete = true; this.textContent = 'Confirm delete'; return; }
    try { await api('/api/flights/' + editingId, 'DELETE'); dlg.close(); toast('Flight deleted.'); await app.rerender(); }
    catch (err) { $('#err').textContent = err.message; }
  });
}
wireEditor();
