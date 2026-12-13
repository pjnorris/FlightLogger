import { defectBanners } from './notices.js';
import { sortFlights } from '/calc.js';
import { dayLine } from './dayline.js';
import {
  allDayToggle, isPhone, S, addMonth, api, app, activePlanes, activeUsers, defaultPlaneId, newDefaultPlane, cancelAction, confirmDialog, fmtDateTime, form, h, isAdmin, modal, monthLabel, monthPopup, monthNow,
  optionsOf, planeReg, plane, todayISO, toast, userName, bookingClosed, flyablePlanes,
} from './common.js';

/* The month and aircraft are remembered in this browser. */
const KEY = 'fl.calendar';
const saved = (() => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } })();
let month = /^\d{4}-\d{2}$/.test(saved.month) ? saved.month : monthNow();
let listMode = saved.list === true;
let listWhen = 'upcoming';
let selected = ''; // phone: the day shown under the month
let planeId = typeof saved.planeId === 'string' ? saved.planeId : '';
let pilotFilter = typeof saved.pilot === 'string' ? saved.pilot : 'all'; // 'all' | 'me' | a user id
const remember = () => { try { localStorage.setItem(KEY, JSON.stringify({ month, planeId, list: listMode, pilot: pilotFilter })); } catch { /* storage unavailable */ } };

const p2 = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const DOW = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

