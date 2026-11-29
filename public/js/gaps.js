import { fmtDate, fmtTenths, tachoGaps } from '/calc.js';
import { S, h, plane, planeReg, userName } from './common.js';
import { openEditor } from './log.js';

/* Admin: tacho readings no entry accounts for. A gap is where a flight starts higher than the last one ended. */
let planeFilter = '';

const td = (cls, main, sub) => {
  const c = h('td', cls, h('span', 'm', main));
  if (sub != null) c.append(h('span', 's', sub));
  return c;
};

/** Who flew, when, and where, for the entry on either side of a gap. */
function side(f) {
  const who = userName(f.userId) + (f.kind === 'maintenance' ? ' (maintenance)' : '');
  const c = td('', who, `${fmtDate(f.date)} · ${f.from} → ${f.to}`);
  c.append(h('span', 's', `Tacho ${fmtTenths(f.tachoStart)} → ${fmtTenths(f.tachoEnd)}`));
  return c;
}

export function gapCount() {
  return tachoGaps(S.flights).length;
}

export async function render(view) {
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
    h('div', 'scroll', h('table', null,
      h('thead', null, h('tr', null,
        ...(multi ? [h('th', null, 'Aircraft')] : []),
        h('th', null, 'Flown before'), h('th', { class: 'r' }, 'Gap'), h('th', null, 'Flown after'), h('th', { class: 'r' }, h('span', { style: 'position:absolute;left:-9999px' }, 'Actions')))),
      h('tbody', null, gaps.map((g) => {
        const base = { planeId: g.planeId, tachoStart: g.fromT10, tachoEnd: g.toT10, date: g.before.date };
        return h('tr', null,
          ...(multi ? [td('', planeReg(g.planeId))] : []),
          side(g.before),
          td('r gap', fmtTenths(g.toT10 - g.fromT10) + ' h', `${fmtTenths(g.fromT10)} → ${fmtTenths(g.toT10)}`),
          side(g.after),
          h('td', 'r', h('div', 'row', 
            h('button', { class: 'btn small primary', type: 'button', onclick: () => openEditor(null, base) }, 'Add flight'),
            h('button', { class: 'btn small', type: 'button', onclick: () => openEditor(null, { ...base, kind: 'maintenance' }) }, 'Maintenance'))));
      })))));

  view.append(h('div', 'wrap', head, intro, table || null));
}
