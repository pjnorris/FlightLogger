import { S, $, api, app, h, isAdmin, loadState, toast, PHONE_QUERY } from './common.js';
import * as log from './log.js';
import * as calendar from './calendar.js';
import * as settings from './settings.js';
import * as account from './account.js';
import * as gaps from './gaps.js';
import * as missing from './missing.js';
import * as releasenotes from './releasenotes.js';
import * as feedback from './feedback.js';
import * as reports from './reports.js';
import * as audit from './audit.js';
import * as notices from './notices.js';
import * as defects from './defects.js';
import * as help from './help.js';
import { openAbout } from './about.js';

const views = { notices, noticeadmin: { render: notices.renderAdmin }, defects, log, calendar, gaps, missing, settings, reports, audit, releasenotes, feedback, account, help };
const ADMIN_ONLY = new Set(['settings', 'gaps', 'missing', 'reports', 'audit', 'releasenotes', 'feedback', 'noticeadmin']);
/** The tab bar on phones; the rest are under More. */
const TABS = ['notices', 'log', 'calendar'];

function route() {
  // Home (notices and open defects) is the first page after signing in (and whenever the app opens without a page in the address).
  const parts = (location.hash.replace(/^#\/?/, '') || 'notices').split('/');
  let name = parts[0] === 'home' ? (parts[0] = 'notices') : parts[0]; // #/home works too
  if (!views[name] || (ADMIN_ONLY.has(name) && !isAdmin())) { name = 'notices'; parts[0] = 'notices'; }
  return { name, parts };
}

/* Help: at the bottom of the menu, apart from the rest. It opens to list the guide's topics (the administrator guide too, for administrators). */
const HELP_OPEN = 'help.menuOpen';
function renderHelpMenu(name) {
  const box = $('#helpMenu');
  const topic = name === 'help' ? (location.hash.split('/')[2] ?? '') : null;
  const open = name === 'help' || localStorage.getItem(HELP_OPEN) === '1';
  const list = h('div', { class: 'help-menu-list', id: 'helpMenuList', hidden: !open },
    h('a', { href: '#/help', 'aria-current': topic === '' ? 'page' : null }, 'Contents and search'),
    help.visibleGuides().flatMap((g) => [
      help.visibleGuides().length > 1 ? h('div', 'help-menu-guide', g.title) : null,
      ...help.visibleTopics().filter((t) => t.guide === g.id).map((t) => h('a', { href: '#/help/' + t.id, 'aria-current': topic === t.id ? 'page' : null }, t.short ?? t.title)),
    ]));
  const toggle = h('button', {
    type: 'button', class: 'help-menu-toggle', 'aria-expanded': String(open), 'aria-controls': 'helpMenuList',
    onclick: () => {
      const now = list.hidden;
      list.hidden = !now;
      toggle.setAttribute('aria-expanded', String(now));
      localStorage.setItem(HELP_OPEN, now ? '1' : '0');
      if (now && !list.offsetParent) location.hash = '#/help'; // narrow layouts have no room for the list: go to the contents
      else if (now) list.scrollIntoView({ block: 'nearest' });
    },
  }, h('span', { class: 'help-q', 'aria-hidden': 'true' }, '?'), h('span', null, 'Help'), h('span', { class: 'help-chev', 'aria-hidden': 'true' }));
  if (name === 'help') toggle.classList.add('on');
  box.replaceChildren(toggle, list);
}

function renderChrome(name) {
  $('#brandSub').textContent = S.planes.filter((p) => p.active && p.bookable !== false).map((p) => p.registration).join(' · ');
  const nav = $('#nav');
  nav.replaceChildren();
  nav.append(h('button', { class: 'btn primary nav-feedback', type: 'button', onclick: () => feedback.openFeedback(() => (route().name === 'feedback' ? app.rerender() : undefined)) }, 'Give feedback'));
  const links = [['notices', 'Home'], ['log', 'Flight log'], ['calendar', 'Calendar'], ['defects', 'Defects']];
  if (isAdmin()) links.push(['noticeadmin', 'Manage notices'], ['reports', 'Reports'], ['gaps', 'Missing tacho'], ['missing', 'Missing flights'], ['audit', 'Audit log'], ['feedback', 'Feedback'], ['releasenotes', 'Release notes'], ['settings', 'Settings']);
  for (const [id, label] of links) {
    const a = h('a', { href: '#/' + id, class: TABS.includes(id) ? 'in-tabbar' : null }, label);
    if (id === name) a.setAttribute('aria-current', 'page');
    if (id === 'notices' && name !== 'notices' && notices.unseenCount()) a.append(h('span', { class: 'badge', title: 'New or changed notices' }, notices.unseenCount()));
    if (id === 'defects' && S.newDefects) a.append(h('span', { class: 'badge', title: 'Defects reported and not yet acknowledged' }, S.newDefects));
    if (id === 'gaps' && gaps.gapCount()) a.append(h('span', { class: 'badge', title: 'Gaps in the tacho' }, gaps.gapCount()));
    nav.append(a);
  }
  renderHelpMenu(name);
  renderTabbar(name);
  const ver = $('#ver');
  ver.textContent = S.version?.label ?? '';
  ver.title = S.version?.commit ? 'Commit ' + S.version.commit + ', ' + S.version.built : '';
  const who = $('#who');
  who.replaceChildren(
    h('a', { class: 'who-link', href: '#/account', title: 'Your account', 'aria-current': name === 'account' ? 'page' : null }, h('b', null, S.me.name), h('br'), S.me.role === 'admin' ? 'Administrator' : 'Pilot'),
    h('button', { class: 'btn small', type: 'button', onclick: async () => { await api('/api/logout', 'POST'); location.href = '/login'; } }, 'Sign out'),
  );
}

/* Phone layout: a tab bar for the two everyday screens and a "More" sheet for the rest (see mobile.css). */
const closeMore = () => { document.body.classList.remove('more-open'); $('#scrim').hidden = true; $('#more')?.setAttribute('aria-expanded', 'false'); };
const ICONS = {
  log: '<svg viewBox="0 0 24 24"><path d="M3 12l18-8-5 16-4-6-9-2z"/><path d="M12 14l9-10"/></svg>',
  calendar: '<svg viewBox="0 0 24 24"><rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/></svg>',
  more: '<svg viewBox="0 0 24 24"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  notices: '<svg viewBox="0 0 24 24"><path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10v9.5h5v-6h3v6h5V10"/></svg>',
};
const icon = (k) => { const s = h('span', { class: 'ico', 'aria-hidden': 'true' }); s.innerHTML = ICONS[k]; return s; }; // fixed markup, no user data
function renderTabbar(name) {
  const tab = (id, label) => h('a', { href: '#/' + id, 'aria-current': id === name ? 'page' : null }, icon(id), h('span', null, label));
  const more = h('button', {
    id: 'more', type: 'button', 'aria-expanded': 'false', 'aria-controls': 'sideMenu', class: TABS.includes(name) ? '' : 'on',
    onclick: () => {
      const open = !document.body.classList.contains('more-open');
      document.body.classList.toggle('more-open', open);
      $('#scrim').hidden = !open;
      more.setAttribute('aria-expanded', String(open));
    },
  }, icon('more'), h('span', null, 'More'));
  const noticeTab = tab('notices', 'Home');
  if (name !== 'notices' && notices.unseenCount()) noticeTab.append(h('span', { class: 'badge tab-badge' }, notices.unseenCount()));
  $('#tabbar').replaceChildren(noticeTab, tab('log', 'Flight log'), tab('calendar', 'Calendar'), more);
}
$('#scrim').addEventListener('click', closeMore);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMore(); });
window.addEventListener('hashchange', closeMore);

