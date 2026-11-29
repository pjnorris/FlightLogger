import { S, api, app, form, h, toast } from './common.js';

export async function render(view) {
  const profile = form([
    { key: 'name', label: 'Name', value: S.me.name, span: 4, autocomplete: 'name' },
    { key: 'phone', label: 'Contact number', type: 'tel', value: S.me.phone, span: 2, autocomplete: 'tel' },
    { key: 'licenceNumber', label: 'Pilot licence number', value: S.me.licenceNumber, span: 2, autocomplete: 'off' },
  ]);
  const pw = form([
    { key: 'current', label: 'Current password', type: 'password', autocomplete: 'current-password', span: 4 },
    { key: 'password', label: 'New password', type: 'password', autocomplete: 'new-password', hint: 'At least 10 characters.', span: 4 },
    { key: 'again', label: 'New password again', type: 'password', autocomplete: 'new-password', span: 4 },
  ]);
  const msg1 = h('div', 'err'), msg2 = h('div', 'err'), msg3 = h('div', 'err');

  view.append(h('div', 'wrap',
    h('header', 'page-head', h('h1', null, 'Account')),
    h('div', 'cols2',
      h('section', 'panel',
        h('h2', null, 'Your details'),
        h('p', { class: 'muted' }, S.me.email + ' · ' + (S.me.role === 'admin' ? 'Administrator' : 'Pilot')),
        profile.el, msg1,
        h('div', 'bar', h('button', {
          class: 'btn primary', type: 'button',
          onclick: async () => {
            msg1.textContent = '';
            try { await api('/api/me', 'PUT', profile.values()); toast('Saved.'); await app.rerender(); }
            catch (e) { msg1.textContent = e.message; }
          },
        }, 'Save'))),
      h('section', 'panel',
        h('h2', null, 'Change password'),
        pw.el, msg2,
        h('div', 'bar', h('button', {
          class: 'btn primary', type: 'button',
          onclick: async () => {
            msg2.textContent = '';
            const v = pw.values();
            if (v.password !== v.again) { msg2.textContent = 'The new passwords do not match.'; return; }
            try {
              await api('/api/me/password', 'POST', { current: v.current, password: v.password });
              for (const i of Object.values(pw.inputs)) i.value = '';
              toast('Password changed. Other devices have been signed out.');
            } catch (e) { msg2.textContent = e.message; }
          },
        }, 'Change password')),
        h('h2', { style: 'margin-top:18px' }, 'Forgotten your password?'),
        h('p', { class: 'muted' }, 'We can email a link to ' + S.me.email + ' so you can choose a new one. The link works for an hour.'),
        msg3,
        h('div', 'bar', h('button', {
          class: 'btn', type: 'button',
          onclick: async (e) => {
            msg3.textContent = '';
            e.target.disabled = true;
            try { const r = await api('/api/me/reset-request', 'POST'); toast(r.message); } catch (err) { msg3.textContent = err.message; }
            e.target.disabled = false;
          },
        }, 'Email me a reset link'))))));
}
