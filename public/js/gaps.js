import { fmtDate, fmtTenths, tachoGaps } from '/calc.js';
import { S, api, h, plane, planeReg, toast, userName } from './common.js';
import { openEditor } from './log.js';

/* Admin: tacho readings no entry accounts for. A gap is where a flight starts higher than the last one ended. */
let planeFilter = '';

const lab = (el, label, cls) => { el.dataset.label = label; if (cls) el.classList.add(cls); return el; };
const td = (cls, main, sub) => {
  const c = h('td', cls, h('span', 'm', main));
  if (sub != null) c.append(h('span', 's', sub));
  return c;
};

/** Who flew, when, and where, for the entry on either side of a gap. */
function side(f, label) {
  const who = userName(f.userId) + (f.kind === 'maintenance' ? ' (maintenance)' : '');
  const c = td('', who, `${fmtDate(f.date)} · ${f.from} → ${f.to}`);
  c.append(h('span', 's', `Tacho ${fmtTenths(f.tachoStart)} → ${fmtTenths(f.tachoEnd)}`));
  c.dataset.label = label;
  c.classList.add(label === 'Flown before' ? 'gb' : 'ga');
  return c;
}

export function gapCount() {
  return tachoGaps(S.flights).length;
}

/** A notes box that saves itself as you type (shortly after you pause, and when you leave it). */
function noteBox(flightId, text) {
  const state = h('span', { class: 's note-state', role: 'status', 'aria-live': 'polite' });
  const box = h('textarea', { rows: 2, maxlength: 1000, class: 'gap-note', 'aria-label': 'Notes for this gap', placeholder: 'Add a note' }, text);
  let saved = text, timer = null, inflight = Promise.resolve();
  const save = () => {
    clearTimeout(timer); timer = null;
    const value = box.value.trim();
    if (value === saved) return;
    state.textContent = 'Saving…';
    inflight = inflight.then(() => api('/api/admin/gap-notes/' + flightId, 'PUT', { note: value }))
      .then(() => { saved = value; state.textContent = box.value.trim() === saved ? 'Saved' : 'Saving…'; })
      .catch((e) => { state.textContent = 'Not saved'; toast(e.message, true); });
  };
  box.addEventListener('input', () => { state.textContent = ''; clearTimeout(timer); timer = setTimeout(save, 600); });
  box.addEventListener('blur', save);
  const cell = h('td', 'gap-note-cell', box, state);
  cell.dataset.label = 'Notes'; cell.classList.add('gn');
  return cell;
}

export async function render(view) {
  const { notes } = await api('/api/admin/gap-notes');
  const all = tachoGaps(S.flights);
  const gaps = all.filter((g) => !planeFilter || g.planeId === planeFilter);
  const multi = S.planes.length > 1;

  const sel = h('select', { class: 'compact', 'aria-label': 'Aircraft', onchange: (e) => { planeFilter = e.target.value; view.replaceChildren(); render(view); } },
    h('option', { value: '' }, 'All aircraft'), S.planes.map((p) => h('option', { value: p.id }, p.registration)));
  sel.value = planeFilter;

  const missing = gaps.reduce((a, g) => a + (g.toT10 - g.fromT10), 0);
  const head = h('header', 'page-head', h('h1', null, 'Missing tacho'), multi && sel);
  const intro = h('p', { class: 'muted' },
    gaps.length
      ? `${gaps.length} ${gaps.length === 1 ? 'gap' : 'gaps'}, ${fmtTenths(missing)} tacho hours not accounted for. Each gap is tacho time between the end of one entry and the start of the next. Fill it with a flight or a maintenance flight.`
      : 'No gaps. Every entry starts where the one before it ended.');

  const table = gaps.length && h('section', { class: 'ledger', 'aria-label': 'Tacho gaps' },
    h('div', 'scroll', h('table', 'gapTable',
      h('thead', null, h('tr', null,
        ...(multi ? [h('th', null, 'Aircraft')] : []),
        h('th', null, 'Flown before'), h('th', { class: 'r' }, 'Gap'), h('th', null, 'Flown after'), h('th', { class: 'r' }, h('span', { style: 'position:absolute;left:-9999px' }, 'Actions')), h('th', null, 'Notes'))),
      h('tbody', null, gaps.map((g) => {
        const base = { planeId: g.planeId, tachoStart: g.fromT10, tachoEnd: g.toT10, date: g.before.date };
        return h('tr', null,
          ...(multi ? [lab(td('', planeReg(g.planeId)), 'Aircraft', 'gp')] : []),
          side(g.before, 'Flown before'),
          lab(td('r gap', fmtTenths(g.toT10 - g.fromT10) + ' h', `${fmtTenths(g.fromT10)} → ${fmtTenths(g.toT10)}`), 'Gap', 'gg'),
          side(g.after, 'Flown after'),
          h('td', { class: 'r gapActions', 'data-label': '' }, h('div', 'row', 
            h('button', { class: 'btn small primary', type: 'button', onclick: () => openEditor(null, base) }, 'Add flight'),
            h('button', { class: 'btn small', type: 'button', onclick: () => openEditor(null, { ...base, kind: 'maintenance' }) }, 'Maintenance'))),
          noteBox(g.after.id, notes[g.after.id] ?? ''));
      })))));

  view.append(h('div', 'wrap', head, intro, table || null));
}
