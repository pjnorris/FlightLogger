import { fmtDate } from '/calc.js';
import { S, airfieldName, airfieldPositions, api, h, loadAirfields, modal, monthLabel, planeReg, toast } from './common.js';
import { openEditor } from './log.js';

/*
 * Admin: Missing flights. What OpenSky saw each aircraft do, synced every night and kept in the database, checked
 * against the log so flights nobody logged stand out. Times are UTC, like the log.
 */
let planeFilter = '', monthFilter = '', onlyMissing = false;
let poll = null;

const p2 = (n) => String(n).padStart(2, '0');
const utcHm = (sec) => { const d = new Date(sec * 1000); return `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`; };
const hm = (m) => `${Math.floor(m / 60)}:${p2(m % 60)}`;
const num = (n) => Number(n).toLocaleString('en-GB');
const when = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  const t = d.toTimeString().slice(0, 5);
  return d.toDateString() === new Date().toDateString() ? 'today ' + t : `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()} ${t}`;
};

function creditText(label, c) {
  const out = [h('strong', null, `${label}: ${c?.remaining != null ? num(c.remaining) : 'not known yet'}`)];
  if (c?.at) out.push(h('span', 'muted', ` (as of ${when(c.at)})`));
  if (c?.retryAt && new Date(c.retryAt) > new Date()) out.push(' ', h('span', { class: 'pill warn' }, `Out until ${when(c.retryAt)}`));
  return h('div', null, out);
}

function runText(r) {
  if (!r) return 'No sync has run yet.';
  const what = (r.trigger === 'schedule' ? 'Nightly sync' : 'Manual sync') + (r.fromDay ? ` from ${fmtDate(r.fromDay)}` : '');
  if (!r.finishedAt) return `${what} started ${when(r.startedAt)}, still running.`;
  if (r.cancelled) return `${what} cancelled ${when(r.finishedAt)} after ${r.requests} OpenSky ${r.requests === 1 ? 'request' : 'requests'}: ${r.newFlights} new ${r.newFlights === 1 ? 'flight' : 'flights'}, ${r.tracks} ${r.tracks === 1 ? 'track' : 'tracks'} kept.`;
  const parts = [`${what} ${when(r.finishedAt)}: ${r.days} ${r.days === 1 ? 'day' : 'days'} asked for (${r.requests} OpenSky ${r.requests === 1 ? 'request' : 'requests'}), ${r.newFlights} new ${r.newFlights === 1 ? 'flight' : 'flights'}, ${r.tracks} ${r.tracks === 1 ? 'track' : 'tracks'}.`];
  if (r.error) parts.push('It stopped at the error below.');
  if (r.days === 0 && !r.error) parts.push('Every day was already stored, so no credits were used.');
  return parts.join(' ');
}

/** The sync panel (on Settings, OpenSky): credits, last run, nightly switch, Sync now and a backfill. */
const progressText = (s) => (s.cancelling ? 'Cancelling: stopping before the next OpenSky request…'
  : s.progress ? `Syncing ${s.progress.phase === 'tracks' ? 'tracks' : s.progress.plane + ' ' + fmtDate(s.progress.day)} (${s.progress.done + 1} of ${s.progress.total})…` : 'Syncing…');

