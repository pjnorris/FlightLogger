/*
 * Takes the Help pages' screenshots and screen recordings from a running app filled with the demonstration data
 * (scripts/help/seed.ts). Nothing real is shown: every name, registration and flight is invented.
 *
 *   BASE=http://localhost:3300 OUT=/out node scripts/help/capture.cjs [only-these-names...]
 *
 * Writes OUT/img/<name>.png (device scale 2) and OUT/video/<name>/ (JPEG frames and a concat list);
 * scripts/help/encode.sh turns them into public/help/img/*.webp and public/help/video/*.mp4.
 * Needs Playwright (Chromium for the desktop and Android views).
 */
const pw = require('playwright');
const fs = require('node:fs');

const BASE = process.env.BASE || 'http://localhost:3300';
const OUT = process.env.OUT || '/out';
const ONLY = process.argv.slice(2);
const want = (name) => !ONLY.length || ONLY.includes(name);
const DESK = { viewport: { width: 1360, height: 860 }, deviceScaleFactor: 2 };
const VID = { viewport: { width: 1280, height: 760 }, deviceScaleFactor: 1 };
fs.mkdirSync(`${OUT}/img`, { recursive: true });
fs.mkdirSync(`${OUT}/video`, { recursive: true });

/* A visible pointer and a ripple on each click, for the recordings (Playwright's own pointer is invisible).
   It is a popover, so it sits in the top layer above modal dialogs; it is shown again whenever a dialog opens. */
const CURSOR = () => {
  addEventListener('DOMContentLoaded', () => {
    const st = document.createElement('style');
    st.textContent = `#__cur{position:fixed;inset:auto;left:0;top:0;margin:0;border:0;padding:0;background:transparent;overflow:visible;pointer-events:none;width:1px;height:1px}
      #__cur svg{position:absolute;left:-3px;top:-2px;width:26px;height:26px;filter:drop-shadow(0 2px 3px rgba(0,0,0,.35));transition:transform .08s}
      #__cur.down svg{transform:scale(.88)}
      #__cur i{position:absolute;left:-22px;top:-22px;width:44px;height:44px;border-radius:50%;background:rgba(11,98,134,.35);border:2px solid rgba(11,98,134,.8);animation:__rip .5s ease-out forwards}
      #__cur.touch svg,#__cur:not(.seen) svg{display:none}
      @keyframes __rip{from{transform:scale(.2);opacity:1}to{transform:scale(1.2);opacity:0}}`;
    document.head.append(st);
    const c = document.createElement('div');
    c.id = '__cur'; c.setAttribute('popover', 'manual');
    c.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 2l15 11.5-6.6.9 3.8 7.4-2.7 1.4-3.8-7.5L4 20z" fill="#fff" stroke="#111" stroke-width="1.4" stroke-linejoin="round"/></svg>';
    document.body.append(c);
    const top = () => { try { c.hidePopover(); c.showPopover(); } catch {} };
    top();
    new MutationObserver(() => setTimeout(top, 0)).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['open'], childList: true });
    addEventListener('pointermove', (e) => { c.classList.add('seen'); c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px'; c.classList.toggle('touch', e.pointerType === 'touch'); }, true);
    addEventListener('pointerdown', (e) => {
      c.classList.add('seen'); c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px'; c.classList.toggle('touch', e.pointerType === 'touch'); c.classList.add('down');
      const r = document.createElement('i'); c.append(r); setTimeout(() => r.remove(), 600);
    }, true);
    addEventListener('pointerup', () => c.classList.remove('down'), true);
  });
};

