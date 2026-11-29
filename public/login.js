const $ = (s) => document.querySelector(s);
const q = new URLSearchParams(location.search);
const form = $('#f'), links = $('#links'), title = $('#title'), notice = $('#notice');

const NOTICES = {
  badlink: ['err', 'That link is invalid or has expired.'],
  reset: ['ok', 'Password changed. You can sign in now.'],
  registered: ['ok', 'You are registered. Sign in with your email and password.'],
};
if (NOTICES[q.get('notice')]) { const [k, t] = NOTICES[q.get('notice')]; notice.innerHTML = ''; const p = document.createElement('div'); p.className = k; p.textContent = t; notice.append(p); }

function field(id, label, type, extra = {}) {
  const wrap = document.createElement('div'); wrap.className = 'field';
  const l = document.createElement('label'); l.htmlFor = id; l.textContent = label;
  const i = document.createElement('input'); i.id = id; i.type = type; Object.assign(i, extra);
  wrap.append(l, i); return wrap;
}
function button(text) { const b = document.createElement('button'); b.className = 'btn primary'; b.type = 'submit'; b.textContent = text; return b; }
function msgBox() { const d = document.createElement('div'); d.id = 'msg'; d.setAttribute('role', 'alert'); d.className = 'err'; return d; }
function link(text, fn) { const a = document.createElement('a'); a.textContent = text; a.tabIndex = 0; a.role = 'button'; a.addEventListener('click', fn); a.addEventListener('keydown', (e) => { if (e.key === 'Enter') fn(); }); return a; }

async function post(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  return { ok: r.ok, data };
}
function show(msg, ok) { const m = $('#msg'); m.className = ok ? 'ok' : 'err'; m.textContent = msg; }

function handler(fn) {
  form.onsubmit = async (e) => {
    e.preventDefault();
    const b = form.querySelector('button'); b.disabled = true; show('');
    try { await fn(); } catch { show('Could not reach the server.'); }
    b.disabled = false;
  };
}

function signIn() {
  title.textContent = 'Sign in';
  form.replaceChildren(field('email', 'Email', 'email', { autocomplete: 'username', required: true }), field('pw', 'Password', 'password', { autocomplete: 'current-password', required: true }), msgBox(), button('Sign in'));
  links.replaceChildren(link('Forgot password?', forgot));
  $('#email').focus();
  handler(async () => {
    const r = await post('/api/login', { email: $('#email').value, password: $('#pw').value });
    if (r.ok) location.href = '/'; else show(r.data.error || 'Could not sign in.');
  });
}

/** Finish registering from the emailed invitation: name, contact number, pilot licence number and a password. */
async function register(token) {
  title.textContent = 'Finish registering';
  let invite;
  try {
    const r = await fetch('/api/invite?token=' + encodeURIComponent(token));
    invite = await r.json().catch(() => ({}));
    if (!r.ok) { history.replaceState(null, '', '/login?notice=badlink'); location.reload(); return; }
  } catch { form.replaceChildren(msgBox()); show('Could not reach the server.'); return; }
  const who = document.createElement('p'); who.className = 'muted'; who.textContent = 'Registering ' + invite.email;
  form.replaceChildren(who,
    field('name', 'Your name', 'text', { autocomplete: 'name', required: true, value: invite.name || '' }),
    field('phone', 'Contact number', 'tel', { autocomplete: 'tel', required: true }),
    field('licence', 'Pilot licence number', 'text', { autocomplete: 'off', required: true }),
    field('pw', 'Password (at least 10 characters)', 'password', { autocomplete: 'new-password', required: true }),
    field('pw2', 'Password again', 'password', { autocomplete: 'new-password', required: true }),
    msgBox(), button('Register'));
  links.replaceChildren(link('Back to sign in', () => { history.replaceState(null, '', '/login'); signIn(); }));
  $('#name').focus();
  handler(async () => {
    if ($('#pw').value !== $('#pw2').value) { show('The passwords do not match.'); return; }
    const r = await post('/api/invite/complete', { token, name: $('#name').value, phone: $('#phone').value, licenceNumber: $('#licence').value, password: $('#pw').value });
    if (r.ok) location.href = '/'; else show(r.data.error || 'Could not register.');
  });
}

function forgot() {
  title.textContent = 'Reset your password';
  form.replaceChildren(field('email', 'Email', 'email', { autocomplete: 'email', required: true }), msgBox(), button('Send reset link'));
  links.replaceChildren(link('Back to sign in', signIn));
  handler(async () => {
    const r = await post('/api/forgot', { email: $('#email').value });
    show(r.ok ? 'If that address has an account, a reset link is on its way.' : r.data.error, r.ok);
  });
}

function reset(token) {
  title.textContent = 'Choose a new password';
  form.replaceChildren(field('pw', 'New password (at least 10 characters)', 'password', { autocomplete: 'new-password', required: true }), field('pw2', 'New password again', 'password', { autocomplete: 'new-password', required: true }), msgBox(), button('Change password'));
  links.replaceChildren();
  handler(async () => {
    if ($('#pw').value !== $('#pw2').value) { show('The passwords do not match.'); return; }
    const r = await post('/api/reset', { token, password: $('#pw').value });
    if (r.ok) { history.replaceState(null, '', '/login?notice=reset'); location.reload(); } else show(r.data.error || 'Could not change the password.');
  });
}

(async () => {
  if (q.get('invite')) register(q.get('invite')); else if (q.get('reset')) reset(q.get('reset')); else signIn();
})();