function syncPanel(state, redraw) {
  const { configured, nightly, running, credits, runs, maxBackfillDays } = state;
  const last = runs[0];
  const status = h('p', { class: 'note', role: 'status', 'aria-live': 'polite' }, running ? progressText(state) : runText(last));
  const err = last?.error && !last.cancelled && !running ? h('p', { class: 'err' }, last.error) : null;
  const nightlyBox = h('input', { type: 'checkbox', checked: nightly, disabled: !configured, onchange: async (e) => {
    try { await api('/api/admin/missing-flights/nightly', 'PUT', { on: e.target.checked }); toast(e.target.checked ? 'Nightly sync on.' : 'Nightly sync off.'); }
    catch (x) { toast(x.message, true); e.target.checked = !e.target.checked; }
  } });
  // One-off: never stored, cleared once the sync starts, and the browser may not refill it on reload.
  const fromBox = h('input', { type: 'date', class: 'compact', 'aria-label': 'Sync from', autocomplete: 'off', value: '', max: new Date(Date.now() - 86400000).toISOString().slice(0, 10), min: new Date(Date.now() - maxBackfillDays * 86400000).toISOString().slice(0, 10) });
  const sync = async (from) => {
    try {
      await api('/api/admin/missing-flights/sync', 'POST', from ? { from } : {});
      fromBox.value = '';
      toast(from ? `Fetching from ${fmtDate(from)}, this once.` : 'Sync started.');
      await redraw();
    } catch (e) { toast(e.message, true); }
  };
  return h('section', 'panel',
    h('div', 'bar', h('h2', { class: 'grow' }, 'OpenSky sync'),
      running
        ? h('button', { class: 'btn danger', type: 'button', disabled: !!state.cancelling, onclick: async (e) => {
          e.target.disabled = true;
          try { await api('/api/admin/missing-flights/cancel', 'POST'); toast('Cancelling the sync…'); await redraw(); }
          catch (x) { toast(x.message, true); await redraw(); }
        } }, state.cancelling ? 'Cancelling…' : 'Cancel sync')
        : h('button', { class: 'btn primary', type: 'button', disabled: !configured, onclick: () => sync('') }, 'Sync now')),
    h('div', 'grid credits-grid', creditText('Flight credits left', credits.flights), creditText('Track credits left', credits.tracks)),
    status, err,
    h('label', { class: 'check' }, nightlyBox, 'Sync every night just after midnight (the last 7 days, skipping days already stored)'),
    h('details', null, h('summary', null, 'Fetch older days'),
      h('p', { class: 'note' }, `A one-off: fetch every day from a date up to yesterday, up to ${maxBackfillDays} days back. The date is used for this sync only; Sync now and the nightly sync carry on with the last 7 days. Days already stored are skipped. Each new day costs about 30 flight credits per aircraft. Tracks are only fetched for flights from the last two days: OpenSky charges much more for older ones.`),
      h('div', 'bar', fromBox, h('button', { class: 'btn small', type: 'button', disabled: running || !configured, onclick: () => { if (!fromBox.value) toast('Choose a date.', true); else sync(fromBox.value); } }, 'Fetch from this date'))),
    h('p', { class: 'note' }, 'Sync now asks for the last 7 days (to yesterday, UTC) for each active aircraft, skipping days already stored. OpenSky processes a day a few hours after it ends, so a day is asked for again on the next night before it is treated as final.'));
}

/** Polls while a sync runs (as long as the panel is on screen), then redraws it once it finishes. */
function watch(el, redraw) {
  clearInterval(poll);
  poll = setInterval(async () => {
    if (!document.body.contains(el)) { clearInterval(poll); return; }
    try {
      const s = await api('/api/admin/missing-flights/status');
      if (!s.running) {
        clearInterval(poll); await redraw();
        const r = s.runs[0];
        toast(r?.cancelled ? 'Sync cancelled.' : r?.error ? 'Sync stopped: ' + r.error : 'Sync finished.', !!r?.error && !r.cancelled);
        return;
      }
      const st = el.querySelector('[role=status]');
      if (st) st.textContent = progressText(s);
    } catch { /* try again */ }
  }, 2000);
}

/** The sync panel as a section that keeps itself up to date, for Settings, OpenSky. */
export async function syncSection() {
  const box = h('div');
  const redraw = async () => {
    const s = await api('/api/admin/missing-flights/status');
    box.replaceChildren(syncPanel(s, redraw));
    if (s.running) watch(box, redraw);
  };
  await redraw();
  return box;
}