async function signIn(ctx, who) {
  const r = await ctx.request.post(BASE + '/api/login', { data: { email: `${who}@example.com`, password: 'demo-password-1' } });
  if (!r.ok()) throw new Error('sign in failed for ' + who + ': ' + r.status());
}
async function newPage(browser, who, opts = DESK, video = false) {
  const ctx = await browser.newContext({ ...opts, colorScheme: 'light', timezoneId: 'Europe/London', locale: 'en-GB' });
  if (who) await signIn(ctx, who);
  if (video) await ctx.addInitScript(CURSOR);
  // Help topics stay closed in the menu unless a shot wants them.
  await ctx.addInitScript(() => { try { localStorage.setItem('help.menuOpen', '0'); } catch {} });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('  page error:', e.message));
  return page;
}
const settle = (page, ms = 700) => page.waitForTimeout(ms);
async function go(page, hash, ms) { await page.goto(BASE + '/#/' + hash); await page.waitForLoadState('networkidle'); await settle(page, ms); }
async function shot(page, name, o = {}) {
  if (!want(name)) return;
  const path = `${OUT}/img/${name}.png`;
  if (o.el) await page.locator(o.el).first().screenshot({ path });
  else await page.screenshot({ path, fullPage: !!o.full, clip: o.clip });
  console.log('  shot', name);
}
async function api(page, path) { return (await page.context().request.get(BASE + path)).json(); }

/* ---------- recording: Chromium's screencast, frame by frame, with their times ---------- */
async function record(page, name, fn, touch = false) {
  if (!want(name)) return;
  const dir = `${OUT}/video/${name}`;
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const cdp = await page.context().newCDPSession(page);
  const frames = [];
  cdp.on('Page.screencastFrame', async (f) => {
    frames.push({ data: f.data, t: f.metadata.timestamp });
    try { await cdp.send('Page.screencastFrameAck', { sessionId: f.sessionId }); } catch {}
  });
  const vp = page.viewportSize();
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 92, maxWidth: vp.width * 2, maxHeight: vp.height * 2, everyNthFrame: 1 });
  if (!touch) await page.mouse.move(vp.width / 2, vp.height / 2); // a touch screen has no pointer to show
  await settle(page, 600);
  await fn();
  await settle(page, 1500);
  await cdp.send('Page.stopScreencast');
  await cdp.detach();
  let list = '';
  frames.forEach((f, i) => {
    const file = `f${String(i).padStart(5, '0')}.jpg`;
    fs.writeFileSync(`${dir}/${file}`, Buffer.from(f.data, 'base64'));
    const dur = i < frames.length - 1 ? Math.max(0.001, frames[i + 1].t - f.t) : 2;
    list += `file '${file}'\nduration ${dur.toFixed(4)}\n`;
  });
  if (frames.length) list += `file 'f${String(frames.length - 1).padStart(5, '0')}.jpg'\n`;
  fs.writeFileSync(`${dir}/list.txt`, list);
  console.log('  video', name, frames.length, 'frames,', (frames.at(-1)?.t - frames[0]?.t).toFixed(1), 's');
}
/** Moves the pointer smoothly to the middle of the element, then clicks (or taps, on a touch screen). */
let mouse = { x: 640, y: 380 };
async function point(page, target, o = {}) {
  const loc = typeof target === 'string' ? page.locator(target).first() : target;
  await loc.scrollIntoViewIfNeeded();
  const b = await loc.boundingBox();
  if (!b) { await page.screenshot({ path: `${OUT}/failed.png` }); throw new Error('not visible: ' + loc); }
  const x = b.x + (o.dx ?? b.width / 2), y = b.y + (o.dy ?? b.height / 2);
  const steps = Math.max(8, Math.round(Math.hypot(x - mouse.x, y - mouse.y) / 18));
  await page.mouse.move(x, y, { steps });
  mouse = { x, y };
  await settle(page, o.pause ?? 250);
  return loc;
}
async function click(page, target, o = {}) {
  const loc = await point(page, target, o);
  await page.mouse.down(); await settle(page, 90); await page.mouse.up();
  await settle(page, o.after ?? 450);
  return loc;
}
async function tap(page, target, o = {}) {
  const loc = typeof target === 'string' ? page.locator(target).first() : target;
  await loc.scrollIntoViewIfNeeded();
  await settle(page, 200);
  await loc.tap();
  await settle(page, o.after ?? 600);
}
async function type(page, target, text, o = {}) {
  const loc = await click(page, target, { after: 200 });
  if (o.clear) { await loc.fill(''); }
  await loc.pressSequentially(text, { delay: o.delay ?? 85 });
  await settle(page, o.after ?? 300);
}

