import { api, h, isPhone, modal } from './common.js';
import { openFeedback } from './feedback.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const longDate = (iso) => `${Number(iso.slice(8, 10))} ${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;

/** The About box, opened from the logo. */
export async function openAbout(planesText) {
  const a = await api('/api/about');
  modal({
    title: 'About Flight Log',
    body: h('div', 'about',
      h('div', 'about-logo', h('div', 'plate', 'FLIGHT LOG'), planesText && h('div', 'brand-sub', planesText)),
      h('dl', 'about-facts',
        h('dt', null, 'Created'), h('dd', null, longDate(a.created)),
        h('dt', null, 'Created by'), h('dd', null, a.creator),
        h('dt', null, 'Layout'), h('dd', null, isPhone() ? 'Phone' : 'Desktop')),
      a.bio && h('p', 'about-bio', a.bio)),
    actions: [
      { label: 'Give feedback', kind: 'primary', onClick: () => { openFeedback(); } },
      { label: 'Close' },
    ],
  });
}