/* ---------- route drawing ---------- */
const R = 3440.065; // earth radius, nautical miles
const rad = (d) => (d * Math.PI) / 180;
function nm(a, b) {
  const dLat = rad(b[0] - a[0]), dLon = rad(b[1] - a[1]);
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
const svg = (tag, attrs = {}, ...kids) => {
  const e = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs ?? {})) if (v != null) e.setAttribute(k, String(v));
  for (const k of kids) if (k != null && k !== false && k !== 0) e.append(k);
  return e;
};

/* Leaflet (BSD-2, kept in public/vendor so the content security policy needs no outside scripts), loaded on first use. */
let leafletReady = null;
function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  return (leafletReady ??= new Promise((ok, fail) => {
    const base = '/vendor/leaflet-1.9.4/';
    document.head.append(h('link', { rel: 'stylesheet', href: base + 'leaflet.css' }));
    const s = h('script', { src: base + 'leaflet.js' });
    s.addEventListener('load', () => ok(window.L));
    s.addEventListener('error', () => { leafletReady = null; fail(new Error('Could not load the map.')); });
    document.head.append(s);
  }));
}

/* Free tiles: OpenStreetMap for the map, Esri World Imagery (with Esri's place labels) for satellite. Attribution is required by both. */
const LAYERS = {
  map: (L) => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors' }),
  satellite: (L) => L.layerGroup([
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, maxNativeZoom: 18, attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics' }),
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}', { maxZoom: 19, maxNativeZoom: 18 }),
  ]),
};
const GAP_SEC = 90; // longer than this between positions: no receiver heard the aircraft, drawn dashed