(async () => {
  const browser = await pw.chromium.launch();
  const today = new Date().toISOString().slice(0, 10);
  const month = today.slice(0, 7);
  const prevMonth = (() => { const d = new Date(today + 'T12:00:00Z'); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); })();

  /* ===== everyone: signing in, layout ===== */
  {
    const page = await newPage(browser, null);
    await page.goto(BASE + '/login'); await settle(page);
    await shot(page, 'signin');
    await page.context().close();
  }
  {
    const page = await newPage(browser, 'sam');
    await go(page, 'notices');
    await shot(page, 'home');
    await shot(page, 'home-banner', { el: '.defect-alert' });
    // Help in the menu, open.
    await page.locator('.help-menu-toggle').click(); await settle(page, 300);
    await shot(page, 'help-menu', { el: '.side' });
    await page.locator('.help-menu-toggle').click();
    await go(page, 'log');
    await page.getByRole('button', { name: 'Previous month' }).click(); await settle(page);
    await shot(page, 'log-pilot');
    await page.getByRole('button', { name: 'Add flight' }).click(); await settle(page, 600);
    await shot(page, 'flight-editor-empty', { el: '#dlg' });
    await page.keyboard.press('Escape'); await settle(page, 300);
    // The logbook export menu.
    await page.getByRole('button', { name: 'Send or export flights' }).click(); await settle(page, 500);
    await shot(page, 'logbook-menu', { el: 'dialog[open]' });
    await page.keyboard.press('Escape'); await settle(page, 300);
    await go(page, 'calendar');
    await shot(page, 'calendar');
    await page.getByRole('button', { name: 'List view' }).click(); await settle(page);
    await shot(page, 'calendar-list');
    await page.getByRole('button', { name: /Month view|Calendar view/ }).first().click().catch(() => {}); await settle(page);
    await go(page, 'defects');
    await shot(page, 'defects');
    const defects = (await api(page, '/api/defects')).defects ?? [];
    const tyre = defects.find((d) => /tyre/i.test(d.title));
    if (tyre) {
      await go(page, 'defects/' + tyre.id, 900);
      await shot(page, 'defect-view-pilot', { el: 'dialog[open]' });
      await page.keyboard.press('Escape');
    }
    await go(page, 'defects');
    await page.getByRole('button', { name: 'Report a defect' }).first().click(); await settle(page, 600);
    await shot(page, 'defect-report', { el: 'dialog[open]' });
    await page.keyboard.press('Escape');
    await go(page, 'account');
    await shot(page, 'account');
    await page.locator('#topFeedback, .nav-feedback').last().click(); await settle(page, 500);
    await shot(page, 'feedback-form', { el: 'dialog[open]' });
    await page.keyboard.press('Escape');
    await go(page, 'help');
    await shot(page, 'help-contents');
    await page.locator('#brand').click(); await settle(page, 500);
    await shot(page, 'about', { el: 'dialog[open]' });
    await page.context().close();
  }

  /* ===== phone (Android-sized; iPhone looks the same) ===== */
  {
    const page = await newPage(browser, 'sam', { ...pw.devices['Pixel 7'] });
    await go(page, 'notices');
    await shot(page, 'phone-home');
    await page.locator('#more').tap(); await settle(page, 500);
    await shot(page, 'phone-more');
    await page.locator('#more').tap(); await settle(page, 300);
    await go(page, 'calendar');
    await shot(page, 'phone-calendar');
    await go(page, 'log');
    await page.getByRole('button', { name: 'Previous month' }).tap(); await settle(page);
    await shot(page, 'phone-log');
    await page.context().close();
  }

  /* ===== administrators ===== */
  {
    const page = await newPage(browser, 'alex');
    await go(page, 'notices');
    await shot(page, 'admin-home');
    await go(page, 'log');
    await page.locator('select').filter({ hasText: 'My flights' }).selectOption('all'); await settle(page);
    await page.getByRole('button', { name: 'Previous month' }).click(); await settle(page);
    await page.setViewportSize({ width: 1760, height: 900 }); await settle(page, 500);
    await shot(page, 'log-admin');
    await page.setViewportSize(DESK.viewport); await settle(page, 300);
    const edit = page.locator('table tbody tr').first().getByRole('button', { name: /Edit flight/ });
    if (await edit.count()) { await edit.click(); await settle(page, 600); await shot(page, 'flight-editor-admin', { el: '#dlg' }); await page.keyboard.press('Escape'); }
    const defects = (await api(page, '/api/defects')).defects ?? [];
    const tyre = defects.find((d) => /tyre/i.test(d.title));
    if (tyre) { await go(page, 'defects/' + tyre.id, 900); await shot(page, 'defect-view-admin', { el: 'dialog[open]' }); await page.keyboard.press('Escape'); }
    await go(page, 'calendar');
    const sel = page.locator('select').filter({ hasText: 'G-ABCE' }).first();
    const abce = (await api(page, '/api/state')).planes.find((p) => p.registration === 'G-ABCE');
    if (await sel.count() && abce) { await sel.selectOption(abce.id).catch(() => {}); await settle(page); }
    await shot(page, 'calendar-repair');
    await go(page, 'noticeadmin');
    await shot(page, 'notices-admin');
    await page.getByRole('button', { name: /New notice|Add notice|Add a notice/ }).first().click(); await settle(page, 600);
    await shot(page, 'notice-editor', { el: 'dialog[open]' });
    await page.keyboard.press('Escape');
    await go(page, 'reports', 1200);
    await shot(page, 'reports');
    await go(page, 'gaps');
    await shot(page, 'missing-tacho');
    await go(page, 'missing', 1200);
    await shot(page, 'missing-flights');
    await go(page, 'audit');
    await shot(page, 'audit');
    await go(page, 'feedback');
    await page.locator('details summary, .fb-row').first().click().catch(() => {}); await settle(page, 400);
    await shot(page, 'feedback-inbox');
    await go(page, 'releasenotes');
    await shot(page, 'release-notes');
    for (const tab of ['users', 'aircraft', 'email', 'opensky', 'logten', 'data', 'backup', 'general']) {
      await page.setViewportSize({ width: tab === 'users' ? 1600 : 1360, height: 860 });
      await go(page, 'settings/' + tab, 900);
      await shot(page, 'settings-' + tab);
    }
    await page.setViewportSize(DESK.viewport);
    await go(page, 'settings/users');
    const robin = page.locator('tr', { hasText: 'robin@example.com' }).getByRole('button', { name: /Edit/ }).first();
    await page.getByRole('button', { name: 'Add user' }).first().click().catch(() => {}); await settle(page, 500);
    if (await page.locator('dialog[open]').count()) { await shot(page, 'user-add', { el: 'dialog[open]' }); await page.keyboard.press('Escape'); }
    await page.context().close();
  }

  /* ===== recordings ===== */
  // A pilot adds a flight.
  {
    const page = await newPage(browser, 'sam', VID, true);
    await go(page, 'log');
    await record(page, 'add-flight', async () => {
      await click(page, page.getByRole('button', { name: 'Add flight' }), { after: 800 });
      await type(page, '#f-to', 'Bourne', { delay: 120, clear: true, after: 700 });
      const sugg = page.locator('dialog[open] [role="option"], dialog[open] .suggest li, dialog[open] .ac-list > *').filter({ hasText: 'EGHH' }).first();
      if (await sugg.count()) await click(page, sugg); else await page.keyboard.press('Tab');
      for (const [id, t] of [['#f-off', '0930'], ['#f-takeoff', '0942'], ['#f-land', '1031'], ['#f-on', '1040']]) {
        await type(page, id, t, { clear: true });
        await page.keyboard.press('Tab'); await settle(page, 250);
      }
      await point(page, '#f-start', { pause: 900 });
      await type(page, '#f-end', String(((await page.locator('#f-start').inputValue()) * 1 + 1.1).toFixed(1)), { delay: 140, clear: true, after: 1200 });
      await point(page, '#preview', { pause: 1600 });
      await click(page, '#saveBtn', { after: 1800 });
    });
    await page.context().close();
  }
  // A pilot books the aircraft from the calendar.
  {
    const page = await newPage(browser, 'jo', VID, true);
    await go(page, 'calendar');
    await record(page, 'book', async () => {
      const day = new Date(Date.now() + 6 * 864e5);
      const n = String(day.getDate());
      const cell = page.locator('.cal .day:not(.out):not(.past)').filter({ has: page.locator('.num', { hasText: new RegExp('^' + n + '$') }) }).first();
      await click(page, cell.locator('.num'), { after: 1000 });
      await point(page, 'dialog[open] .tl-track', { pause: 1400 });
      await type(page, 'dialog[open] textarea', 'Navigation exercise', { delay: 70 });
      await click(page, page.locator('dialog[open]').getByRole('button', { name: 'Save', exact: true }), { after: 1800 });
    });
    await page.context().close();
  }
  // A pilot reports a defect with a photo.
  {
    const page = await newPage(browser, 'sam', VID, true);
    await go(page, 'defects');
    await record(page, 'report-defect', async () => {
      await click(page, page.getByRole('button', { name: 'Report a defect' }).first(), { after: 900 });
      const dlg = page.locator('dialog[open]');
      await type(page, dlg.getByLabel(/Title/), 'Left landing light inoperative', { delay: 60 });
      await click(page, dlg.getByLabel('How serious is it?'));
      await dlg.getByLabel('How serious is it?').selectOption('minor'); await settle(page, 400);
      await click(page, dlg.getByLabel('Part of the aircraft'));
      await dlg.getByLabel('Part of the aircraft').selectOption('electrical'); await settle(page, 400);
      const ed = dlg.locator('[contenteditable="true"]').first();
      await click(page, ed);
      await page.keyboard.type('Found on the pre-flight walk-round. Bulb looks blackened.', { delay: 35 });
      await settle(page, 400);
      const file = dlg.locator('input[type=file]').first();
      await point(page, dlg.getByRole('button', { name: 'Add a photo' }), { pause: 500 });
      await file.setInputFiles('/assets/tyre-2.png').catch(() => {});
      await settle(page, 1200);
      await click(page, dlg.getByRole('button', { name: 'Report defect' }), { after: 2000 });
    });
    await page.context().close();
  }
  // An administrator updates a defect's status.
  {
    const page = await newPage(browser, 'alex', VID, true);
    const defects = (await api(page, '/api/defects')).defects ?? [];
    const light = defects.find((d) => /map light/i.test(d.title));
    await go(page, 'defects');
    await record(page, 'defect-status', async () => {
      await click(page, page.locator('tr', { hasText: light.title }).first(), { after: 1000 });
      const box = page.locator('dialog[open] .defect-update');
      await box.scrollIntoViewIfNeeded(); await settle(page, 600);
      const status = box.locator('select').first();
      await click(page, status);
      await status.selectOption('awaiting_parts'); await settle(page, 600);
      await type(page, box.locator('textarea[aria-label="New comment"]'), 'Switch ordered, due next week.', { delay: 55 });
      await click(page, box.getByRole('button').last(), { after: 2000 });
    });
    await page.context().close();
  }
  // On a phone: booking from the day list.
  {
    const page = await newPage(browser, 'chris', { ...pw.devices['Pixel 7'] }, true);
    await go(page, 'calendar');
    await record(page, 'book-phone', async () => {
      const day = new Date(Date.now() + 8 * 864e5);
      const n = String(day.getDate());
      await tap(page, page.locator('.cal .day:not(.out):not(.past)').filter({ has: page.locator('.num', { hasText: new RegExp('^' + n + '$') }) }).first(), { after: 900 });
      await tap(page, page.getByRole('button', { name: 'Book this day' }), { after: 1200 });
      await page.locator('dialog[open]').evaluate((d) => d.scrollTo({ top: d.scrollHeight, behavior: 'smooth' })).catch(() => {});
      await settle(page, 1200);
      await tap(page, page.locator('dialog[open]').getByRole('button', { name: 'Save', exact: true }), { after: 1800 });
    }, true);
    await page.context().close();
  }

  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
