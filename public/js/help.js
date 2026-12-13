import { h, isAdmin, imageViewer } from './common.js';
import { TOPICS, GUIDES } from './help-content.js';

/*
 * Help: a user guide for everyone and an administrator guide for administrators.
 * #/help is the contents (with a search box); #/help/<topic> is one topic.
 * Pictures live in public/help/img and clips in public/help/video; they are made from invented demonstration data by
 * scripts/help/capture.mjs (see the README, "Help").
 */

/** The topics this person may read, in order: the user guide, then (administrators only) the administrator guide. */
export const visibleTopics = () => TOPICS.filter((t) => t.guide === 'user' || isAdmin());
export const visibleGuides = () => GUIDES.filter((g) => g.id === 'user' || isAdmin());

/** The topic's text with the markup stripped, for searching. */
const plain = (t) => (t.title + ' ' + t.summary + ' ' + t.body.replace(/<[^>]+>/g, ' ')).toLowerCase();

export async function render(view, parts) {
  const topic = parts[0] && visibleTopics().find((t) => t.id === parts[0]);
  if (topic) return renderTopic(view, topic);
  return renderIndex(view, parts[0] === 'search' ? decodeURIComponent(parts[1] ?? '') : '');
}

function renderIndex(view, initial) {
  const search = h('input', { type: 'search', class: 'help-search', placeholder: 'Search help, for example "booking" or "password"', 'aria-label': 'Search help', value: initial });
  const results = h('div', 'help-results');
  const guides = h('div', 'help-guides');
  const card = (t, extra) => h('a', { class: 'help-card', href: '#/help/' + t.id },
    h('span', 'help-card-title', t.title), h('span', 'help-card-text', t.summary), extra);
  for (const g of visibleGuides()) {
    guides.append(h('section', 'help-guide',
      h('div', 'help-guide-head', h('h2', null, g.title), g.id === 'admin' ? h('span', 'help-role', 'Administrators') : h('span', 'help-role everyone', 'Everyone')),
      h('p', 'note', g.intro),
      h('div', 'help-cards', visibleTopics().filter((t) => t.guide === g.id).map((t) => card(t)))));
  }
  const run = () => {
    const words = search.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    results.replaceChildren();
    guides.hidden = !!words.length;
    if (!words.length) return;
    const hits = visibleTopics().filter((t) => words.every((w) => plain(t).includes(w)));
    results.append(hits.length
      ? h('div', 'help-cards', hits.map((t) => card(t, h('span', 'help-card-guide', GUIDES.find((g) => g.id === t.guide).title))))
      : h('p', 'note', 'Nothing matches. Try another word, or use Give feedback to ask.'));
  };
  search.addEventListener('input', run);
  view.append(h('div', 'wrap help',
    h('header', 'page-head', h('h1', null, 'Help')),
    h('p', 'help-lead', isAdmin()
      ? 'How to use Flight log. The user guide is what every pilot sees; the administrator guide covers the parts only administrators have.'
      : 'How to use Flight log: booking the aircraft, logging your flights, reporting defects and more.'),
    search, results, guides));
  run();
  if (!matchMedia('(pointer: coarse)').matches) search.focus();
}

function renderTopic(view, t) {
  const list = visibleTopics();
  const i = list.indexOf(t);
  const guide = GUIDES.find((g) => g.id === t.guide);
  const article = h('article', 'help-article');
  // The help text is fixed markup from help-content.js (written with the app, no user data), so it is safe to insert as HTML.
  article.innerHTML = t.body;
  enhance(article);
  const toc = [...article.querySelectorAll('h2')].map((h2, n) => {
    h2.id = h2.id || `${t.id}-${n + 1}`;
    return h('a', { href: '#/help/' + t.id, 'data-target': h2.id, onclick: (e) => { e.preventDefault(); h2.scrollIntoView({ behavior: 'smooth', block: 'start' }); } }, h2.textContent);
  });
  const nav = (o, dir) => o ? h('a', { class: 'help-step ' + dir, href: '#/help/' + o.id }, h('span', 'note', dir === 'prev' ? '‹ Previous' : 'Next ›'), h('b', null, o.title)) : h('span');
  view.append(h('div', 'wrap help',
    h('nav', { class: 'help-crumbs', 'aria-label': 'Breadcrumb' }, h('a', { href: '#/help' }, 'Help'), ' › ', h('span', null, guide.title)),
    h('header', 'page-head', h('h1', null, t.title), t.guide === 'admin' ? h('span', 'help-role', 'Administrators') : null),
    h('p', 'help-lead', t.summary),
    h('div', 'help-layout',
      toc.length > 2 ? h('aside', 'help-toc', h('div', 'help-toc-head', 'On this page'), toc) : null,
      article),
    h('nav', 'help-steps', nav(list[i - 1], 'prev'), nav(list[i + 1], 'next'))));
}

/** Turns the content's shorthand into figures: <figure data-shot="x"> (a picture) and <figure data-video="x"> (a clip). */
function enhance(root) {
  const shots = [...root.querySelectorAll('figure[data-shot]')];
  const images = shots.map((f) => ({ src: `/help/img/${f.dataset.shot}.webp`, name: f.querySelector('figcaption')?.textContent ?? '' }));
  shots.forEach((f, n) => {
    const img = h('img', { src: images[n].src, alt: f.dataset.alt || images[n].name, loading: 'lazy', decoding: 'async' });
    const btn = h('button', { type: 'button', class: 'help-zoom', title: 'Show full size', onclick: () => imageViewer(images, n) }, img);
    f.classList.add('help-figure');
    if ('phone' in f.dataset) f.classList.add('phone');
    f.prepend(btn);
  });
  for (const f of root.querySelectorAll('figure[data-video]')) {
    const name = f.dataset.video;
    const video = h('video', { src: `/help/video/${name}.mp4`, poster: `/help/video/${name}.jpg`, muted: true, loop: true, playsinline: true, controls: true, preload: 'none', 'aria-label': f.querySelector('figcaption')?.textContent ?? 'Video' });
    video.muted = true;
    f.classList.add('help-figure', 'help-video');
    if ('phone' in f.dataset) f.classList.add('phone');
    f.prepend(video);
    // Play while on screen (muted, so browsers allow it), pause when scrolled away; reduced motion: only on request.
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches && 'IntersectionObserver' in window) {
      new IntersectionObserver(([e]) => { if (e.isIntersecting) video.play().catch(() => {}); else video.pause(); }, { threshold: 0.5 }).observe(video);
    }
  }
}