/** An interactive map of the track: drag and pinch (or mouse wheel), Map and Satellite. Returns the element, a marker mover and a cleanup. */
async function routeMap(f, path) {
  const L = await loadLeaflet();
  const pts = path.filter((p) => p[1] != null && p[2] != null);
  const wrap = h('div', 'route-live-wrap');
  const box = h('div', { class: 'route-live', role: 'application', 'aria-label': 'Map of the route. Drag to move, pinch or scroll to zoom.' });
  let choice = localStorage.getItem('routeLayer') === 'satellite' ? 'satellite' : 'map';
  const map = L.map(box, { zoomSnap: 0.5, attributionControl: true });
  map.attributionControl.setPrefix('<a href="https://leafletjs.com" target="_blank" rel="noopener">Leaflet</a>');
  const layers = { map: LAYERS.map(L), satellite: LAYERS.satellite(L) };
  layers[choice].addTo(map);
  const switcher = h('div', { class: 'seg route-switch', role: 'group', 'aria-label': 'Map style' });
  const setLayer = (k) => {
    if (k === choice) return;
    map.removeLayer(layers[choice]); layers[k].addTo(map); choice = k;
    localStorage.setItem('routeLayer', k);
    for (const b of switcher.children) b.setAttribute('aria-pressed', String(b.dataset.k === k));
  };
  for (const [k, label] of [['map', 'Map'], ['satellite', 'Satellite']]) {
    switcher.append(h('button', { type: 'button', class: 'btn small', 'data-k': k, 'aria-pressed': String(k === choice), onclick: () => setLayer(k) }, label));
  }
  const whole = h('button', { type: 'button', class: 'btn small route-whole', title: 'Zoom to show the whole route', onclick: () => fit() }, 'Whole route');

  // The track, split where reception dropped out: heard stretches solid, gaps dashed. A pale edge keeps it visible on imagery.
  const accent = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#1f6fb2';
  const runs = [[]];
  pts.forEach((p, i) => {
    if (i && p[0] - pts[i - 1][0] > GAP_SEC) { L.polyline([[pts[i - 1][1], pts[i - 1][2]], [p[1], p[2]]], { color: accent, weight: 2, dashArray: '4 6', opacity: 0.8 }).addTo(map); runs.push([]); }
    runs.at(-1).push([p[1], p[2]]);
  });
  for (const r of runs) if (r.length > 1) { L.polyline(r, { color: '#fff', weight: 6, opacity: 0.6 }).addTo(map); L.polyline(r, { color: accent, weight: 3 }).addTo(map); }
  const dot = (p, color, label) => L.circleMarker([p[1], p[2]], { radius: 7, color: '#fff', weight: 2, fillColor: color, fillOpacity: 1 }).bindTooltip(label).addTo(map);
  dot(pts[0], '#2e8b57', `Start ${utcHm(pts[0][0])} UTC`);
  dot(pts.at(-1), '#c0392b', `End ${utcHm(pts.at(-1)[0])} UTC`);
  const pos = airfieldPositions?.() ?? {};
  for (const c of [...new Set([f.from, f.to].filter((c) => c && pos[c]))]) {
    // The code as a label on whichever side has room; the full name when the marker is tapped or clicked.
    L.circleMarker(pos[c], { radius: 5, color: '#13202b', weight: 2, fillColor: '#fff', fillOpacity: 1 })
      .bindTooltip(c, { permanent: true, direction: 'auto', offset: [0, 0], className: 'route-field-tip' })
      .bindPopup(`${c}${airfieldName(c) ? ' ' + airfieldName(c) : ''}`).addTo(map);
  }
  const bounds = L.latLngBounds(pts.map((p) => [p[1], p[2]]));
  // Where the aircraft was at a moment, for the altitude chart.
  const here = L.circleMarker(bounds.getCenter(), { radius: 6, color: '#fff', weight: 2, fillColor: accent, fillOpacity: 1, interactive: false });
  const show = (t) => {
    if (t == null) { here.remove(); return; }
    let best = pts[0];
    for (const p of pts) { if (Math.abs(p[0] - t) < Math.abs(best[0] - t)) best = p; }
    here.setLatLng([best[1], best[2]]).addTo(map);
    here.unbindTooltip().bindTooltip(`${utcHm(best[0])} UTC${best[3] != null ? ' · ' + num(Math.round(best[3] * 3.28084 / 50) * 50) + ' ft' : ''}`, { permanent: true, direction: 'top', offset: [0, -6] }).openTooltip();
  };
  wrap.append(switcher, whole, box);
  const fit = () => { map.invalidateSize(); map.fitBounds(bounds, { padding: [24, 24], maxZoom: 15 }); };
  return { el: wrap, fit, show, remove: () => map.remove() };
}

