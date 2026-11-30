import { addMonth, api, h, todayISO, userName } from './common.js';

/**
 * A day laid out as a vertical timeline for the booking dialog: what is already taken, the booking being
 * made, and click-and-drag to choose a time. Calls onPick(startISO, endISO) when the user drags or clicks.
 */
const HOUR = 22; // pixels per hour
const SNAP = 15; // minutes
const p2 = (n) => String(n).padStart(2, '0');
const hhmm = (m) => `${p2(Math.floor(m / 60))}:${p2(m % 60)}`;
const addDays = (ds, n) => { const [y, m, d] = ds.split('-').map(Number); const x = new Date(y, m - 1, d + n); return `${x.getFullYear()}-${p2(x.getMonth() + 1)}-${p2(x.getDate())}`; };
const minutesIn = (t, day) => (t <= day + 'T00:00' ? 0 : t >= addDays(day, 1) + 'T00:00' ? 1440 : Number(t.slice(11, 13)) * 60 + Number(t.slice(14, 16)));
const dayLabel = (ds) => new Date(ds + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });

export function dayLine({ planeId, start, ignoreId, onPick, readOnly = false }) {
  let plane = planeId, date = (start || todayISO()).slice(0, 10), draft = { start, end: '' };
  const cache = new Map(); // "plane|YYYY-MM" -> {bookings, blocks}
  let drag = null;
  let shown = null; // the booking being made, in minutes on the day shown: {a, z}

  const title = h('b', { class: 'tl-title' });
  const note = h('p', { class: 'hint tl-note' });
  const track = h('div', { class: 'tl-track', style: `height:${24 * HOUR}px` });
  const scroll = h('div', { class: 'tl-scroll' }, track);
  const step = (n) => { date = addDays(date, n); refresh(); };
  const head = h('div', 'tl-head',
    h('button', { type: 'button', class: 'btn small', 'aria-label': 'Previous day', onclick: () => step(-1) }, '‹'),
    title,
    h('button', { type: 'button', class: 'btn small', 'aria-label': 'Next day', onclick: () => step(1) }, '›'));
  const el = h('div', { class: 'tl', 'aria-label': 'Day view' }, head, scroll, note);
  // The same day as plain text, for the phone dialog where the timeline does not fit.
  const list = h('div', { class: 'day-list', 'aria-live': 'polite' });

  async function load() {
    const key = `${plane}|${date.slice(0, 7)}`;
    if (!cache.has(key)) {
      try { cache.set(key, await api(`/api/bookings?month=${date.slice(0, 7)}&plane=${plane}`)); } catch { cache.set(key, { bookings: [], blocks: [] }); }
    }
    return cache.get(key);
  }

  const segments = (data) => {
    const dayStart = date + 'T00:00', dayEnd = addDays(date, 1) + 'T00:00';
    const out = [];
    for (const b of data.blocks) if (b.start < dayEnd && b.end > dayStart) out.push({ a: minutesIn(b.start, date), z: minutesIn(b.end, date), cls: 'u', label: 'Unavailable' + (b.reason ? ': ' + b.reason : '') });
    for (const b of data.bookings) {
      if (b.id === ignoreId || !(b.start < dayEnd && b.end > dayStart)) continue;
      const maint = b.kind === 'maintenance';
      out.push({ a: minutesIn(b.start, date), z: minutesIn(b.end, date), cls: maint ? 'x' : 'b', label: (maint ? 'Maintenance · ' : '') + userName(b.userId) });
    }
    return out;
  };

  let current = [];
  function draw() {
    const past = date < todayISO();
    title.textContent = dayLabel(date);
    track.replaceChildren();
    track.classList.toggle('past', past);
    for (let hr = 0; hr < 24; hr++) track.append(h('div', { class: 'tl-hour', style: `top:${hr * HOUR}px` }, h('span', null, p2(hr))));
    for (const s of current) {
      const top = (s.a / 60) * HOUR, ht = ((s.z - s.a) / 60) * HOUR;
      track.append(h('div', { class: 'tl-seg ' + s.cls, style: `top:${top}px;height:${Math.max(ht, 3)}px`, title: `${hhmm(s.a)}–${hhmm(s.z === 1440 ? 1440 : s.z)} ${s.label}` },
        ht >= 26 ? h('span', null, `${hhmm(s.a)}–${s.z === 1440 ? '24:00' : hhmm(s.z)} ${s.label}`) : null));
    }
    // the booking being made (or the drag in progress)
    let a = null, z = null;
    if (drag) { a = drag.lo; z = drag.hi; }
    else if (draft.start && draft.end) {
      const ds = date + 'T00:00', de = addDays(date, 1) + 'T00:00';
      if (draft.start < de && draft.end > ds) { a = minutesIn(draft.start, date); z = minutesIn(draft.end, date); }
    }
    let clash = false;
    shown = null;
    if (a != null) {
      shown = { a, z };
      clash = current.some((s) => s.a < z && s.z > a);
      // handles only when the booking sits inside this one day, so moving it cannot change how many days it spans
      const oneDay = draft.start && draft.end && draft.start.slice(0, 10) === date && (draft.end.slice(0, 10) === date || draft.end === addDays(date, 1) + 'T00:00');
      const live = !readOnly && !past && (drag || oneDay);
      const box = h('div', { class: 'tl-draft' + (clash ? ' bad' : '') + (live ? ' live' : ''), style: `top:${(a / 60) * HOUR}px;height:${Math.max(((z - a) / 60) * HOUR, 3)}px` },
        live && h('div', { class: 'tl-h top', 'data-h': 'top', title: 'Drag to change the start' }),
        h('span', null, `${hhmm(a)}–${z === 1440 ? '24:00' : hhmm(z)}`),
        live && h('div', { class: 'tl-h bottom', 'data-h': 'bottom', title: 'Drag to change the end' }));
      if (live) box.addEventListener('pointerdown', (e) => startAdjust(e, e.target.dataset.h || 'move'));
      track.append(box);
    }
    drawList(past);
    note.textContent = readOnly ? '' : past ? 'This day is in the past.' : clash ? 'This overlaps something already there.' : 'Click and drag to choose a time. Drag the edges to resize, or the middle to move.';
    note.classList.toggle('bad', clash && !past);
  }

  function drawList(past) {
    const rows = [...current].sort((x, y) => x.a - y.a || x.z - y.z);
    list.replaceChildren(
      h('div', 'sect', `Already booked, ${dayLabel(date)}`),
      rows.length
        ? h('ul', 'day-rows', ...rows.map((s) => h('li', { class: s.cls }, h('span', 'when', `${hhmm(s.a)}–${s.z === 1440 ? '24:00' : hhmm(s.z)}`), h('span', 'who', s.label))))
        : h('p', 'hint', past ? 'Nothing booked on this day.' : 'Nothing booked yet. The whole day is free.'));
  }

  async function refresh() {
    const data = await load();
    current = segments(data);
    draw();
  }

  const minuteAt = (e) => {
    const r = track.getBoundingClientRect();
    return Math.max(0, Math.min(1440 - SNAP, Math.floor(((e.clientY - r.top) / HOUR) * 60 / SNAP) * SNAP));
  };
  function startAdjust(e, mode) {
    if (e.button !== 0 || !shown) return;
    e.stopPropagation();
    track.setPointerCapture(e.pointerId);
    drag = { mode, a0: shown.a, z0: shown.z, grab: minuteAt(e), lo: shown.a, hi: shown.z, moved: false };
  }
  if (!readOnly) {
    track.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || date < todayISO()) return;
      track.setPointerCapture(e.pointerId);
      const m = minuteAt(e);
      drag = { mode: 'new', anchor: m, lo: m, hi: m + SNAP, moved: false };
      draw();
    });
    track.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const m = minuteAt(e);
      let lo, hi;
      if (drag.mode === 'new') { lo = Math.min(drag.anchor, m); hi = Math.max(drag.anchor, m) + SNAP; }
      else if (drag.mode === 'top') { lo = Math.min(m, drag.z0 - SNAP); hi = drag.z0; }
      else if (drag.mode === 'bottom') { lo = drag.a0; hi = Math.max(m + SNAP, drag.a0 + SNAP); }
      else { const len = drag.z0 - drag.a0; lo = Math.max(0, Math.min(1440 - len, drag.a0 + (m - drag.grab))); hi = lo + len; }
      if (lo !== drag.lo || hi !== drag.hi) drag.moved = true;
      drag.lo = lo; drag.hi = hi;
      draw();
    });
    const finish = (e) => {
      if (!drag) return;
      let { lo, hi, moved, anchor, mode } = drag;
      drag = null;
      if (e.type === 'pointercancel' || (mode !== 'new' && !moved)) { draw(); return; }
      if (mode === 'new' && !moved) { lo = anchor; hi = Math.min(1440, anchor + 60); } // a plain click books an hour
      const st = `${date}T${hhmm(lo)}`;
      const en = hi >= 1440 ? `${addDays(date, 1)}T00:00` : `${date}T${hhmm(hi)}`;
      draft = { start: st, end: en };
      draw();
      onPick?.(st, en);
    };
    track.addEventListener('pointerup', finish);
    track.addEventListener('pointercancel', finish);
  }

  const ready = refresh().then(() => { scroll.scrollTop = Math.max(0, 6.5 * HOUR); }); // open around 06:30

  const toISO = (m, day = date) => (m >= 1440 ? `${addDays(day, 1)}T00:00` : `${day}T${hhmm(m)}`);
  /** Free gaps (minutes) left in a day by the given segments. */
  const gapsOf = (segs) => {
    const gaps = [];
    let at = 0;
    for (const [a, z] of segs.map((x) => [x.a, x.z]).sort((p, q) => p[0] - q[0])) { if (a > at) gaps.push([at, a]); at = Math.max(at, z); }
    if (at < 1440) gaps.push([at, 1440]);
    return gaps;
  };
  /**
   * A range of `len` minutes that clashes with nothing in `segs`: the first free gap from `from`, else the latest free
   * gap that long before it, else null.
   */
  const fitIn = (segs, from, len) => {
    const gaps = gapsOf(segs);
    const g = gaps.map(([a, z]) => [Math.max(a, from), z]).find(([a, z]) => z - a >= len);
    if (g) return [g[0], g[0] + len];
    const earlier = gaps.filter(([a, z]) => z - a >= len).pop();
    return earlier ? [earlier[1] - len, earlier[1]] : null;
  };
  /**
   * A time that does not clash with anything. Keeps the length of the range given (3 hours by default). Tries the
   * day shown first (from 09:00, or the start given), then the biggest gap that day, then the following days.
   * Returns null when the range already fits or nothing can be found within a few weeks.
   */
  async function suggest(s0, z0) {
    const a0 = s0 && s0.slice(0, 10) === date ? minutesIn(s0, date) : 540;
    const z1 = z0 && z0 <= addDays(date, 1) + 'T00:00' && z0.slice(0, 10) >= date ? minutesIn(z0, date) : a0 + 180;
    if (!current.some((x) => x.a < z1 && x.z > a0)) return null;
    const len = Math.max(SNAP, z1 - a0 || 180);
    const here = fitIn(current, a0, len);
    if (here) return { start: toISO(here[0]), end: toISO(here[1]) };
    const big = gapsOf(current).filter(([a, z]) => z - a >= SNAP).sort((p, q) => (q[1] - q[0]) - (p[1] - p[0]))[0];
    if (big && big[1] - big[0] >= len / 2) return { start: toISO(big[0]), end: toISO(Math.min(big[1], big[0] + len)) };
    // This day cannot take it: look at the days that follow, never before today.
    const saved = date;
    try {
      for (let n = 1; n <= 28; n++) {
        date = addDays(saved, n);
        const found = fitIn(segments(await load()), 540, len);
        if (found) return { start: toISO(found[0], date), end: toISO(found[1], date) };
      }
    } finally { date = saved; }
    return null;
  }

  return {
    el, list, ready, suggest,
    setPlane(id) { plane = id; return refresh(); },
    setRange(s, z) {
      draft = { start: s, end: z };
      if (s && s.slice(0, 10) !== date) { date = s.slice(0, 10); refresh(); } else draw();
    },
  };
}