function gridDays() {
  const [y, m] = month.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const lead = (first.getDay() + 6) % 7; // Monday first
  const start = new Date(y, m - 1, 1 - lead);
  const count = Math.ceil((lead + new Date(y, m, 0).getDate()) / 7) * 7;
  return Array.from({ length: count }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
}

/** Maintenance items on this aircraft that are overdue or close. */
/** Pilot filter for the calendar and its list. */
function pilotSelect() {
  const sel = h('select', { class: 'compact', 'aria-label': 'Pilot', onchange: (e) => { pilotFilter = e.target.value; remember(); app.rerender(); } },
    h('option', { value: 'all' }, 'All pilots'), h('option', { value: 'me' }, 'My bookings'),
    S.users.filter((u) => u.id !== S.me.id).map((u) => h('option', { value: u.id }, u.name)));
  sel.value = pilotFilter;
  return sel;
}

function maintenanceWarnings(pid) {
  const flights = sortFlights(S.flights.filter((f) => f.planeId === pid && f.tachoEnd != null));
  const tacho = flights.length ? flights[flights.length - 1].tachoEnd : null;
  const soon = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const out = [];
  for (const m of S.maintenance.filter((x) => x.planeId === pid && !x.doneAt)) {
    if (m.dueDate && m.dueDate < todayISO()) out.push({ bad: true, text: `${m.title} was due on ${m.dueDate.split('-').reverse().join('/')}.` });
    else if (m.dueDate && m.dueDate <= soon) out.push({ bad: false, text: `${m.title} is due on ${m.dueDate.split('-').reverse().join('/')}.` });
    if (m.dueTachoT10 != null && tacho != null) {
      const left = m.dueTachoT10 - tacho;
      if (left <= 0) out.push({ bad: true, text: `${m.title} was due at tacho ${(m.dueTachoT10 / 10).toFixed(1)}.` });
      else if (left <= 100) out.push({ bad: false, text: `${m.title} is due at tacho ${(m.dueTachoT10 / 10).toFixed(1)}, ${(left / 10).toFixed(1)} h to go.` });
    }
  }
  return out;
}

/** "Book the aircraft", or, when every aircraft is unserviceable, a disabled button saying why (for everyone, administrators included). */
export function bookButton(date = todayISO()) {
  const closed = bookingClosed();
  if (!closed) return h('button', { class: 'btn primary', type: 'button', onclick: () => openBooking(null, date) }, 'Book the aircraft');
  return h('button', { class: 'btn primary', type: 'button', disabled: true, title: closed, 'aria-label': 'Book the aircraft (closed: ' + closed + ')' }, 'Booking closed');
}
/** Whether a click on a day may open a new booking (not when every aircraft is unserviceable). */
const canStartBooking = () => !bookingClosed();

export async function render(view) {
  const planes = activePlanes();
  const fresh = newDefaultPlane('calendar');
  if (fresh) planeId = fresh;
  if (!planes.some((p) => p.id === planeId)) planeId = defaultPlaneId() || planes[0]?.id || '';
  remember();
  if (!planeId) {
    view.append(h('div', 'wrap', h('h1', null, 'Calendar'), h('p', { class: 'muted' }, isAdmin() ? 'Add an aircraft under Settings first.' : 'No aircraft are set up yet.')));
    return;
  }
  if (listMode) return renderList(view);
  const months = [addMonth(month, -1), month, addMonth(month, 1)];
  const res = await Promise.all(months.map((m) => api(`/api/bookings?month=${m}&plane=${planeId}`)));
  const seen = new Set();
  const bookings = res.flatMap((r) => r.bookings).filter((b) => !seen.has(b.id) && seen.add(b.id));
  const blocks = [...new Map(res.flatMap((r) => r.blocks).map((b) => [b.id, b])).values()];

  const planeSel = h('select', { class: 'compact', 'aria-label': 'Aircraft', onchange: (e) => { planeId = e.target.value; app.rerender(); } },
    planes.map((p) => h('option', { value: p.id }, p.registration)));
  planeSel.value = planeId;
  if (pilotFilter !== 'all' && pilotFilter !== 'me' && !S.users.some((u) => u.id === pilotFilter)) pilotFilter = 'all';
  const pilotSel = pilotSelect();
  const wanted = (b) => pilotFilter === 'all' || b.userId === (pilotFilter === 'me' ? S.me.id : pilotFilter) || b.instructorId === (pilotFilter === 'me' ? S.me.id : pilotFilter);

  const warnings = maintenanceWarnings(planeId);
  const today = todayISO();
  const grid = h('div', { class: 'cal', role: 'grid', 'aria-label': monthLabel(month) });
  DOW.forEach((d) => grid.append(h('div', { class: 'dow', role: 'columnheader' }, d)));

  /** The bookings, unavailable periods and 24 hour bar for one day. Fresh nodes each call, so a day can be drawn twice. */
  const dayParts = (ds) => {
    const next = iso(new Date(Number(ds.slice(0, 4)), Number(ds.slice(5, 7)) - 1, Number(ds.slice(8, 10)) + 1));
    const dayStart = ds + 'T00:00', dayEnd = next + 'T00:00';
    const items = [];
    // Availability bar: the 24 hours of the day, coloured where the aircraft is taken.
    const segs = [];
    const minutesOf = (t) => (t <= dayStart ? 0 : t >= dayEnd ? 1440 : Number(t.slice(11, 13)) * 60 + Number(t.slice(14, 16)));
    const addSeg = (b, cls) => { const a = minutesOf(b.start), z = minutesOf(b.end); if (z > a) segs.push(h('i', { class: cls, style: `left:${(a / 14.4).toFixed(2)}%;width:${((z - a) / 14.4).toFixed(2)}%` })); };
    for (const b of blocks) {
      if (!(b.start < dayEnd && b.end > dayStart)) continue;
      // Out until a scheduled defect repair: the chip opens the defect.
      if (b.defectId) items.push(h('a', { class: 'chip block defect', href: '#/defects/' + b.defectId, title: 'Unavailable. ' + b.reason + '. Click to see the defect.', onclick: (e) => e.stopPropagation() }, 'Unserviceable: ' + b.defectTitle));
      else items.push(h('div', { class: 'chip block', title: b.reason }, 'Unavailable' + (b.reason ? ': ' + b.reason : '')));
    }
    for (const b of bookings) {
      if (!(b.start < dayEnd && b.end > dayStart)) continue;
      addSeg(b, b.kind === 'maintenance' ? 'x' : b.userId === S.me.id ? 'm' : 'b'); // the 24 hour bar always shows everything that is taken
      if (!wanted(b)) continue;
      const from = b.start > dayStart ? b.start.slice(11, 16) : '00:00';
      const to = b.end < dayEnd ? b.end.slice(11, 16) : '24:00';
      const mine = b.userId === S.me.id, maint = b.kind === 'maintenance';
      items.push(h('button', {
        class: 'chip' + (maint ? ' maint' : mine ? ' mine' : ''), type: 'button', title: b.notes || '',
        'aria-label': `${maint ? 'Maintenance, ' : ''}${userName(b.userId)}${b.instructorId ? ' with instructor ' + userName(b.instructorId) : ''} ${from} to ${to} on ${ds}`,
        onclick: (e) => { e.stopPropagation(); openBooking(b); },
      }, h('span', 't', `${from}–${to} `), maint ? 'Maintenance · ' + userName(b.userId) : userName(b.userId) + (b.instructorId ? ' + ' + userName(b.instructorId) : '')));
    }
    for (const b of blocks) if (b.start < dayEnd && b.end > dayStart) addSeg(b, 'u');
    return { items, segs };
  };

  /** True when the aircraft is unavailable for the whole of the day (the periods marked unavailable cover all 24 hours). */
  const fullyBlocked = (ds) => {
    const next = iso(new Date(Number(ds.slice(0, 4)), Number(ds.slice(5, 7)) - 1, Number(ds.slice(8, 10)) + 1));
    const dayStart = ds + 'T00:00', dayEnd = next + 'T00:00';
    let at = dayStart;
    for (const b of [...blocks].filter((x) => x.start < dayEnd && x.end > dayStart).sort((a, z) => a.start.localeCompare(z.start))) {
      if (b.start > at) return false;
      if (b.end > at) at = b.end;
    }
    return at >= dayEnd;
  };

  /* On a phone the grid is a month overview; tapping a day shows it in full underneath. */
  const phone = isPhone();
  if (!selected || !selected.startsWith(month)) selected = today.startsWith(month) ? today : month + '-01';
  const agenda = h('section', { class: 'agenda', 'aria-live': 'polite' });
  const drawAgenda = () => {
    const { items } = dayParts(selected);
    const past = selected < today;
    agenda.replaceChildren(
      h('div', 'agenda-head', h('h2', null, dayLong(selected + 'T00:00')),
        !past && !fullyBlocked(selected) && canStartBooking() && h('button', { class: 'btn primary', type: 'button', onclick: () => openBooking(null, selected) }, 'Book this day')),
      items.length ? h('div', 'agenda-items', items) : h('p', { class: 'muted' }, past ? 'Nothing was booked.' : 'Free all day.'));
  };

  for (const d of gridDays()) {
    const ds = iso(d);
    const { items, segs } = dayParts(ds);
    const summary = items.length ? 'Taken part of the day, grey is free' : 'Free all day';
    const out = !ds.startsWith(month);
    const past = ds < today; // history: bookings can be viewed, nothing new can be made here
    const cell = h('div', {
      class: 'day' + (out ? ' out' : '') + (past ? ' past' : '') + (ds === today ? ' today' : '') + (ds === selected ? ' sel' : '') + (items.length ? '' : ' empty-day'),
      role: 'gridcell', tabindex: '-1', 'aria-disabled': past ? 'true' : null, 'data-date': ds,
      onclick: () => {
        if (!phone) { if (!past && !fullyBlocked(ds) && canStartBooking()) openBooking(null, ds); return; }
        selected = ds;
        grid.querySelector('.day.sel')?.classList.remove('sel');
        cell.classList.add('sel');
        drawAgenda();
      },
    }, h('span', { class: 'num', 'data-dow': DAY_NAMES[(d.getDay() + 6) % 7] }, String(d.getDate())),
      h('div', { class: 'avail', 'aria-hidden': 'true', title: summary }, segs), items);
    grid.append(cell);
  }
  if (phone) drawAgenda();

  view.append(h('div', 'wrap',
    h('header', 'page-head logHead', h('h1', null, 'Calendar'),
      bookButton()),
    h('div', 'bar logBar',
      h('button', { class: 'btn small', type: 'button', onclick: () => { listMode = true; remember(); app.rerender(); } }, 'List view'),
      h('div', 'month-nav',
        h('button', { class: 'btn small', type: 'button', 'aria-label': 'Previous month', onclick: () => { month = addMonth(month, -1); app.rerender(); } }, '‹'),
        h('button', { class: 'label monthBtn', type: 'button', 'aria-live': 'polite', 'aria-label': 'Choose a month: ' + monthLabel(month), onclick: (e) => monthPopup(e.currentTarget, month, (k) => { month = k; app.rerender(); }) }, monthLabel(month)),
        h('button', { class: 'btn small', type: 'button', 'aria-label': 'Next month', onclick: () => { month = addMonth(month, 1); app.rerender(); } }, '›'),
        month !== monthNow() && h('button', { class: 'btn small', type: 'button', onclick: () => { month = monthNow(); app.rerender(); } }, 'This month')),
      h('span', 'grow'), planeSel, pilotSel),
    warnings.map((w) => h('div', { class: 'banner' + (w.bad ? ' bad' : '') }, h('b', null, planeReg(planeId)), w.text)),
    defectBanners(planeId),
    grid, phone && agenda,
    h('div', 'legend', h('span', null, h('i'), 'Booked'), h('span', null, h('i', 'mine'), 'Your booking'), h('span', null, h('i', 'maint'), 'Maintenance'), h('span', null, h('i', 'block'), 'Aircraft unavailable'),
      h('span', null, 'The bar in each day is its 24 hours: coloured is taken, grey is free.'), h('span', null, isPhone() ? 'Tap a day to see it, then book it.' : 'Click a day to book it, or a booking to see or change it.'))));
}

const dmy = (ymd) => ymd.split('-').reverse().join('/');
const dayAfter = (ymd) => iso(new Date(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)) - 1, Number(ymd.slice(8, 10)) + 1));
const dayLong = (dt) => new Date(dt.slice(0, 10) + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const dayShort = (dt) => new Date(dt.slice(0, 10) + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
/** "Sunday 7 June 2026, 09:00 to 12:00", or both days when the booking spans midnight. */
function whenText(start, end) {
  if (!start || !end) return '';
  if (start.slice(11, 16) === '00:00' && end.slice(11, 16) === '23:59') { // whole days
    return start.slice(0, 10) === end.slice(0, 10) ? `${dayLong(start)}, all day` : `${dayShort(start)} to ${dayShort(end)}, all day`;
  }
  if (start.slice(0, 10) === end.slice(0, 10)) return `${dayLong(start)}, ${start.slice(11, 16)} to ${end.slice(11, 16)}`;
  return `${dayShort(start)} ${start.slice(11, 16)} to ${dayShort(end)} ${end.slice(11, 16)}`;
}

function openBooking(b, date) {
  const admin = isAdmin();
  const past = !!b && b.end <= todayISO() + 'T00:00'; // ended before today: view only, for everyone
  const editable = !past && (!b || admin || b.userId === S.me.id);
  const planes = activePlanes();
  // A new booking starts on an aircraft that can fly.
  const flyable = flyablePlanes();
  const startPlane = b?.planeId ?? (plane(planeId)?.unserviceable && flyable.length ? flyable[0].id : planeId);
  // Out until a scheduled repair: a new booking starts the day after it.
  const bookableFrom = (pid) => (plane(pid)?.groundedUntil ? dayAfter(plane(pid).groundedUntil) : '');
  if (!b && bookableFrom(startPlane) > date) date = bookableFrom(startPlane);
  const instructors = S.users.filter((u) => (u.id === b?.instructorId) || ((!u.status || u.status === 'active') && u.instructor && u.id !== (b?.userId ?? S.me.id)));

  if (b && !editable) {
    modal({
      title: 'Booking', body: h('div', 'stack',
        h('p', null, h('b', null, userName(b.userId)), past ? ' had ' : ' has ', h('b', null, planeReg(b.planeId)), b.kind === 'maintenance' ? ' down for maintenance.' : ' booked.'),
        h('p', null, whenText(b.start, b.end)),
        b.instructorId && h('p', null, 'Instructor: ', h('b', null, userName(b.instructorId))),
        b.notes && h('p', null, b.notes),
        past && h('p', { class: 'hint' }, 'This booking is in the past, so it can only be viewed.')),
      actions: [{ label: 'Close' }],
    });
    return;
  }

  const f = form([
    { key: 'planeId', label: 'Aircraft', type: 'select', options: optionsOf(planes, (p) => p.registration + (p.unserviceable ? ' (unserviceable)' : p.groundedUntil ? ` (unserviceable until ${dmy(p.groundedUntil)})` : '')), value: startPlane, span: 4 },
    { key: 'userId', label: 'Pilot', type: 'select', options: optionsOf(activeUsers(), (u) => u.name), value: b?.userId ?? S.me.id, span: 2, hidden: !admin },
    { key: 'kind', label: 'Type', type: 'select', options: [['booking', 'Booking'], ['maintenance', 'Maintenance']], value: b?.kind ?? 'booking', span: 2, hidden: !admin },
    { key: 'start', label: 'From', type: 'datetime', minuteStep: 15, min: b ? undefined : todayISO() + 'T00:00', value: b?.start ?? `${date}T09:00`, span: 2 },
    { key: 'end', label: 'To', type: 'datetime', minuteStep: 15, value: b?.end ?? `${date}T12:00`, span: 2 },
    { key: 'allDay', label: 'All day (whole days, midnight to midnight)', type: 'checkbox', value: false, span: 4 },
    { key: 'instructorId', label: 'Instructor', type: 'select', options: [['', 'None'], ...optionsOf(instructors, (u) => u.name)], value: b?.instructorId ?? '', span: 4, hint: instructors.length ? '' : (admin ? 'No instructors yet. Mark people as instructors in Settings, Users.' : '') },
    { key: 'notes', label: 'Notes (visible to everyone)', type: 'textarea', value: b?.notes ?? '' },
  ]);
  // Grounded aircraft cannot be chosen, by anyone; an existing booking on one may stay where it is.
  const groundNote = h('p', { class: 'hint ground-note', role: 'status' });
  f.inputs.planeId.closest('.field').append(groundNote);
  const keepsSlot = (v) => b && v.planeId === b.planeId && v.start === b.start && v.end === b.end; // an existing slot may stay
  for (const o of f.inputs.planeId.options) if (plane(o.value)?.unserviceable && o.value !== b?.planeId) o.disabled = true;
  const syncGround = () => {
    const p = plane(f.inputs.planeId.value);
    const g = p?.unserviceable;
    groundNote.hidden = !g && !p?.groundedUntil;
    groundNote.textContent = g ? (b ? 'This aircraft is unserviceable. You can keep this booking or cancel it, but not move it.' : 'This aircraft is unserviceable and cannot be booked.')
      : p?.groundedUntil ? `This aircraft is unserviceable until its repair on ${dmy(p.groundedUntil)}. It can be booked from ${dmy(dayAfter(p.groundedUntil))}.` : '';
  };
  f.inputs.planeId.addEventListener('change', syncGround);
  allDayToggle(f.inputs.start, f.inputs.end, f.inputs.allDay);
  const syncKind = () => { f.inputs.instructorId.closest('.field').hidden = f.inputs.kind.value === 'maintenance'; };
  f.inputs.kind.addEventListener('change', syncKind);
  syncKind();
  syncGround();
  // The day on the right: what is already taken, and click-and-drag to choose the time.
  const line = dayLine({
    planeId: f.inputs.planeId.value, start: f.inputs.start.value, ignoreId: b?.id,
    onPick: (s, z) => {
      for (const [input, v] of [[f.inputs.start, s], [f.inputs.end, z]]) { input.value = v; input.dispatchEvent(new Event('input', { bubbles: true })); }
    },
  });
  line.setRange(f.inputs.start.value, f.inputs.end.value);
  f.inputs.allDay.closest('.field').after(line.list); // the day's bookings as a list, right under the times (phones only)
  // A new booking starts at the first free time on that day, not on top of an existing booking.
  const moveToFree = async () => {
    await line.ready;
    if (f.inputs.allDay.checked) return;
    const free = await line.suggest(f.inputs.start.value, f.inputs.end.value);
    if (!free) return;
    for (const [input, v] of [[f.inputs.start, free.start], [f.inputs.end, free.end]]) { input.value = v; input.dispatchEvent(new Event('input', { bubbles: true })); }
  };
  if (!b) moveToFree();
  f.inputs.planeId.addEventListener('change', async () => { await line.setPlane(f.inputs.planeId.value); if (!b) moveToFree(); });
  const syncLine = () => line.setRange(f.inputs.start.value, f.inputs.end.value);
  f.inputs.start.addEventListener('input', syncLine);
  f.inputs.end.addEventListener('input', syncLine);
  const when = h('p', { class: 'hint', 'aria-live': 'polite', style: 'margin:8px 0 0;font-weight:600' });
  const showWhen = () => { when.textContent = whenText(f.inputs.start.value, f.inputs.end.value); };
  f.inputs.start.addEventListener('input', showWhen);
  f.inputs.end.addEventListener('input', showWhen);
  showWhen();
  const save = async () => {
    const v = f.values();
    if (!v.start || !v.end) throw new Error('Enter a start and end time.');
    if (v.end <= v.start) throw new Error('The booking must end after it starts.');
    if (plane(v.planeId)?.unserviceable && !keepsSlot(v)) throw new Error(`${planeReg(v.planeId)} is unserviceable and cannot be booked until the defect is fixed.`);
    const from = bookableFrom(v.planeId);
    if (from && v.start < from + 'T00:00' && !keepsSlot(v)) throw new Error(`${planeReg(v.planeId)} is unserviceable until its repair on ${dmy(plane(v.planeId).groundedUntil)}. It can be booked from ${dmy(from)}.`);
    const body = { planeId: v.planeId, instructorId: v.kind === 'maintenance' ? '' : v.instructorId, kind: admin ? v.kind : undefined, userId: admin ? v.userId : undefined, start: v.start, end: v.end, notes: v.notes };
    await (b ? api('/api/bookings/' + b.id, 'PUT', body) : api('/api/bookings', 'POST', body));
    toast(b ? 'Booking updated.' : 'Booking made.');
    await app.rerender();
  };
  modal({
    title: b ? (b.kind === 'maintenance' ? 'Edit maintenance' : 'Edit booking') : 'Book the aircraft',
    wide: true,
    body: h('div', 'dlg-cols', h('div', 'dlg-left', h('div', 'sect', 'Booking'), f.el, when), h('div', 'dlg-right', h('div', 'sect', 'Day'), line.el)),
    actions: [
      b && {
        label: 'Cancel booking', kind: 'danger', spacer: true, closes: false,
        onClick: (m) => {
          m.close();
          confirmDialog('Cancel this booking?', `${userName(b.userId)}, ${fmtDateTime(b.start)} to ${fmtDateTime(b.end)}.`, 'Cancel booking', async () => {
            await api('/api/bookings/' + b.id, 'DELETE');
            toast('Booking cancelled.');
            await app.rerender();
          });
          return false;
        },
      },
      { ...cancelAction, label: 'Close' },
      { label: 'Save', kind: 'primary', onClick: save },
    ].filter(Boolean),
  });
}

/** List view: every booking in a table. Administrators see everyone's; a pilot sees their own (as pilot or instructor). */
async function renderList(view) {
  const { bookings } = await api('/api/bookings/list');
  const now = todayISO() + 'T00:00';
  const admin = isAdmin();
  if (pilotFilter !== 'all' && pilotFilter !== 'me' && !S.users.some((u) => u.id === pilotFilter)) pilotFilter = 'all';
  const who = pilotFilter === 'me' ? S.me.id : pilotFilter;
  const shown = bookings
    .filter((b) => pilotFilter === 'all' || b.userId === who || b.instructorId === who)
    .filter((b) => listWhen === 'all' || (listWhen === 'past' ? b.end <= now : b.end > now))
    .sort((a, b) => (listWhen === 'past' ? b.start.localeCompare(a.start) : a.start.localeCompare(b.start)));
  const whenSel = h('select', { class: 'compact', 'aria-label': 'Show', onchange: (e) => { listWhen = e.target.value; app.rerender(); } },
    [['upcoming', 'Upcoming'], ['past', 'Past'], ['all', 'All']].map(([v, l]) => h('option', { value: v, selected: v === listWhen }, l)));
  const cancel = (b) => confirmDialog('Cancel this booking?', `${userName(b.userId)}, ${fmtDateTime(b.start)} to ${fmtDateTime(b.end)}.`, 'Cancel booking', async () => {
    await api('/api/bookings/' + b.id, 'DELETE');
    toast('Booking cancelled.');
    await app.rerender();
  });
  const rows = shown.map((b) => {
    const past = b.end <= now;
    const maint = b.kind === 'maintenance';
    const canChange = !past && (admin || b.userId === S.me.id);
    return h('tr', null,
      h('td', null, whenText(b.start, b.end)),
      h('td', null, planeReg(b.planeId)),
      h('td', null, maint ? 'Maintenance' : userName(b.userId), b.instructorId && h('span', 's', 'with ' + userName(b.instructorId))),
      h('td', { class: 'wrap-ok' }, b.notes || ''),
      h('td', 'r', h('div', 'row-actions',
        h('button', { class: 'btn small', type: 'button', onclick: () => openBooking(b) }, canChange ? 'Edit' : 'View'),
        canChange && h('button', { class: 'btn small danger', type: 'button', onclick: () => cancel(b) }, 'Delete'))));
  });
  view.append(h('div', 'wrap',
    h('header', 'page-head logHead', h('h1', null, 'Calendar'),
      bookButton()),
    h('div', 'bar ' + (admin ? 'logBar' : 'calBar'),
      h('button', { class: 'btn small', type: 'button', onclick: () => { listMode = false; remember(); app.rerender(); } }, 'Calendar view'),
      h('span', 'grow'), whenSel, admin && pilotSelect()),
    h('section', 'panel',
      h('p', 'note', `${shown.length} ${shown.length === 1 ? 'booking' : 'bookings'}` + (admin ? ', everyone\'s.' : ', yours.')),
      rows.length
        ? h('div', 'scroll', h('table', null,
          h('thead', null, h('tr', null, ['When', 'Aircraft', admin ? 'Pilot' : 'Booked by', 'Notes', ''].map((t) => h('th', null, t)))),
          h('tbody', null, rows)))
        : h('p', 'note', listWhen === 'past' ? 'No past bookings.' : 'No bookings to show.'))));
}