function altitudeSvg(path, onScrub) {
  const pts = path.filter((p) => p[3] != null);
  if (pts.length < 2) return null;
  const W = 640, H = 120, pad = 6;
  const t0 = pts[0][0], t1 = pts.at(-1)[0];
  const top = Math.max(...pts.map((p) => p[3])) * 3.28084;
  const X = (t) => pad + ((t - t0) / Math.max(t1 - t0, 1)) * (W - 2 * pad);
  const Y = (ft) => H - pad - (ft / Math.max(top, 100)) * (H - 2 * pad);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p[0]).toFixed(1)},${Y(p[3] * 3.28084).toFixed(1)}`).join(' ');
  const cursor = svg('line', { x1: 0, x2: 0, y1: 0, y2: H, class: 'route-cursor', visibility: 'hidden' });
  const el = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'route-alt', role: 'img', 'aria-label': 'Altitude over time. Move along it to see where the aircraft was.' },
    svg('rect', { x: 0, y: 0, width: W, height: H, class: 'route-bg' }),
    svg('path', { d: `${d} L${X(t1)},${H - pad} L${X(t0)},${H - pad} Z`, class: 'route-area' }),
    svg('path', { d, class: 'route-line' }),
    svg('text', { x: W - 8, y: 16, 'text-anchor': 'end', class: 'route-label' }, `${num(Math.round(top / 100) * 100)} ft`), cursor);
  // Hover (mouse) or drag a finger along the chart: the map shows where the aircraft was at that moment.
  const at = (e) => {
    const r = el.getBoundingClientRect();
    const x = Math.min(Math.max(((e.clientX - r.left) / r.width) * W, pad), W - pad);
    cursor.setAttribute('x1', x); cursor.setAttribute('x2', x); cursor.setAttribute('visibility', 'visible');
    onScrub?.(t0 + ((x - pad) / (W - 2 * pad)) * (t1 - t0));
  };
  el.addEventListener('pointermove', at);
  el.addEventListener('pointerdown', (e) => { el.setPointerCapture(e.pointerId); at(e); });
  el.addEventListener('pointerleave', () => { cursor.setAttribute('visibility', 'hidden'); onScrub?.(null); });
  return el;
}

async function openRoute(f) {
  const body = h('div', 'stack', h('p', 'muted', 'Loading the track…'));
  let live = null;
  modal({ title: `${planeReg(f.planeId)} ${fmtDate(f.day)} ${f.from || '?'} → ${f.to || '?'}`, wide: true, body, actions: [{ label: 'Close', kind: 'primary' }], onClose: () => live?.remove() });
  try {
    const { path } = await api(`/api/admin/missing-flights/${f.id}/track`);
    const pts = path.filter((p) => p[1] != null && p[2] != null);
    if (pts.length < 2) { body.replaceChildren(h('p', null, 'OpenSky has no usable track for this flight.')); return; }
    const dist = pts.slice(1).reduce((a, p, i) => a + nm([pts[i][1], pts[i][2]], [p[1], p[2]]), 0);
    const top = Math.max(0, ...path.filter((p) => p[3] != null).map((p) => p[3])) * 3.28084;
    live = await routeMap(f, path);
    body.replaceChildren(...[
      h('p', null, `${utcHm(path[0][0])}–${utcHm(path.at(-1)[0])} UTC · ${Math.round(dist)} nm flown · highest ${num(Math.round(top / 100) * 100)} ft · ${path.length} positions`),
      live.el, altitudeSvg(path, live.show),
      h('p', { class: 'note' }, 'Drag to move the map, pinch or scroll to zoom. Move along the altitude chart to see where the aircraft was. From OpenSky\'s ADS-B receivers: dashed stretches are where no receiver heard the aircraft.'),
    ].filter(Boolean));
    requestAnimationFrame(live.fit); // the map needs its final size before fitting the route
  } catch (e) { body.replaceChildren(h('p', { class: 'err' }, e.message)); }
}

/* ---------- the page ---------- */
const TRACK = { ok: 'Route', none: 'No track', old: 'Too old', error: 'Failed', pending: 'Not yet' };

export async function render(view) {
  const [data] = await Promise.all([api('/api/admin/missing-flights'), loadAirfields()]);
  const multi = S.planes.length > 1;
  const months = [...new Set(data.flights.map((f) => f.day.slice(0, 7)))].sort().reverse();
  if (monthFilter && !months.includes(monthFilter)) monthFilter = '';
  const list = data.flights.filter((f) => (!planeFilter || f.planeId === planeFilter) && (!monthFilter || f.day.startsWith(monthFilter)) && (!onlyMissing || !f.loggedFlightId));
  const missingCount = data.flights.filter((f) => (!planeFilter || f.planeId === planeFilter) && (!monthFilter || f.day.startsWith(monthFilter)) && !f.loggedFlightId).length;

  const again = () => { view.replaceChildren(); render(view); };
  const planeSel = h('select', { class: 'compact', 'aria-label': 'Aircraft', onchange: (e) => { planeFilter = e.target.value; again(); } },
    h('option', { value: '' }, 'All aircraft'), S.planes.map((p) => h('option', { value: p.id }, p.registration)));
  planeSel.value = planeFilter;
  const monthSel = h('select', { class: 'compact', 'aria-label': 'Month', onchange: (e) => { monthFilter = e.target.value; again(); } },
    h('option', { value: '' }, 'All months'), months.map((m) => h('option', { value: m }, monthLabel(m))));
  monthSel.value = monthFilter;
  const onlyBox = h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: onlyMissing, onchange: (e) => { onlyMissing = e.target.checked; again(); } }), 'Only flights not in the log');

  const total = list.reduce((a, f) => a + Math.round((f.lastSeen - f.firstSeen) / 60), 0);
  const intro = h('p', 'muted', data.flights.length
    ? `${list.length} ${list.length === 1 ? 'flight' : 'flights'} OpenSky saw, ${hm(total)} in all. ${missingCount ? `${missingCount} ${missingCount === 1 ? 'is' : 'are'} not in the log.` : 'All of them are in the log.'} Times are UTC.`
    : 'No flights stored yet. They appear here after the nightly sync, or use Sync now under Settings, OpenSky.');

  const row = (f) => {
    const minutes = Math.round((f.lastSeen - f.firstSeen) / 60);
    const logged = !!f.loggedFlightId;
    const add = () => openEditor(null, { planeId: f.planeId, date: f.day, from: f.from, to: f.to, takeoff: utcHm(f.firstSeen), land: utcHm(f.lastSeen) });
    const field = (c) => (c ? h('span', { title: airfieldName(c) || '' }, c) : h('span', { class: 'muted', title: 'OpenSky could not tell' }, '?'));
    return h('tr', null,
      h('td', { class: 'mono' }, fmtDate(f.day)),
      ...(multi ? [h('td', null, planeReg(f.planeId))] : []),
      h('td', { class: 'mono' }, f.callsign || '–'),
      h('td', null, field(f.from), ' → ', field(f.to)),
      h('td', { class: 'mono' }, `${utcHm(f.firstSeen)}–${utcHm(f.lastSeen)}`),
      h('td', { class: 'mono r' }, hm(minutes)),
      h('td', null, f.trackStatus === 'ok'
        ? h('button', { class: 'btn small', type: 'button', onclick: () => openRoute(f) }, 'Route')
        : h('span', { class: 'muted', title: f.trackStatus === 'old' ? 'Only flights from the last two days have their track fetched' : '' }, TRACK[f.trackStatus] ?? f.trackStatus)),
      h('td', null, logged
        ? h('span', { class: 'pill ok', title: 'A logged flight on this aircraft overlaps these times' }, 'Logged')
        : h('div', 'log-status', h('span', { class: 'pill warn' }, 'Not logged'), h('button', { class: 'btn small primary', type: 'button', onclick: add }, 'Add flight'))));
  };

  const table = list.length > 0 && h('section', { class: 'ledger', 'aria-label': 'Flights OpenSky saw' },
    h('div', 'scroll', h('table', 'missingTable',
      h('thead', null, h('tr', null, ...['Date', ...(multi ? ['Aircraft'] : []), 'Callsign', 'Route', 'Seen (UTC)', 'Duration', 'Track', 'Log'].map((x) => h('th', { class: x === 'Duration' ? 'r' : null }, x)))),
      h('tbody', null, list.map(row)))));

  view.replaceChildren(h('div', 'wrap', ...[
    h('header', 'page-head', h('h1', null, 'Missing flights'), h('div', 'bar', multi && planeSel, monthSel, onlyBox)),
    intro,
    table || (data.flights.length ? h('p', 'muted', 'No flights match.') : null),
    h('p', { class: 'note' }, 'A flight counts as logged when a logged flight on the same aircraft overlaps OpenSky\'s times (within 20 minutes). Several OpenSky flights can belong to one entry, for example circuits with full-stop landings. OpenSky only hears aircraft near its receivers, so some flights never appear, and light aircraft at low level are often missed. ', h('a', { href: '#/settings/opensky' }, 'Sync and credits are in Settings, OpenSky'), '.'),
  ].filter(Boolean))); // the filter keeps a null from being printed as text
}
