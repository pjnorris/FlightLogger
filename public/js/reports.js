import { fmtDate, fmtMoney, fmtTenths, hhmm } from '/calc.js';
import { api, app, h } from './common.js';

const PERIODS = [['30', 'Last 30 days'], ['90', 'Last 90 days'], ['365', 'Last 12 months'], ['all', 'All time']];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
let period = '365';
let sortKey = 't10';

const tile = (k, v, n) => h('div', 'tile', h('span', 'k', k), h('span', 'v', v), n && h('span', 'n', n));
const day = (iso) => (iso ? fmtDate(iso) : '–');
const stamp = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : 'Never');
const monthName = (m) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(2, 4)}`;

const COLUMNS = [
  ['name', 'Person', (u) => u.name, null],
  ['status', 'Status', (u) => u.status, null],
  ['lastLogin', 'Last sign in', (u) => u.lastLogin ?? '', null],
  ['flights', 'Flights', (u) => u.flights, 'r'],
  ['t10', 'Tacho h', (u) => u.t10, 'r'],
  ['block', 'Block', (u) => u.block, 'r'],
  ['air', 'Airborne', (u) => u.air, 'r'],
  ['landings', 'Landings', (u) => u.landings, 'r'],
  ['passengers', 'Pax', (u) => u.passengers, 'r'],
  ['chargePence', 'Charges', (u) => u.chargePence, 'r'],
  ['paidPence', 'Paid', (u) => u.paidPence, 'r'],
  ['outstandingPence', 'Outstanding', (u) => u.outstandingPence, 'r'],
  ['lastFlight', 'Last flight', (u) => u.lastFlight, null],
  ['bookings', 'Bookings', (u) => u.bookings, 'r'],
  ['upcomingBookings', 'Upcoming', (u) => u.upcomingBookings, 'r'],
  ['instructed', 'Instructed', (u) => u.instructed, 'r'],
  ['feedback', 'Feedback', (u) => u.feedback, 'r'],
];

function cellFor(key, u) {
  switch (key) {
    case 'name': return h('td', null, h('span', 'm', u.name), h('span', 's', u.email + (u.role === 'admin' ? ' · admin' : '') + (u.instructor ? ' · instructor' : '')));
    case 'status': return h('td', null, h('span', { class: 'pill ' + (u.status === 'active' ? 'ok' : u.status === 'disabled' ? 'owe' : 'credit') }, u.status));
    case 'lastLogin': return h('td', null, stamp(u.lastLogin));
    case 't10': return h('td', 'r', fmtTenths(u.t10));
    case 'block': return h('td', 'r', hhmm(u.block));
    case 'air': return h('td', 'r', hhmm(u.air));
    case 'chargePence': case 'paidPence': return h('td', 'r', fmtMoney(u[key]));
    case 'outstandingPence': return h('td', { class: 'r' + (u.outstandingPence > 0 ? ' bal owe' : '') }, fmtMoney(u.outstandingPence));
    case 'lastFlight': return h('td', null, day(u.lastFlight));
    default: return h('td', 'r', u[key]);
  }
}

/** Reports for administrators: who the people are, how they use the aircraft, and what they owe. */
export async function render(view) {
  const { report: r } = await api('/api/admin/reports/users?period=' + period);
  const P = r.people, A = r.activity;
  const maxT = Math.max(1, ...r.months.map((m) => m.t10));

  const sorted = r.users.slice().sort((a, b) => {
    const col = COLUMNS.find((c) => c[0] === sortKey);
    const va = col[2](a), vb = col[2](b);
    return typeof va === 'number' ? vb - va : String(va).localeCompare(String(vb));
  });

  const periodSel = h('select', { class: 'compact', 'aria-label': 'Period', onchange: (e) => { period = e.target.value; app.rerender(); } },
    PERIODS.map(([v, l]) => h('option', { value: v, selected: v === period }, l)));

  view.append(h('div', 'wrap',
    h('header', 'page-head', h('h1', null, 'Reports'),
      h('div', 'bar', periodSel,
        h('a', { class: 'btn', href: '/api/admin/reports/users.csv?period=' + period + '&_=' + Date.now(), download: '' }, 'Export CSV'))),

    h('section', 'panel', h('h2', null, 'People'),
      h('div', { class: 'tiles', style: '--cols:4' },
        tile('Registered people', P.total, `${P.active} active · ${P.invited} invited · ${P.disabled} disabled`),
        tile('Administrators', P.admins),
        tile('Instructors', P.instructors),
        tile('Signed in, last 30 days', P.signedInRecently, `${P.neverSignedIn} active ${P.neverSignedIn === 1 ? 'person has' : 'people have'} never signed in`))),

    h('section', 'panel', h('h2', null, 'Flying · ' + r.periodLabel),
      h('div', { class: 'tiles', style: '--cols:6' },
        tile('Flights', A.flights, `${A.flyingPilots} ${A.flyingPilots === 1 ? 'pilot' : 'pilots'} flew`),
        tile('Tacho time', fmtTenths(A.t10) + ' h', A.flyingPilots ? fmtTenths(A.avgT10PerPilot) + ' h per pilot' : ''),
        tile('Block / airborne', hhmm(A.block), hhmm(A.air) + ' airborne'),
        tile('Landings', A.landings, `${A.passengers} passenger${A.passengers === 1 ? '' : 's'} carried`),
        tile('Charges', fmtMoney(A.chargePence), `${fmtMoney(A.paidPence)} paid`),
        tile('Bookings', A.bookings, `${A.upcomingBookings} upcoming`))),

    r.months.length > 0 && h('section', 'panel', h('h2', null, 'Tacho hours by month'),
      h('div', 'bars', r.months.map((m) => h('div', 'bar-row',
        h('span', 'bar-label', monthName(m.month)),
        h('span', 'bar-track', h('span', { class: 'bar-fill', style: `width:${Math.max(2, Math.round((m.t10 / maxT) * 100))}%` })),
        h('span', 'bar-value', `${fmtTenths(m.t10)} h · ${m.flights} ${m.flights === 1 ? 'flight' : 'flights'} · ${m.pilots} ${m.pilots === 1 ? 'pilot' : 'pilots'}`))))),

    h('section', 'panel', h('h2', null, 'Needs attention'),
      h('div', 'two-col',
        h('div', null, h('h3', 'sub', 'Owing money'),
          r.owing.length
            ? h('table', null, h('tbody', null, r.owing.map((o) => h('tr', null, h('td', null, o.name), h('td', 'r bal owe', fmtMoney(o.pence))))))
            : h('p', 'note', 'Nobody owes anything.')),
        h('div', null, h('h3', 'sub', 'Active, but no flight in 90 days'),
          r.dormant.length
            ? h('table', null, h('tbody', null, r.dormant.map((o) => h('tr', null, h('td', null, o.name), h('td', 'r', o.lastFlight ? 'Last flew ' + day(o.lastFlight) : 'Never flown')))))
            : h('p', 'note', 'Everyone active has flown recently.')))),

    h('section', 'panel', h('h2', null, 'Every person · ' + r.periodLabel),
      h('p', 'note', 'Click a heading to sort. Outstanding here is charges less payments for flights in the period; the list above shows each person\'s balance over all time.'),
      h('div', 'scroll',
        h('table', null,
          h('thead', null, h('tr', null, COLUMNS.map(([k, label, , cls]) => h('th', { class: cls ?? '', 'aria-sort': k === sortKey ? 'descending' : null },
            h('button', { type: 'button', class: 'th-btn', onclick: () => { sortKey = k; app.rerender(); } }, label))))),
          h('tbody', null, sorted.map((u) => h('tr', null, COLUMNS.map(([k]) => cellFor(k, u))))))))));
}