/* Phone layout turns table rows into cards, so each cell needs its column heading as a label. */
const phone = matchMedia(PHONE_QUERY);
function labelTables() {
  if (!phone.matches) return;
  for (const t of document.querySelectorAll('table')) {
    const heads = [...t.querySelectorAll('thead th')].map((th) => th.textContent.trim());
    if (!heads.length) continue;
    for (const tr of t.querySelectorAll('tbody tr')) {
      [...tr.children].forEach((c, i) => { if (!c.hasAttribute('data-label') && heads[i] != null) c.setAttribute('data-label', heads[i]); });
    }
  }
}
let labelQueued = false;
new MutationObserver(() => { if (!labelQueued) { labelQueued = true; requestAnimationFrame(() => { labelQueued = false; labelTables(); }); } }).observe(document.body, { childList: true, subtree: true });
phone.addEventListener('change', labelTables);

let rendering = false;
async function render(reload = false) {
  if (rendering) return;
  rendering = true;
  try {
    if (reload) await loadState();
    const { name, parts } = route();
    document.title = { notices: 'Home', noticeadmin: 'Manage notices', defects: 'Defects', log: 'Flight log', calendar: 'Calendar', gaps: 'Missing tacho', missing: 'Missing flights', settings: 'Settings', reports: 'Reports', audit: 'Audit log', releasenotes: 'Release notes', feedback: 'Feedback', account: 'Account', help: 'Help' }[name] + ' – Flight log';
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
  $('#topFeedback').addEventListener('click', () => feedback.openFeedback(() => (route().name === 'feedback' ? app.rerender() : undefined)));
  brand.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); show(); } });
}

(async () => {
  try { await loadState(); } catch { return; }
  await render(false);
  // Pick up changes made elsewhere (other devices, scheduled sync) without disturbing dialogs.
  setInterval(() => { if (document.visibilityState === 'visible' && !document.querySelector('dialog[open]') && ['notices', 'log', 'calendar', 'defects'].includes(route().name)) render(true); }, 120000);
})();
