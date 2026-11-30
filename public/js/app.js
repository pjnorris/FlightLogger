import { S, $, api, app, h, isAdmin, loadState, toast } from './common.js';
import * as log from './log.js';
import * as calendar from './calendar.js';
import * as settings from './settings.js';
import * as account from './account.js';
import * as gaps from './gaps.js';
import * as releasenotes from './releasenotes.js';
import * as feedback from './feedback.js';
import { openAbout } from './about.js';

const views = { log, calendar, gaps, settings, releasenotes, feedback, account };

function route() {
  const parts = (location.hash.replace(/^#\/?/, '') || 'log').split('/');
  let name = parts[0];
  if (!views[name] || ((name === 'settings' || name === 'gaps' || name === 'releasenotes' || name === 'feedback') && !isAdmin())) { name = 'log'; parts[0] = 'log'; }
  return { name, parts };
}

function renderChrome(name) {
  $('#brandSub').textContent = S.planes.filter((p) => p.active).map((p) => p.registration).join(' · ');
  const nav = $('#nav');
  nav.replaceChildren();
  nav.append(h('button', { class: 'btn primary nav-feedback', type: 'button', onclick: () => feedback.openFeedback(() => (route().name === 'feedback' ? app.rerender() : undefined)) }, 'Give feedback'));
  const links = [['log', 'Flight log'], ['calendar', 'Calendar']];
  if (isAdmin()) links.push(['gaps', 'Missing tacho'], ['settings', 'Settings'], ['releasenotes', 'Release notes'], ['feedback', 'Feedback']);
  links.push(['account', 'Account']);
  for (const [id, label] of links) {
    const a = h('a', { href: '#/' + id }, label);
    if (id === name) a.setAttribute('aria-current', 'page');
    if (id === 'gaps' && gaps.gapCount()) a.append(h('span', { class: 'badge', title: 'Gaps in the tacho' }, gaps.gapCount()));
    nav.append(a);
  }
  const who = $('#who');
  who.replaceChildren(
    h('div', null, h('b', null, S.me.name), h('br'), S.me.role === 'admin' ? 'Administrator' : 'Pilot'),
    h('button', { class: 'btn small', type: 'button', onclick: async () => { await api('/api/logout', 'POST'); location.href = '/login'; } }, 'Sign out'),
  );
}

let rendering = false;
async function render(reload = false) {
  if (rendering) return;
  rendering = true;
  try {
    if (reload) await loadState();
    const { name, parts } = route();
    document.title = { log: 'Flight log', calendar: 'Calendar', gaps: 'Missing tacho', settings: 'Settings', releasenotes: 'Release notes', feedback: 'Feedback', account: 'Account' }[name] + ' – Flight log';
    renderChrome(name);
    const view = $('#view');
    view.replaceChildren();
    await views[name].render(view, parts.slice(1));
  } catch (e) {
    toast(e.message, true);
  } finally { rendering = false; }
}

app.rerender = () => render(true);
window.addEventListener('hashchange', () => render(false));

// The logo opens the About box.
{
  const brand = $('#brand');
  brand.setAttribute('role', 'button');
  brand.tabIndex = 0;
  brand.title = 'About Flight Log';
  const show = () => openAbout($('#brandSub').textContent).catch((e) => toast(e.message, true));
  brand.addEventListener('click', show);
  brand.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); show(); } });
}

(async () => {
  try { await loadState(); } catch { return; }
  await render(false);
  // Pick up changes made elsewhere (other devices, scheduled sync) without disturbing dialogs.
  setInterval(() => { if (document.visibilityState === 'visible' && !document.querySelector('dialog[open]') && ['log', 'calendar'].includes(route().name)) render(true); }, 120000);
})();
