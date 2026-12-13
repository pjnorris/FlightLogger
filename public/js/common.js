/* Shared helpers: DOM builder, API client, app state, dialogs and form builder. */
export const $ = (s, root = document) => root.querySelector(s);

/** h('div', {class:'x', onclick}, child, 'text', ...) */
export function h(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  if (typeof attrs === 'string') e.className = attrs;
  else if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (v == null || v === false) continue;
      if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k === 'value') e.value = v;
      else if (v === true) e.setAttribute(k, '');
      else e.setAttribute(k, v);
    }
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
}

export async function api(path, method = 'GET', body) {
  const opts = { method, headers: {} };
  if (body instanceof Blob) { opts.headers['Content-Type'] = 'application/octet-stream'; opts.body = body; } // a file, sent as it is
  else if (method !== 'GET' && method !== 'DELETE') { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body ?? {}); }
  let r;
  try { r = await fetch(path, opts); } catch { throw new Error('Cannot reach the server.'); }
  if (r.status === 401) { location.href = '/login'; throw new Error('Not signed in.'); }
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = new Error(data.error || `Request failed (HTTP ${r.status}${r.statusText ? ' ' + r.statusText : ''}). If you use a reverse proxy, check its timeout and error pages; the app log has details.`); e.code = data.code; e.data = data; throw e; }
  return data;
}

/* ---------- shared state, loaded from /api/state ---------- */
export const S = { me: null, planes: [], users: [], flights: [], maintenance: [] };
export const isAdmin = () => S.me?.role === 'admin';

export async function loadState() {
  Object.assign(S, await api('/api/state'));
}
export const userName = (id) => S.users.find((u) => u.id === id)?.name ?? 'Unknown';
export const plane = (id) => S.planes.find((p) => p.id === id);
export const planeReg = (id) => plane(id)?.registration ?? '–';
/** Aircraft offered for booking and for new flights: active and bookable, for everyone (admins included). */
export const activePlanes = () => S.planes.filter((p) => p.active && p.bookable !== false);
/** Aircraft that can be booked now: active, bookable and not grounded by an open unserviceable defect. */
export const flyablePlanes = () => activePlanes().filter((p) => !p.unserviceable);
/** Why booking is closed (every aircraft is unserviceable), or '' when something can be booked. */
export function bookingClosed() {
  const all = activePlanes();
  if (!all.length || all.some((p) => !p.unserviceable)) return '';
  return `${all.map((p) => p.registration).join(', ')} ${all.length === 1 ? 'is' : 'are'} unserviceable: no bookings until the defect is fixed.`;
}
/** The aircraft an admin marked as the default, if it can be booked. */
export const defaultPlaneId = () => S.planes.find((p) => p.isDefault && p.active && p.bookable !== false)?.id ?? '';
/**
 * Returns the default aircraft the first time this browser sees it (or sees it change), so a new default
 * reaches everyone once, without overriding a choice they make afterwards. Returns '' otherwise.
 */
export function newDefaultPlane(key) {
  const id = defaultPlaneId();
  try {
    const k = 'fl.seenDefault.' + key;
    if (!id || localStorage.getItem(k) === id) return '';
    localStorage.setItem(k, id);
  } catch { /* storage unavailable: fall through and use it */ }
  return id;
}
export const activeUsers = () => S.users.filter((u) => !u.status || u.status === 'active');

/* ---------- airfield names (ICAO -> name), from /airfields.json ---------- */
let airfields = null;
let airfieldPos = {};
export async function loadAirfields() {
  if (airfields) return;
  const get = (u) => fetch(u).then((r) => (r.ok ? r.json() : {})).catch(() => ({}));
  [airfields, airfieldPos] = await Promise.all([get('/airfields.json'), get('/airfield-pos.json')]);
}
/** ICAO -> [latitude, longitude], for the night-hours calculation. */
export const airfieldPositions = () => airfieldPos;
/** Short name for an ICAO code, or '' when unknown. */
export const airfieldName = (code) =>
  (airfields?.[String(code || '').toUpperCase()] ?? '').replace(/\s+(International\s+)?(Airport|Aerodrome|Airfield|Airstrip)$/i, '');

