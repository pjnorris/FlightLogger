import { S, $, api, app, h, isAdmin, loadState, toast } from './common.js';
import * as log from './log.js';
import * as calendar from './calendar.js';
import * as settings from './settings.js';
import * as account from './account.js';
import * as gaps from './gaps.js';

const views = { log, calendar, gaps, settings, account };

function route() {
  const parts = (location.hash.replace(/^#\/?/, '') || 'log').split('/');
  let name = parts[0];
  if (!views[name] || ((name === 'settings' || name === 'gaps') && !isAdmin())) { name = 'log'; parts[0] = 'log'; }
  return { name, parts };
}

function renderChrome(name) {
  $('#brandSub').textContent = S.planes.filter((p) => p.active).map((p) => p.registration).join(' · ');
  const nav = $('#nav');
  nav.replaceChildren();
  const links = [['log', 'Flight log'], ['calendar', 'Calendar']];
  if (isAdmin()) links.push(['gaps', 'Missing tacho'], ['settings', 'Settings']);
  links.push(['account', 'Account']);
  for (const [id, label] of links) {
    const a = h('a', { href: '#/' + id }, label);
    if (id === name) a.setAttribute('aria-current', 'page');
    if (id === 'gaps' && gaps.gapCount()) a.append(h('span', { class: 'badge', title: 'Gaps in the tacho' }, gaps.gapCount()));
    if (id === 'settings' && S.pendingApprovals) a.append(h('span', { class: 'badge', title: 'Waiting for approval' }, S.pendingApprovals));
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
    document.title = { log: 'Flight log', calendar: 'Calendar', gaps: 'Missing tacho', settings: 'Settings', account: 'Account' }[name] + ' – Flight log';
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

(async () => {
  try { await loadState(); } catch { return; }
  await render(false);
  // Pick up changes made elsewhere (other devices, scheduled sync) without disturbing dialogs.
  setInterval(() => { if (document.visibilityState === 'visible' && !document.querySelector('dialog[open]') && ['log', 'calendar'].includes(route().name)) render(true); }, 120000);
})();
