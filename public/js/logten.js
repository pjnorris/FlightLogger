import { fmtDate, sortFlights } from '/calc.js';
import { S, api, app, h, modal, planeReg, toast } from './common.js';

/* Send your own flights to LogTen Pro X. The app builds links; LogTen opens them on this device and asks you to approve each one.
   LogTen does not report back, so you confirm afterwards and the app remembers what it sent (to flag flights edited later). */

const STATE = { new: ['New', 'credit'], changed: ['Changed since sent', 'owe'], sent: ['Sent', 'ok'] };

/** `only`: the id of one flight to send straight away (the icon on a row). Otherwise a list to choose from. */
/** The header icon: choose between sending to LogTen and saving a CSV in the UK / EASA logbook layout. */
export function openSendChoice(only = null) {
  const pick = (mode) => (ctl) => { ctl.close(); (mode === 'csv' ? openLogten(only, 'csv') : openLogten(only)).catch((e) => toast(e.message, true)); };
  const body = h('div', 'sendchoice',
    h('button', { class: 'choice', type: 'button', onclick: () => pick('logten')(dlg) }, h('b', null, 'Send to LogTen'), h('span', null, 'Add flights to your LogTen Pro X logbook on a Mac or iPhone.')),
    h('button', { class: 'choice', type: 'button', onclick: () => pick('csv')(dlg) }, h('b', null, 'Download a CSV file'), h('span', null, 'Your flights in the UK / EASA logbook layout (FCL.050), to open in a spreadsheet or import into a logbook.')));
  const dlg = modal({ title: only ? 'Send or export this flight' : 'Send or export flights', body, actions: [{ label: 'Close' }] });
}