/** "EGLK – Blackbushe Airport" for a known code, else the code itself. */
export function airfieldLabel(code) {
  const c = String(code || '').trim().toUpperCase();
  return airfields?.[c] ? `${c} – ${airfields[c]}` : c;
}
/** The ICAO code from what is in an airfield box: a leading 4-letter code (full entry), else the text as typed. */
export function airfieldCode(text) {
  const t = String(text || '').trim();
  const m = /^([A-Za-z]{4})(?:\s|$)/.exec(t);
  return (m ? m[1] : t).toUpperCase();
}

/** Airfields matching text typed so far, by ICAO code or name: [{code, name}], best first. */
export function searchAirfields(text, limit = 8) {
  const q = String(text || '').trim().toLowerCase();
  if (!airfields || q.length < 2) return [];
  const hits = [];
  for (const [code, name] of Object.entries(airfields)) {
    const c = code.toLowerCase(), n = name.toLowerCase();
    const score = c === q ? 0 : c.startsWith(q) ? 1 : n.startsWith(q) ? 2 : n.includes(' ' + q) ? 3 : n.includes(q) ? 4 : -1;
    if (score >= 0) hits.push({ code, name, score });
  }
  hits.sort((a, b) => a.score - b.score || a.code.localeCompare(b.code));
  return hits.slice(0, limit);
}

/* ---------- dates ---------- */
const p2 = (n) => String(n).padStart(2, '0');
export const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`; };
export const monthNow = () => todayISO().slice(0, 7);
export function addMonth(key, n) {
  const [y, m] = key.split('-').map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}`;
}
export function monthLabel(key) {
  const [y, m] = key.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}
