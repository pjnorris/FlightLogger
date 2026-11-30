import { fmtDate } from '/calc.js';
import { h } from './common.js';
import { RELEASE_NOTES } from './release-notes.js';

/* Admin: release notes, one line per day. Opening a day closes the one that was open. */
export async function render(view) {
  const days = RELEASE_NOTES.map((d) => {
    const part = (title, cls, items) => items?.length ? h('div', 'rn-part',
      h('h3', { class: cls }, title), h('ul', null, items.map((t) => h('li', null, t)))) : null;
    const count = (n, label) => n ? h('span', 'rn-count', `${n} ${label}`) : null;
    return h('details', 'rn-day',
      h('summary', null, h('span', 'rn-date', fmtDate(d.date)), count(d.new?.length, 'new'), count(d.fixed?.length, 'fixed'), count(d.todo?.length, 'suggested')),
      h('div', 'rn-body', part("What's new", 'ok', d.new), part("What's fixed", 'ok', d.fixed), part("What's to come", 'warn', d.todo)));
  });
  for (const el of days) el.addEventListener('toggle', () => { if (el.open) for (const o of days) if (o !== el) o.open = false; });
  view.append(h('div', 'wrap',
    h('header', 'page-head', h('h1', null, 'Release notes')),
    h('section', 'panel', days.length ? h('div', 'rn-list', days) : h('p', { class: 'note' }, 'Nothing here yet.'))));
}