export async function openLogten(only = null, mode = 'logten') {
  const csv = mode === 'csv';
  const { status } = csv ? { status: {} } : await api('/api/logten/status');
  const mine = sortFlights(S.flights.filter((f) => f.userId === S.me.id && f.kind !== 'maintenance' && (!only || f.id === only))).reverse();
  const stateOf = (f) => status[f.id] ?? 'new';
  const ticked = new Set(mine.filter((f) => csv || only || stateOf(f) !== 'sent').map((f) => f.id));
  let showSent = csv || !!only;

  const body = h('div', 'logten');
  const list = h('div', 'logten-list');
  const note = h('p', 'note');
  const draw = () => {
    list.replaceChildren();
    const rows = mine.filter((f) => showSent || stateOf(f) !== 'sent');
    if (!rows.length) list.append(h('p', 'note', mine.length ? 'Everything has been sent. Tick "Show flights already sent" to send one again.' : 'You have no flights to send.'));
    for (const f of rows) {
      const [label, cls] = STATE[stateOf(f)];
      const box = h('input', { type: 'checkbox', checked: ticked.has(f.id), 'aria-label': `${fmtDate(f.date)} ${f.from} to ${f.to}`, onchange: (e) => { e.target.checked ? ticked.add(f.id) : ticked.delete(f.id); count(); } });
      list.append(h('label', 'logten-row', box,
        h('span', 'logten-main', h('b', null, fmtDate(f.date)), ' ', `${f.from} → ${f.to}`, h('span', 's', `${planeReg(f.planeId)} · ${f.off || '–'} to ${f.on || '–'} UTC`)),
        csv ? null : h('span', { class: 'pill ' + cls }, label)));
    }
    count();
  };
  const count = () => { note.textContent = `${ticked.size} flight${ticked.size === 1 ? '' : 's'} selected.`; if (prepare) prepare.disabled = !ticked.size; };
  const toggle = h('label', 'logten-opt', h('input', { type: 'checkbox', onchange: (e) => { showSent = e.target.checked; draw(); } }), ' Show flights already sent');
  const csvNote = 'Choose the flights for the file. It uses the UK / EASA logbook columns (date, departure and arrival place and time in UTC, aircraft type and registration, single-pilot and total time, PIC, landings, night time, PIC time and remarks).';
  if (csv) body.append(h('p', 'note', csvNote), list, note);
  else body.append(
    h('p', 'note', 'Choose the flights to add to your LogTen Pro X logbook. Open this page on the Mac or iPhone that has LogTen. LogTen asks you to approve each batch. Sending a flight again updates it rather than adding a copy.'),
    toggle, list, note);

  let prepare;
  const go = async (ctl) => {
    const ids = mine.filter((f) => ticked.has(f.id)).map((f) => f.id);
    if (!ids.length) throw new Error('Tick at least one flight.');
    const r = await api('/api/logten/links', 'POST', { ids });
    step2(ctl, r, ids);
  };
  const download = async () => {
    const ids = mine.filter((f) => ticked.has(f.id)).map((f) => f.id);
    if (!ids.length) throw new Error('Tick at least one flight.');
    const r = await api('/api/logbook/csv', 'POST', { ids });
    const url = URL.createObjectURL(new Blob(['\ufeff' + r.csv], { type: 'text/csv;charset=utf-8' }));
    const a = h('a', { href: url, download: r.filename }); document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    toast(`Downloaded ${r.count} flight${r.count === 1 ? '' : 's'}.`);
  };
  const dlg = modal({
    title: csv ? 'Download a logbook CSV' : 'Send to LogTen', body, wide: true,
    actions: csv
      ? [{ label: 'Close' }, { label: 'Download CSV', kind: 'primary', closes: false, onClick: async () => { await download(); return false; } }]
      : [
        { label: 'Close' },
        { label: 'Prepare links', kind: 'primary', closes: false, onClick: async (ctl, btn) => { prepare = btn; await go(ctl); return false; } },
      ],
  });
  prepare = dlg.buttons[1];
  draw();
  if (csv && only) { // one flight, from its icon: download it straight away
    body.replaceChildren(h('p', 'note', 'Preparing the file…'));
    download().then(() => dlg.close()).catch((e) => { dlg.error(e.message); body.replaceChildren(); });
    return;
  }
  if (csv) return;
  if (only) { // one flight, from its icon: go straight to the link
    body.replaceChildren(h('p', 'note', 'Preparing…'));
    go(dlg).catch((e) => { dlg.error(e.message); body.replaceChildren(); });
  }

  /** What is going over to LogTen: every field and value sent, and the mapped fields left out for lack of data. */
  function debugPanel(debug) {
    if (!debug?.length) return null;
    const show = (v) => (typeof v === 'string' ? v : JSON.stringify(v));
    return h('details', 'lt-debug',
      h('summary', null, 'Show what is being sent'),
      debug.map((d) => h('div', 'lt-dflight',
        h('b', null, d.flight),
        h('table', 'lt-dtable',
          h('thead', null, h('tr', null, h('th', null, 'LogTen field'), h('th', null, 'Value'), h('th', null, 'From'))),
          h('tbody', null,
            d.sent.map((x) => h('tr', null, h('td', null, h('span', null, x.label), h('code', null, x.field)), h('td', 'mono', show(x.value)), h('td', 's', x.from))),
            d.empty.map((x) => h('tr', 'lt-empty', h('td', null, h('span', null, x.label), h('code', null, x.field)), h('td', null, 'Not sent: no data'), h('td', 's', x.from))))))));
  }

  function step2(ctl, r, ids) {
    let opened = 0;
    const done = h('button', { class: 'btn', type: 'button', disabled: true }, 'I approved them in LogTen');
    const links = r.links.map((l, i) => h('a', {
      class: 'btn' + (r.links.length === 1 ? ' primary' : ''), href: l.url,
      onclick: () => { opened++; done.disabled = false; done.classList.add('primary'); },
    }, r.links.length === 1 ? 'Open LogTen' : `Batch ${i + 1} of ${r.links.length} (${l.count} flight${l.count === 1 ? '' : 's'})`));
    done.addEventListener('click', async () => {
      done.disabled = true;
      try { await api('/api/logten/sent', 'POST', { ids }); toast('Marked as sent to LogTen.'); ctl.close(); } catch (e) { done.disabled = false; ctl.error(e.message); }
    });
    const n = r.count, flights = `${n} flight${n === 1 ? '' : 's'}`;
    done.textContent = 'I approved them in LogTen';
    const step = (num, title, text, ...controls) => h('div', 'lt-step',
      h('span', 'lt-num', String(num)),
      h('div', 'lt-body', h('b', null, title), h('p', null, text), h('div', 'lt-actions', controls.flat())));
    body.replaceChildren(
      h('p', 'lt-lead', `${flights} ready to send.`),
      ...(r.warnings ?? []).map((w) => h('p', 'note bad', w)),
      ...(r.skipped?.length ? [h('p', 'note', `${r.skipped.length} skipped: ${[...new Set(r.skipped.map((s) => s.reason))].join(' ')}`)] : []),
      step(1, 'Open LogTen', r.links.length === 1 ? 'LogTen opens and asks you to approve the flight.' : 'Open each batch in turn. LogTen asks you to approve each one.', links),
      debugPanel(r.debug),
      step(2, 'Confirm here', 'Once you have approved in LogTen, come back and confirm so the flight is marked as sent.', done));
    // The footer's buttons are no longer useful once the links exist.
    ctl.buttons[1].hidden = true;
  }
}