export const fmtDateTime = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)} ${s.slice(11, 16)}` : '–');
/** A start and end as text. Whole days (00:00 to 23:59) show as dates only: ["01/11/2026", "29/11/2026"]. */
export function fmtRange(start, end) {
  const whole = !!start && !!end && start.slice(11, 16) === '00:00' && end.slice(11, 16) === '23:59';
  return whole ? [fmtDateTime(start).slice(0, 10), fmtDateTime(end).slice(0, 10)] : [fmtDateTime(start), fmtDateTime(end)];
}

/* ---------- feedback ---------- */
let toastTimer;
export function toast(msg, bad = false) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false; t.classList.toggle('bad', bad);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, bad ? 7000 : 3500);
}

/** A phone, upright or on its side. Must match the media query that loads mobile.css in index.html. */
export const PHONE_QUERY = '(max-width: 760px), (max-height: 500px) and (max-width: 950px)';
export const isPhone = () => matchMedia(PHONE_QUERY).matches;

/* ---------- generic dialog ---------- */
/**
 * modal({title, body, actions:[{label, kind:'primary'|'danger'|'', onClick(api), spacer}]})
 * onClick may be async; returning false keeps the dialog open. api.error(msg) shows a message.
 */
export function modal({ title, body, actions = [], onClose, wide = false }) {
  const dlg = h('dialog', { 'aria-label': title, class: wide ? 'wide' : null });
  const err = h('div', { class: 'err', role: 'alert' });
  const foot = h('div', 'dlg-foot');
  const control = {
    dlg,
    close() { dlg.close(); },
    error(msg) { err.textContent = msg || ''; },
  };
  const buttons = actions.map((a) => {
    const b = h('button', { class: 'btn ' + (a.kind || '') + (a.spacer ? ' spacer' : ''), type: 'button', hidden: a.hidden }, a.label);
    b.addEventListener('click', async () => {
      control.error('');
      b.disabled = true;
      try {
        const keep = await a.onClick?.(control, b);
        if (keep !== false && a.closes !== false) dlg.close();
      } catch (e) { control.error(e.message); }
      finally { b.disabled = false; }
    });
    foot.append(b);
    return b;
  });
  control.buttons = buttons;
  // On phones the title takes the focus when the dialog opens. Otherwise the browser focuses the first field, which
  // opens a list's picker or the keyboard before anything has been tapped.
  const phone = isPhone();
  dlg.append(h('div', 'dlg-head', h('h2', { text: title, tabindex: phone ? '-1' : null, autofocus: phone })), h('div', 'dlg-body', body, err), foot);
  dlg.addEventListener('close', () => { dlg.remove(); onClose?.(); });
  document.body.append(dlg);
  dlg.showModal();
  return control;
}

export const cancelAction = { label: 'Cancel', kind: '' };

export function confirmDialog(title, message, confirmLabel, onConfirm) {
  return modal({ title, body: h('p', { text: message }), actions: [cancelAction, { label: confirmLabel, kind: 'danger', onClick: onConfirm }] });
}

/* ---------- form builder ---------- */
/**
 * fields: [{key,label,type,value,span,options:[[v,l]],hint,required,step,min,placeholder,autocomplete}]
 * types: text email password number date time datetime-local select checkbox textarea
 */
export function form(fields, cols = 4) {
  const inputs = {};
  const grid = h('div', { class: 'grid' + (cols === 2 ? ' g2' : '') });
  for (const f of fields) {
    let input;
    const id = 'ff-' + f.key + '-' + Math.random().toString(36).slice(2, 7);
    if (f.type === 'select') {
      input = h('select', { id }, (f.options || []).map(([v, l]) => h('option', { value: v }, l)));
      input.value = f.value ?? '';
    } else if (f.type === 'textarea') {
      input = h('textarea', { id, maxlength: f.max || 500 });
      input.value = f.value ?? '';
    } else if (f.type === 'datetime') {
      input = h('input', { id, type: 'text', readonly: true, autocomplete: 'off', placeholder: 'dd/mm/yyyy hh:mm' });
      dateTimeBox(input, { min: f.min, minuteStep: f.minuteStep });
      input.value = f.value ?? '';
    } else if (f.type === 'date') {
      input = h('input', { id, type: 'text', readonly: true, autocomplete: 'off', placeholder: 'dd/mm/yyyy' });
      dateTimeBox(input, { mode: 'date', min: f.min });
      input.value = f.value ?? '';
    } else {
      input = h('input', { id, type: f.type || 'text', step: f.step, min: f.min, max: f.max, placeholder: f.placeholder, autocomplete: f.autocomplete || 'off', spellcheck: 'false' });
      if (f.type === 'checkbox') input.checked = !!f.value; else input.value = f.value ?? '';
    }
    if (f.disabled) input.disabled = true;
    if (f.type === 'number' && f.step === '0.01') twoDecimals(input);
    inputs[f.key] = input;
    const label = h('label', { for: id }, f.label);
    const wrap = f.type === 'checkbox'
      ? h('div', { class: 'field span' + (f.span || 4), style: 'justify-content:' + (f.hint ? 'flex-start' : 'flex-end') }, h('label', { class: 'check', for: id }, input, f.label), f.hint && h('span', { class: 'hint' }, f.hint))
      : h('div', { class: 'field span' + (f.span || 4) }, label, input, f.hint && h('span', { class: 'hint' }, f.hint));
    if (f.hidden) wrap.hidden = true;
    grid.append(wrap);
  }
  return {
    el: grid, inputs,
    values() {
      const out = {};
      for (const [k, i] of Object.entries(inputs)) out[k] = i.type === 'checkbox' ? i.checked : i.value;
      return out;
    },
  };
}

export const pounds = (p) => (p / 100).toFixed(2);
/** Show money in a box with two decimal places when the user leaves it ("180" -> "180.00"). */
export function twoDecimals(input) {
  input.addEventListener('blur', () => {
    const n = Number(input.value);
    if (input.value.trim() !== '' && Number.isFinite(n) && n >= 0) input.value = n.toFixed(2);
  });
}
export const optionsOf = (list, label) => list.map((x) => [x.id, label(x)]);

/** Set by app.js so any view can ask for a fresh state load and redraw. */
export const app = { async rerender() {} };

/* ---------- date and time picker: the same in every browser ---------- */
/** A year of months to pick from: heading with year arrows, then 12 month buttons. `cur` is YYYY-MM. */
function yearGrid(year, cur, setYear, pick) {
  const today = todayISO().slice(0, 7);
  return [
    h('div', 'dtp-head',
      h('button', { type: 'button', class: 'btn small', 'aria-label': 'Previous year', onclick: () => setYear(year - 1) }, '‹'),
      h('b', null, String(year)),
      h('button', { type: 'button', class: 'btn small', 'aria-label': 'Next year', onclick: () => setYear(year + 1) }, '›')),
    h('div', 'dtp-months', MONTHS.map((name, i) => {
      const key = `${year}-${pad(i + 1)}`;
      return h('button', { type: 'button', class: 'd' + (key === cur ? ' on' : '') + (key === today ? ' today' : ''), onclick: () => pick(key) }, name.slice(0, 3));
    })),
  ];
}

/** Opens a year view under `anchor` to choose a month (the Flight log and Calendar month labels). */
export function monthPopup(anchor, cur, onPick) {
  document.querySelector('.dtp.monthpop')?.remove();
  const pop = h('div', { class: 'dtp monthpop', role: 'dialog', 'aria-label': 'Choose a month' });
  let year = Number(cur.slice(0, 4));
  const close = () => { pop.remove(); document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  const away = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) close(); };
  const esc = (e) => { if (e.key === 'Escape') close(); };
  const render = () => pop.replaceChildren(...yearGrid(year, cur, (y) => { year = y; render(); }, (key) => { close(); onPick(key); }));
  render();
  (anchor.closest('dialog') ?? document.body).append(pop);
  const r = anchor.getBoundingClientRect();
  pop.style.left = Math.max(8, Math.min(r.left, innerWidth - pop.offsetWidth - 8)) + 'px';
  const below = r.bottom + 4;
  pop.style.top = (below + pop.offsetHeight > innerHeight ? Math.max(8, r.top - pop.offsetHeight - 4) : below) + 'px';
  setTimeout(() => { document.addEventListener('mousedown', away); document.addEventListener('keydown', esc); }, 0);
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const pad = (n) => String(n).padStart(2, '0');

/**
 * Turns a readonly text input into a picker that looks the same everywhere.
 * opts.mode 'datetime' (default): value 'YYYY-MM-DDTHH:MM', shown dd/mm/yyyy hh:mm.
 * opts.mode 'date': value 'YYYY-MM-DD', shown dd/mm/yyyy.   opts.mode 'time': value 'HH:MM' (24-hour).
 * opts.min is the earliest selectable day. opts.clearable adds a Clear button. input.value reads and writes the raw value.
 */
/**
 * Wire an "All day" tick box to a start and end date-time pair. Ticked, the start snaps to 00:00 and the end to 23:59
 * of its own day, and stays snapped when a different day is picked. Starts ticked when the existing range already covers whole days.
 */
export function allDayToggle(startInput, endInput, box) {
  const snap = () => {
    if (!box.checked) return;
    if (startInput.value) startInput.value = startInput.value.slice(0, 10) + 'T00:00';
    let endDay = (endInput.value || startInput.value).slice(0, 10);
    if (startInput.value && endDay < startInput.value.slice(0, 10)) endDay = startInput.value.slice(0, 10); // the end never falls before the start
    if (endDay) endInput.value = endDay + 'T23:59';
    startInput.dispatchEvent(new Event('input', { bubbles: true }));
    endInput.dispatchEvent(new Event('input', { bubbles: true }));
  };
  box.checked = !!startInput.value && startInput.value.slice(11, 16) === '00:00' && endInput.value.slice(11, 16) === '23:59';
  const look = () => { startInput.setDateOnly?.(box.checked); endInput.setDateOnly?.(box.checked); }; // no hh:mm while it is all day
  look();
  box.addEventListener('change', look);
  box.addEventListener('change', snap);
  startInput.addEventListener('change', snap);
  endInput.addEventListener('change', snap);
}

export function dateTimeBox(input, opts = {}) {
  const mode = opts.mode ?? 'datetime';
  const hasDate = mode !== 'time', hasTime = mode !== 'date';
  const clearable = opts.clearable ?? mode !== 'datetime';
  const step = opts.minuteStep ?? 1; // minute buttons shown every `step` minutes
  const proto = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  let iso = '';
  let dateOnly = false; // set by setDateOnly(): a date-time box that shows and asks for the day only (an "All day" entry)
  const fmt = (v) => {
    if (!v) return '';
    if (mode === 'time') return v;
    const d = `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}`;
    return mode === 'date' || dateOnly ? d : `${d} ${v.slice(11, 16)}`;
  };
  const show = (v) => proto.set.call(input, fmt(v));
  Object.defineProperty(input, 'value', { get: () => iso, set: (v) => { iso = v || ''; show(iso); }, configurable: true });
  input.setDateOnly = (on) => { dateOnly = !!on; show(iso); input.placeholder = dateOnly ? 'dd/mm/yyyy' : { datetime: 'dd/mm/yyyy hh:mm', date: 'dd/mm/yyyy', time: 'hh:mm' }[mode]; };
  input.classList.add('dtp-input');
  const typeable = mode === 'time' && !matchMedia('(pointer: coarse)').matches; // time boxes can also be typed into: 0930, 9:30 or 09:30
  input.readOnly = !typeable;
  input.autocomplete = 'off';
  if (!input.placeholder) input.placeholder = { datetime: 'dd/mm/yyyy hh:mm', date: 'dd/mm/yyyy', time: 'hh:mm' }[mode];
  if (matchMedia('(pointer: coarse)').matches) input.setAttribute('inputmode', 'none'); // touch screens use the picker, not the keyboard

  const minDay = opts.min ? opts.min.slice(0, 10) : '';
  let view = ''; // YYYY-MM being shown
  let yearMode = false; // the heading was tapped: show the twelve months of a year
  let preview = null; // time boxes: the hour and minute being typed, shown selected in the picker before they are committed
  const pop = h('div', { class: 'dtp', hidden: true, role: 'dialog', 'aria-label': 'Choose ' + (mode === 'time' ? 'a time' : mode === 'date' ? 'a date' : 'date and time') });

  const commit = (next) => {
    iso = next; preview = null; show(iso);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  // current parts, with sensible defaults when empty
  const parts = () => {
    if (mode === 'time') return preview ?? { date: '', hh: iso.slice(0, 2) || '', mm: iso.slice(3, 5) || '' };
    const v = iso || `${minDay || todayISO()}T09:00`;
    return { date: v.slice(0, 10), hh: v.slice(11, 13) || '09', mm: v.slice(14, 16) || '00' };
  };
  const join = (date, hh, mm) => (mode === 'time' ? `${hh}:${mm}` : mode === 'date' ? date : `${date}T${hh}:${mm}`);

  const calendar = () => {
    const { date } = parts();
    const [y, m] = view.split('-').map(Number);
    if (yearMode) return yearGrid(y, view, (ny) => { view = `${ny}-${pad(m)}`; render(); }, (key) => { view = key; yearMode = false; render(); });
    const first = new Date(y, m - 1, 1);
    const lead = (first.getDay() + 6) % 7;
    const count = Math.ceil((lead + new Date(y, m, 0).getDate()) / 7) * 7;
    const days = Array.from({ length: count }, (_, i) => new Date(y, m - 1, 1 - lead + i));
    const today = todayISO();
    const go = (n) => { view = addMonth(view, n); render(); };
    return [
      h('div', 'dtp-head',
        h('button', { type: 'button', class: 'btn small', 'aria-label': 'Previous month', onclick: () => go(-1) }, '‹'),
        h('button', { type: 'button', class: 'dtp-title', 'aria-label': 'Choose a month or year', onclick: () => { yearMode = true; render(); } }, `${MONTHS[m - 1]} ${y}`),
        h('button', { type: 'button', class: 'btn small', 'aria-label': 'Next month', onclick: () => go(1) }, '›')),
      h('div', 'dtp-grid', ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => h('span', 'dow', d[0])),
        days.map((d) => {
          const ds = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
          return h('button', {
            type: 'button', disabled: !!minDay && ds < minDay, 'aria-label': ds,
            class: 'd' + (iso && ds === date ? ' on' : '') + (ds === today ? ' today' : '') + (d.getMonth() + 1 !== m ? ' out' : ''),
            onclick: () => {
              const p = parts();
              commit(join(ds, p.hh, p.mm));
              view = ds.slice(0, 7);
              if (mode === 'date' || dateOnly) close(); else render();
            },
          }, String(d.getDate()));
        })),
    ];
  };

  const clock = () => {
    const { hh, mm } = parts();
    const pick = (kind, v) => {
      const p = parts();
      const nh = kind === 'h' ? v : p.hh || '00', nm = kind === 'm' ? v : p.mm || '00';
      commit(join(p.date, nh, nm));
      if (mode === 'time' && kind === 'm') close(); // hour then minute completes a time
      else render();
    };
    const cell = (kind, v, on) => h('button', { type: 'button', class: 'd' + (on ? ' on' : ''), onclick: () => pick(kind, v) }, v);
    return [
      h('div', 'dtp-label', 'Hour (24h)'),
      h('div', 'dtp-hours', Array.from({ length: 24 }, (_, i) => cell('h', pad(i), pad(i) === hh))),
      h('div', 'dtp-label', 'Minute'),
      h('div', 'dtp-mins' + (step > 1 ? ' q' : ''), Array.from({ length: Math.floor(60 / step) }, (_, i) => cell('m', pad(i * step), pad(i * step) === mm))),
    ];
  };

  const render = () => {
    const foot = h('div', 'dtp-time',
      clearable && h('button', { type: 'button', class: 'btn small', onclick: () => { commit(''); close(); } }, 'Clear'),
      h('span'),
      mode !== 'date' && !dateOnly && h('button', { type: 'button', class: 'btn small primary', onclick: close }, 'Done'));
    const showTime = hasTime && !dateOnly;
    pop.replaceChildren(...(hasDate ? calendar() : []), ...(showTime ? clock() : []), foot);
    pop.classList.toggle('dtp-wide', hasDate && showTime);
  };

  const place = () => {
    const r = input.getBoundingClientRect();
    pop.style.left = Math.max(8, Math.min(r.left, innerWidth - pop.offsetWidth - 8)) + 'px';
    const below = r.bottom + 4;
    pop.style.top = (below + pop.offsetHeight > innerHeight ? Math.max(8, r.top - pop.offsetHeight - 4) : below) + 'px';
  };
  function open() {
    if (!pop.hidden || input.disabled) return;
    view = (iso || `${minDay || todayISO()}`).slice(0, 7); yearMode = false;
    if (mode === 'time') view = todayISO().slice(0, 7);
    render();
    (input.closest('dialog') ?? document.body).append(pop); // a modal dialog sits in the top layer, so the picker must live inside it
    pop.hidden = false; place();
    setTimeout(() => document.addEventListener('mousedown', away), 0);
  }
  function close() { preview = null; pop.hidden = true; document.removeEventListener('mousedown', away); }
  function away(e) { if (!pop.contains(e.target) && e.target !== input) close(); }

  // Opens on click or Enter, not on focus: a dialog focuses its first field by itself and must not pop the picker open.
  input.addEventListener('click', open);
  pop.addEventListener('mousedown', (e) => e.preventDefault()); // clicks inside keep the focus on the box
  input.addEventListener('blur', (e) => { if (!pop.contains(e.relatedTarget)) close(); });
  /** Turns what was typed into HH:MM, or null if it is not a time. */
  const parseTyped = (t) => {
    const m = t.trim().match(/^(\d{1,2})[:.]?(\d{2})$/) || t.trim().match(/^(\d{1,2})$/);
    if (!m) return null;
    const hh = Number(m[1]), mm = Number(m[2] ?? 0);
    return hh > 23 || mm > 59 ? null : `${pad(hh)}:${pad(mm)}`;
  };
  const applyTyped = () => {
    const t = proto.get.call(input);
    if (t === fmt(iso)) return;
    if (!t.trim()) { commit(''); return; }
    const v = parseTyped(t);
    if (v) commit(v); else show(iso); // not a time: put back what was there
  };
  if (typeable) {
    input.addEventListener('input', (e) => {
      if (!e.isTrusted) return; // only what the person types, not our own updates
      const t = proto.get.call(input).trim();
      const m = /^\d{3}$/.test(t) ? [0, t.slice(0, 1), t.slice(1)] : t.match(/^(\d{1,2})[:.]?(\d{0,2})$/);
      const hh = m && Number(m[1]) <= 23 ? pad(Number(m[1])) : '';
      const mm = m && m[2] && Number(m[2]) <= 59 && m[2].length === 2 ? m[2] : '';
      preview = hh ? { date: '', hh, mm } : null;
      if (!pop.hidden) render();
    });
    input.addEventListener('blur', applyTyped);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); applyTyped(); close(); }
    });
  }
  input.addEventListener('keydown', (e) => {
    if (typeable) { if (e.key === 'Escape' && !pop.hidden) { e.preventDefault(); e.stopPropagation(); close(); } else if (e.key === 'ArrowDown') { e.preventDefault(); open(); } return; }
    if (e.key === 'Escape' && !pop.hidden) { e.preventDefault(); e.stopPropagation(); close(); }
    else if (e.key === 'Enter' || e.key === ' ' || e.key === 'ArrowDown') { e.preventDefault(); open(); }
    else if ((e.key === 'Backspace' || e.key === 'Delete') && clearable) { e.preventDefault(); commit(''); }
  });
  // remove the picker with its dialog
  new MutationObserver(() => { if (!input.isConnected) { close(); pop.remove(); } }).observe(document.body, { childList: true, subtree: true });
}

/* ---------- small line icons (fixed markup, no user data) ---------- */
const GLYPHS = {
  edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9a2.1 2.1 0 0 0-3-3L5 17z"/><path d="M14 7l3 3"/></svg>',
  logten: '<svg viewBox="0 0 24 24"><path d="M12 15V4"/><path d="M8 8l4-4 4 4"/><path d="M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4"/></svg>',
};
export function iconButton(kind, label, onclick, cls = '') {
  const b = h('button', { class: 'rowbtn icon ' + cls, type: 'button', 'aria-label': label, title: label, onclick });
  b.innerHTML = GLYPHS[kind];
  return b;
}

// A read-only calculated field never takes the focus, whatever way it is reached (click, label, touch).
document.addEventListener('focusin', (e) => { const t = e.target; if (t instanceof HTMLInputElement && t.readOnly && !t.classList.contains('dtp-input')) t.blur(); });

/* On a phone every dialog is a bottom sheet: drag its top (the handle and title) down to close it. */
{
  const phone = matchMedia('(max-width: 760px), (max-height: 500px) and (max-width: 950px)');
  let drag = null;
  const setY = (dlg, y, ms) => { dlg.style.transition = ms ? `transform ${ms}ms ease-out` : 'none'; dlg.style.transform = y ? `translateY(${y}px)` : ''; };
  document.addEventListener('pointerdown', (e) => {
    const head = phone.matches && e.target instanceof Element ? e.target.closest('.dlg-head') : null;
    const dlg = head?.closest('dialog[open]');
    if (!dlg || (e.pointerType === 'mouse' && e.button !== 0)) return;
    drag = { dlg, head, id: e.pointerId, y0: e.clientY, dy: 0, t0: e.timeStamp };
    head.setPointerCapture(e.pointerId);
  });
  document.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    drag.dy = Math.max(0, e.clientY - drag.y0);
    setY(drag.dlg, drag.dy);
  });
  const end = (e) => {
    if (!drag || e.pointerId !== drag.id) return;
    const { dlg, dy, t0 } = drag; drag = null;
    const fast = dy > 40 && dy / Math.max(1, e.timeStamp - t0) > 0.6; // a quick flick down also closes
    if (e.type !== 'pointercancel' && (dy > 110 || fast)) {
      setY(dlg, dlg.offsetHeight, 160);
      setTimeout(() => {
        dlg.style.transform = ''; dlg.style.transition = '';
        if (dlg.dispatchEvent(new Event('cancel', { cancelable: true }))) dlg.close();
      }, 160);
    } else setY(dlg, 0, 180);
  };
  document.addEventListener('pointerup', end);
  document.addEventListener('pointercancel', end);
}

/**
 * Full-screen image viewer. `images` is a list of { src, name }; starts at `index`. Previous / next (buttons, arrow keys,
 * swipe) when there are several; closes with the button, Esc or a click outside the picture.
 */
export function imageViewer(images, index = 0) {
  if (!images.length) return;
  let i = Math.min(Math.max(index, 0), images.length - 1);
  const img = h('img', { class: 'iv-img', alt: '' });
  const cap = h('div', 'iv-cap');
  const many = images.length > 1;
  const show = () => {
    img.src = images[i].src; img.alt = images[i].name || 'Image';
    cap.textContent = (images[i].name || '') + (many ? `  ·  ${i + 1} of ${images.length}` : '');
  };
  const step = (d) => { if (many) { i = (i + d + images.length) % images.length; show(); } };
  const btn = (cls, label, text, fn) => h('button', { type: 'button', class: 'iv-btn ' + cls, 'aria-label': label, title: label, onclick: (e) => { e.stopPropagation(); fn(); } }, text);
  const dlg = h('dialog', { class: 'image-viewer', 'aria-label': 'Image' },
    h('div', 'iv-stage', img),
    btn('iv-close', 'Close', '✕', () => dlg.close()),
    many && btn('iv-prev', 'Previous image', '‹', () => step(-1)),
    many && btn('iv-next', 'Next image', '›', () => step(1)),
    cap);
  // A click anywhere but the picture or a button closes it.
  dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.classList.contains('iv-stage')) dlg.close(); });
  dlg.addEventListener('keydown', (e) => { if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'ArrowRight') step(1); });
  let x0 = null;
  dlg.addEventListener('touchstart', (e) => { x0 = e.touches.length === 1 ? e.touches[0].clientX : null; }, { passive: true });
  dlg.addEventListener('touchend', (e) => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 50) step(dx < 0 ? 1 : -1); x0 = null; });
  dlg.addEventListener('close', () => dlg.remove());
  show();
  document.body.append(dlg);
  dlg.showModal();
  dlg.querySelector('.iv-close').focus();
}
/** A plain click on one of these links opens the viewer; Ctrl/Cmd/middle click still opens a new tab. */
export function viewerLinks(links) {
  const list = links.map((a) => ({ src: a.href, name: a.title.replace(/ \(open full size\)$/, '') }));
  links.forEach((a, n) => a.addEventListener('click', (e) => {
    if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault(); imageViewer(list, n);
  }));
  return links;
}
