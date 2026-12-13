/*
 * The Help text. Two guides: the user guide (everyone) and the administrator guide (administrators only; pilots are never
 * offered it, and it describes nothing they could not see anyway).
 *
 * Each topic: { id, guide: 'user' | 'admin', title, short (menu label), summary, body }.
 * The body is fixed HTML written with the app. Shorthand that help.js turns into figures:
 *   <figure data-shot="name"><figcaption>…</figcaption></figure>   a screenshot, public/help/img/name.webp (click: full size)
 *   <figure data-video="name"><figcaption>…</figcaption></figure>  a short clip, public/help/video/name.mp4
 *   add data-phone to either for a phone-sized picture. <div class="tip">, <div class="warn">, <ol class="steps">, <span class="ui">.
 * Pictures and clips are made from invented demonstration data by scripts/help (see the README, "Help").
 * When a feature changes, change its topic here too.
 */

export const GUIDES = [
  { id: 'user', title: 'User guide', intro: 'For everyone: booking, logging flights, defects, your account.' },
  { id: 'admin', title: 'Administrator guide', intro: 'For administrators: people, aircraft, money, notices, defects, flight data and settings.' },
];

export const TOPICS = [
  /* ======================================================================= user guide */
  {
    id: 'getting-started', guide: 'user', title: 'Getting started', short: 'Getting started',
    summary: 'Your invitation, signing in, and finding your way around on a computer or a phone.',
    body: `
<h2>Your invitation</h2>
<p>There is no public sign-up. An administrator adds you and sends you an invitation email. Its link works once and lasts 7 days; if it has run out, ask for a new one.</p>
<ol class="steps">
  <li>Open the link in the email.</li>
  <li>Enter your name, a contact number and your pilot licence number.</li>
  <li>Choose a password of at least 10 characters. A short sentence you can remember works well.</li>
  <li>You are signed in and taken to <b>Home</b>.</li>
</ol>
<h2>Signing in</h2>
<p>Sign in with your email address and password. Too many wrong attempts lock sign-in for a while. If you have forgotten your password, use <span class="ui">Forgot password?</span>: a reset link is emailed to you and lasts an hour.</p>
<figure data-shot="signin"><figcaption>The sign-in page</figcaption></figure>
<h2>Finding your way around</h2>
<p>On a computer, the menu is down the left-hand side:</p>
<ul>
  <li><b>Give feedback</b> at the top: tell the administrators about a problem or an idea.</li>
  <li><b>Home</b>: notices and open defects. <b>Flight log</b>: everyone's flights. <b>Calendar</b>: bookings. <b>Defects</b>: aircraft defects.</li>
  <li><b>Help</b>, at the bottom: click it to open the list of help topics.</li>
  <li>Your name, also at the bottom, opens <a href="#/help/account">your account</a>. <span class="ui">Sign out</span> is below it.</li>
  <li>Click the <b>FLIGHT LOG</b> logo for the About box.</li>
</ul>
<figure data-shot="home"><figcaption>Home on a computer, with the menu on the left</figcaption></figure>
<h2>On a phone</h2>
<p>A phone gets its own layout. The everyday pages are in a tab bar at the bottom (<b>Home</b>, <b>Flight log</b>, <b>Calendar</b>). Everything else, including Defects, Help and your account, is under <b>More</b>. Tables turn into cards, and date and time pickers open from the bottom of the screen.</p>
<div class="help-pair">
  <figure data-shot="phone-home" data-phone><figcaption>Home on a phone</figcaption></figure>
  <figure data-shot="phone-more" data-phone><figcaption>More: the rest of the menu, with Help</figcaption></figure>
</div>
<h2>Getting help</h2>
<p>Click <b>Help</b> at the bottom of the menu to open the list of topics; click it again to close it. <span class="ui">Contents and search</span> shows every topic, with a search box: type a word such as <i>booking</i> or <i>password</i>.</p>
<div class="help-pair">
  <figure data-shot="help-menu" data-phone data-alt="The menu with Help open, listing the topics"><figcaption>Help, open in the menu</figcaption></figure>
  <figure data-shot="help-contents"><figcaption>The contents, with the search box</figcaption></figure>
</div>
<div class="tip">On an iPhone, open the app in Safari and use <b>Share, Add to Home Screen</b> to start it like an app.</div>
`,
  },
  {
    id: 'home', guide: 'user', title: 'Home and notices', short: 'Home and notices',
    summary: 'What the coloured banner means, reading notices, and the list of open defects.',
    body: `
<p><b>Home</b> is the first page after you sign in. From top to bottom it shows a defects banner (when there are open defects), the notices showing today, and the open defects.</p>
<figure data-shot="home"><figcaption>Home: the banner, the notices and the open defects</figcaption></figure>
<h2>The defects banner</h2>
<p>The banner counts the open defects you can see, by severity. Its colour tells you the worst one:</p>
<table>
  <tr><th>Colour</th><th>Meaning</th></tr>
  <tr><td><b style="color:var(--bad)">Red</b></td><td>An aircraft is <b>unserviceable: do not fly</b>. It is named in the banner.</td></tr>
  <tr><td><b style="color:var(--owe)">Amber</b></td><td>The worst defect is <b>flyable with restrictions</b>. Read it before you fly.</td></tr>
  <tr><td><b>Grey</b></td><td>Only <b>minor</b> defects, which do not affect airworthiness.</td></tr>
</table>
<figure data-shot="home-banner"><figcaption>Click the banner to open the Defects page</figcaption></figure>
<h2>Notices</h2>
<p>Administrators post notices: club news, airfield closures, changes to procedures. Pinned notices come first, then the newest. The first notice is open; click any other to read it. A notice can have pictures (click one to see it full size) and videos.</p>
<p>The <b>Home</b> menu item shows a badge when notices have been added or changed since you last looked. If there are many notices, choose how many to show per page at the bottom of the list; your choice is remembered.</p>
<h2>Open defects</h2>
<p>Below the notices is the list of open defects: unserviceable first, then restricted, then minor. Click one to read it. <span class="ui">Report a defect</span> and <span class="ui">All defects</span> are next to the heading. See <a href="#/help/defects">Reporting defects</a>.</p>
`,
  },
  {
    id: 'flight-log', guide: 'user', title: 'The flight log', short: 'Flight log',
    summary: 'Looking through the flights, and logging your own: times, tacho, passengers and take-offs.',
    body: `
<p>The <b>Flight log</b> shows everyone's flights, one month at a time: date, pilot, aircraft, route, block and airborne time, and tacho readings. Pilots do not see costs, payments or balances; only administrators see those.</p>
<figure data-shot="log-pilot"><figcaption>The flight log, as a pilot sees it</figcaption></figure>
<h2>Moving around</h2>
<ul>
  <li><span class="ui">‹</span> and <span class="ui">›</span> move a month at a time. Click the month's name to jump to another month.</li>
  <li><span class="ui">All flights</span> lists every month at once; <span class="ui">By month</span> goes back.</li>
  <li>The lists on the right filter by aircraft and by pilot.</li>
  <li>The tiles above the table add up the month: tacho time, PIC and airborne time, night time, and the hours until the aircraft's next service.</li>
</ul>
<h2>Logging a flight</h2>
<figure data-video="add-flight"><figcaption>Adding a flight: route, times and tacho. The preview works out the rest.</figcaption></figure>
<ol class="steps">
  <li>Click <span class="ui">Add flight</span>.</li>
  <li>Choose the aircraft and the date. Type the departure and destination as ICAO codes (<code>EGLK</code>) or names; pick from the suggestions.</li>
  <li>Enter the four times: <b>off blocks</b>, <b>take off</b>, <b>landing</b> and <b>on blocks</b>. Type them (<code>0930</code>, <code>9:30</code> or <code>09:30</code>) or pick them.</li>
  <li><b>Tacho start</b> is filled in from the aircraft's last flight. Change it if someone flew in between. Enter <b>tacho end</b>.</li>
  <li>Check the preview at the bottom (block, airborne, tacho and night time), then <span class="ui">Save flight</span>.</li>
</ol>
<figure data-shot="flight-editor-empty"><figcaption>The flight form</figcaption></figure>
<div class="warn"><b>Times are UTC.</b> Flight dates and times are entered and shown in UTC, as in a logbook. The UK local time is shown under each time box, so you can check it. (Calendar bookings, by contrast, are in UK local time.)</div>
<h2>More about the form</h2>
<ul>
  <li><b>Tacho end</b> cannot be lower than tacho start. If a tacho reading is missing, the flight can still be saved without one, but tell an administrator.</li>
  <li><b>On board</b>: add your passengers' names. Names you have used before are offered again; remove one from the saved list with ×. Only you and the administrators see the names.</li>
  <li><b>Flight type</b>: PIC, dual received, dual given, SIC or PIC under supervision. It decides where the time goes in your logbook.</li>
  <li><b>Take-offs and landings</b> are for your logbook: day and night counts. Normally one of each by day.</li>
  <li><b>Night time</b> is worked out for you: the part of the flight after sunset + 30 minutes, or before sunrise − 30 minutes, at the destination.</li>
</ul>
<h2>On a phone</h2>
<p>Each flight is a card, with the same details. <span class="ui">Add flight</span> opens the form from the bottom of the screen, and times are picked from a grid of hours and minutes.</p>
<figure data-shot="phone-log" data-phone><figcaption>The flight log on a phone</figcaption></figure>
<h2>Changing or deleting a flight</h2>
<p>Click the pencil at the end of one of your own flights to change it. <span class="ui">Delete flight</span> is in the same form and asks you to confirm. You can only change your own flights; ask an administrator to correct someone else's.</p>
`,
  },
  {
    id: 'logbook', guide: 'user', title: 'Your logbook: LogTen and CSV', short: 'Logbook export',
    summary: 'Send your flights to LogTen Pro X, or download them in the UK / EASA logbook layout.',
    body: `
<p>The icon next to <span class="ui">Add flight</span> sends or exports your own flights. Choose one of two:</p>
<figure data-shot="logbook-menu"><figcaption>Send or export flights</figcaption></figure>
<h2>Send to LogTen</h2>
<p>For LogTen Pro X on a Mac or iPhone. Do this on the device that has LogTen.</p>
<ol class="steps">
  <li>Choose the flights to send (new and changed flights are chosen for you).</li>
  <li>Tap each <span class="ui">Send</span> button (five flights per button). LogTen opens and asks you to approve the flights.</li>
  <li>Back in Flight log, confirm that they arrived. The app then remembers what you sent.</li>
</ol>
<p>A flight you edit after sending is marked <b>Changed since sent</b>. Sending it again updates it in LogTen instead of adding it twice. Maintenance flights are never sent, and a flight you delete here must also be deleted in LogTen.</p>
<h2>Download a CSV file</h2>
<p>Your chosen flights in the columns of the UK / EASA logbook (FCL.050): date, places and times (UTC, off and on blocks), aircraft type and registration, single-pilot time, total time, PIC name (<code>SELF</code>), day and night landings, night time, function times and remarks. Open it in a spreadsheet, or import it into another logbook.</p>
<div class="tip">The CSV assumes a single-pilot, single-engine aircraft with you in command for the whole flight. IFR, dual and instructor time are left blank: fill them in where they apply.</div>
`,
  },
  {
    id: 'calendar', guide: 'user', title: 'Calendar and booking', short: 'Calendar and booking',
    summary: 'Booking the aircraft, changing and cancelling bookings, and why a day may be closed.',
    body: `
<p>The <b>Calendar</b> shows every booking, who made it, and when the aircraft is unavailable. Choose the aircraft at the top. A coloured bar under each day shows how much of it is taken.</p>
<figure data-shot="calendar"><figcaption>The calendar for one month</figcaption></figure>
<h2>Making a booking</h2>
<figure data-video="book"><figcaption>Click a day, check the time line, add a note and book</figcaption></figure>
<ol class="steps">
  <li>Click the day (or <span class="ui">Book the aircraft</span>).</li>
  <li>The booking opens at the first free time of that day. The time line shows the day's other bookings, so you can see the gaps.</li>
  <li>Change the start and end if you need to, add a note (where you are going, a lesson), and choose an instructor if you are flying with one.</li>
  <li>Book. A booking that clashes with another, or with a period when the aircraft is unavailable, is refused with the reason.</li>
</ol>
<p>Bookings are in <b>UK local time</b>. Tick <span class="ui">All day</span> to book from midnight to 23:59.</p>
<h2>Changing or cancelling</h2>
<p>Click one of your bookings to change its times, aircraft, note or instructor, or to cancel it. You can change your own bookings only, and not once they have ended. An instructor sees the bookings they are on.</p>
<h2>List view</h2>
<p><span class="ui">List view</span> lists your bookings in a table, with Edit and Delete. The calendar remembers which view you used last.</p>
<figure data-shot="calendar-list"><figcaption>List view</figcaption></figure>
<h2>Days you cannot book</h2>
<ul>
  <li><b>Unavailable periods</b> (shown hatched): maintenance, an avionics upgrade and so on, set by an administrator.</li>
  <li><b>Unserviceable</b>: an open defect grounds the aircraft and nobody can book it. If the repair is scheduled, the calendar shows <i>Unserviceable</i> until the repair day and the aircraft can be booked from the next day. The booking form says <i>(unserviceable until dd/mm/yyyy)</i>.</li>
  <li>When every aircraft is grounded, <span class="ui">Book the aircraft</span> becomes <span class="ui">Booking closed</span>.</li>
</ul>
<p>Maintenance that is due soon, and restricted defects, show as banners above the calendar.</p>
<h2>On a phone</h2>
<div class="help-pair">
  <figure data-shot="phone-calendar" data-phone><figcaption>The month at a glance; tap a day to list it</figcaption></figure>
  <figure data-video="book-phone" data-phone><figcaption>Booking on a phone: tap a day, then Book this day</figcaption></figure>
</div>
<p>Tap a day to list its bookings underneath, then <span class="ui">Book this day</span>. The suggested time skips the bookings already there.</p>
`,
  },
  {
    id: 'defects', guide: 'user', title: 'Reporting defects', short: 'Defects',
    summary: 'How to report a defect, what the severities mean, and following it to rectification.',
    body: `
<p>Report anything wrong with the aircraft, as you would in the tech log. Administrators are emailed straight away.</p>
<figure data-shot="defects"><figcaption>The Defects page</figcaption></figure>
<h2>Reporting a defect</h2>
<figure data-video="report-defect"><figcaption>Reporting a defect with a photo</figcaption></figure>
<ol class="steps">
  <li>Click <span class="ui">Report a defect</span> (on the Defects page or on Home).</li>
  <li>Choose the aircraft. When it was found (date and time) is filled in for now; change it if it was earlier.</li>
  <li>Give it a short title and describe it: what you saw, where, and anything you did about it.</li>
  <li>Choose the <b>severity</b>, the <b>part of the aircraft</b> and <b>when it was found</b> (pre-flight, taxi, in flight, after flight).</li>
  <li>Add up to 6 photos if they help. Photos from a phone are made smaller before they are sent.</li>
  <li>The tacho reading is filled in from the last flight. Add where the aircraft is (if it is not at home) and the tech log entry reference, then send it.</li>
</ol>
<figure data-shot="defect-report"><figcaption>The defect report form</figcaption></figure>
<h2>Severity</h2>
<table>
  <tr><th>Severity</th><th>What it means</th></tr>
  <tr><td><b>Unserviceable: do not fly</b></td><td>The aircraft must not fly. It cannot be booked by anyone until the defect is closed or downgraded.</td></tr>
  <tr><td><b>Flyable with restrictions</b></td><td>It can fly within a limit, for example no night flying or no grass strips. Say what the limit is.</td></tr>
  <tr><td><b>Minor</b></td><td>Does not affect airworthiness: a cabin light, a worn seat cover.</td></tr>
</table>
<div class="warn">If in doubt, choose the more serious severity. An administrator can lower it once it has been looked at.</div>
<h2>Following a defect</h2>
<p>Click a defect to read it, with its photos (click a thumbnail to see it full size) and its history: each status change and the administrators' comments.</p>
<figure data-shot="defect-view-pilot"><figcaption>A defect, with its photos and history</figcaption></figure>
<p>The status shows where it has got to:</p>
<ul>
  <li><b>Reported</b>: not looked at yet. <b>Acknowledged</b>: an administrator has seen it.</li>
  <li><b>Awaiting parts</b>, <b>Scheduled for repair</b> (with the date), <b>Deferred</b> (with the date it must be fixed by).</li>
  <li>Closed: <b>Rectified</b> (with who did the work and the release reference), <b>No fault found</b> or <b>Withdrawn</b>.</li>
</ul>
<p>The filters at the top show open defects (the default), closed ones, the ones you reported, or all, for one aircraft or all. You can correct your own report while it is open. Once a defect is closed it cannot be changed: if the problem comes back, report it again.</p>
`,
  },
  {
    id: 'account', guide: 'user', title: 'Your account', short: 'Your account',
    summary: 'Your details, light or dark mode, and changing or resetting your password.',
    body: `
<p>Click your name at the bottom of the menu (on a phone: <b>More</b>, then your name) to open your account.</p>
<figure data-shot="account"><figcaption>Your account</figcaption></figure>
<ul>
  <li><b>Your details</b>: keep your name, contact number and licence number up to date. Administrators use them to reach you.</li>
  <li><b>Appearance</b>: light, dark, or the same as your device. It is remembered on each device.</li>
  <li><b>Change password</b>: enter your current password and a new one (at least 10 characters). Your other devices are signed out.</li>
  <li><b>Forgotten your password?</b> <span class="ui">Email me a reset link</span> sends a link to your own address.</li>
</ul>
<div class="tip">The app never asks for your password by email. Do not forward the emails it sends you: their links are personal.</div>
`,
  },
  {
    id: 'feedback', guide: 'user', title: 'Giving feedback', short: 'Feedback',
    summary: 'Tell the administrators about a problem, a confusing screen or an idea, with screenshots.',
    body: `
<p><span class="ui">Give feedback</span> is at the top of the menu (on a phone, the <b>Feedback</b> button at the top right). The About box, opened from the logo, has one too.</p>
<figure data-shot="feedback-form"><figcaption>The feedback form</figcaption></figure>
<ol class="steps">
  <li>Choose what it is about: something not working, an idea, something that could be easier, something confusing, something you like, or other.</li>
  <li>Describe it. For a problem, say what you did, what you expected and what happened instead.</li>
  <li>Attach up to three screenshots if they help: choose the files, or paste a picture straight into the form.</li>
  <li>Send. Your name and the time are added for you. Only administrators can read it.</li>
</ol>
<figure data-shot="about"><figcaption>The About box, from the logo</figcaption></figure>
`,
  },

  /* ======================================================================= administrator guide */
  {
    id: 'admin-overview', guide: 'admin', title: 'What administrators can do', short: 'Overview',
    summary: 'The extra pages in your menu, and exactly what pilots can and cannot see.',
    body: `
<p>Administrators see everything pilots see, plus the money and the running of the club. The extra menu items:</p>
<ul>
  <li><b>Manage notices</b>: notices on Home. <b>Reports</b>: people and flying totals.</li>
  <li><b>Missing tacho</b>: gaps in the tacho readings. <b>Missing flights</b>: flights a tracking service saw that nobody logged.</li>
  <li><b>Audit log</b>: who did what. <b>Feedback</b>: what people sent. <b>Release notes</b>: what has changed in the app.</li>
  <li><b>Settings</b>: users, aircraft, email, flight data, LogTen, import and export, backups and general settings.</li>
</ul>
<figure data-shot="admin-home"><figcaption>An administrator's menu</figcaption></figure>
<h2>Who sees what</h2>
<table>
  <tr><th></th><th>Pilot</th><th>Administrator</th></tr>
  <tr><td>Flight log</td><td>Everyone's flights, but <b>no costs, rates, payments or balances</b> (the server never sends them)</td><td>Everything, including each pilot's running balance</td></tr>
  <tr><td>Add or edit flights</td><td>Their own only</td><td>Anyone's, with rates and payments</td></tr>
  <tr><td>Calendar</td><td>All bookings; change their own</td><td>Change anyone's; book for someone else; maintenance slots</td></tr>
  <tr><td>Home</td><td>Read notices and defects</td><td>Also add, edit, pin, schedule and delete notices</td></tr>
  <tr><td>Defects</td><td>Report; correct their own while open</td><td>Edit, set the status, comment, delete</td></tr>
  <tr><td>Settings and the pages above</td><td>None</td><td>All of them</td></tr>
</table>
<div class="tip">The user guide is worth a read too: it is what your pilots see, and you can point them to it.</div>
`,
  },
  {
    id: 'users', guide: 'admin', title: 'People and invitations', short: 'People',
    summary: 'Adding people, sending invitations, roles and instructors, and revoking access.',
    body: `
<p><b>Settings, Users</b> lists everyone with their state: <b>Pending</b> (added, not registered yet), <b>Registered</b> or <b>Revoked</b>, with their contact number and licence number.</p>
<figure data-shot="settings-users"><figcaption>Settings, Users</figcaption></figure>
<h2>Adding someone</h2>
<ol class="steps">
  <li>Set up email first (<a href="#/help/settings">Settings, Email</a>): invitations need it.</li>
  <li>Press <span class="ui">Add user</span>: their email, optionally their name, and a role: <b>Pilot</b> (no costs) or <b>Administrator</b>. Tick <b>Instructor</b> if they can be added to bookings as an instructor.</li>
  <li>They appear as <b>Pending</b>. Nothing is sent yet.</li>
  <li>Press <span class="ui">Send invite</span> at the end of their row. The link lasts 7 days and works once; sending again replaces it.</li>
  <li>When they have registered, their row changes to <b>Registered</b>.</li>
</ol>
<figure data-shot="user-add"><figcaption>Adding a person</figcaption></figure>
<h2>Changing someone</h2>
<ul>
  <li>Edit a name, email address or role. Changing a pending person's email cancels their old link.</li>
  <li>Set a new password for a registered person if they are stuck (they can also reset it themselves).</li>
  <li><b>Revoke access</b>: they are signed out everywhere at once and cannot sign in or reset their password until you restore them. Their flights and bookings keep their name.</li>
  <li>A pending person can simply be removed. The last active administrator cannot be removed.</li>
</ul>
`,
  },
  {
    id: 'aircraft', guide: 'admin', title: 'Aircraft and maintenance', short: 'Aircraft',
    summary: 'Rates and landing fees, bookable and active, maintenance items, services and unavailable periods.',
    body: `
<figure data-shot="settings-aircraft"><figcaption>Settings, Aircraft</figcaption></figure>
<h2>An aircraft's details</h2>
<ul>
  <li><b>Registration</b>, <b>type</b>, <b>hourly rate</b> (per tacho hour), <b>landing fee</b> and <b>home airfield</b>. A flight keeps the rates in force when it was logged.</li>
  <li><b>Service every</b>: the tacho hours between services (50 by default). The Flight log shows the hours to go.</li>
  <li><b>Bookable</b>: untick it for an aircraft you only track (for Missing flights). It is hidden from the calendar and the flight form, and pilots never see it.</li>
  <li><b>Active</b>: untick it to retire the aircraft everywhere. An aircraft with flights or defects cannot be deleted, so its history is kept.</li>
  <li><b>Default aircraft</b>: the one everyone sees first.</li>
  <li>Details for LogTen and the records: ICAO type code, aircraft class, make and model, the 6-digit <b>hex code</b> (Mode S, for flight tracking), serial number and expiry dates.</li>
</ul>
<h2>Maintenance and services</h2>
<p>Add maintenance items with a due date, a due tacho, or both. They show here as <b>overdue</b> or <b>due soon</b> (within 30 days or 10 hours), and as banners on the calendar. Record each service with its date and tacho reading: the next service is counted from it.</p>
<h2>Unavailable periods</h2>
<p>Block the aircraft for a period (maintenance, an upgrade, a fly-in elsewhere). Tick <span class="ui">All day</span> for whole days. You are told how many existing bookings overlap; they are not deleted, so contact those pilots. Past periods are listed underneath and can be removed.</p>
<div class="tip">For a defect, you do not need an unavailable period: an unserviceable defect grounds the aircraft by itself, and a scheduled repair date ends the grounding. See <a href="#/help/defects-admin">Working defects</a>.</div>
`,
  },
  {
    id: 'money', guide: 'admin', title: 'Costs, payments and balances', short: 'Money',
    summary: 'How charges are worked out, recording payments, and reading each pilot\'s running balance.',
    body: `
<p>Each pilot pays for their own flying, so each has their own running balance. Only administrators see it.</p>
<figure data-shot="log-admin"><figcaption>The flight log with costs, payments and balances</figcaption></figure>
<h2>How a flight is charged</h2>
<ul>
  <li><b>Flight cost</b> = hourly rate × tacho hours (tacho end − tacho start), to the penny.</li>
  <li><b>Landing</b> = landing fee × landings at the home airfield.</li>
  <li><b>Charge</b> = flight cost + landing.</li>
  <li><b>Brought forward</b> = the pilot's balance after their previous flight. <b>Total due</b> = brought forward + charge. <b>Balance</b> = total due − amount transferred.</li>
</ul>
<p>The status pill on each row: <b>Settled</b> (paid, or carried forward into the next flight, marked <i>carried fwd</i>), <b>Owing</b> (only ever on the latest flight) or <b>Credit</b> (paid more than due). The <b>Outstanding balance</b> tile is the pilot's charges minus their payments.</p>
<h2>Recording a payment</h2>
<ol class="steps">
  <li>Open the flight (the pencil at the end of its row).</li>
  <li>Under <b>Payment</b>, enter the date it was paid and the amount transferred.</li>
  <li>Save. An underpayment carries forward into the next flight; an overpayment shows as credit.</li>
</ol>
<figure data-shot="flight-editor-admin"><figcaption>The flight form as an administrator: charges, payment and rates</figcaption></figure>
<h2>Other things only you can do</h2>
<ul>
  <li>Log a flight for any pilot, on any active aircraft.</li>
  <li>Change the <b>rates for this flight</b> (at the bottom of the form).</li>
  <li>Log a <b>maintenance</b> flight (test flight, engine run): it uses the tacho but is never charged.</li>
  <li>Filter the log by pilot: start on your own flights, or switch to all pilots or one.</li>
</ul>
`,
  },
  {
    id: 'defects-admin', guide: 'admin', title: 'Working defects', short: 'Defects',
    summary: 'Updating the status from the defect, comments, scheduled repairs, grounding and emails.',
    body: `
<p>When a pilot reports a defect, every active administrator is emailed (if email is set up), and the <b>Defects</b> menu item counts the defects still <b>Reported</b>.</p>
<h2>Updating a defect</h2>
<p>Open the defect. The box <b>Update status or add a comment</b>, above the history, does both: choose a status, write a comment, or both, and press the one button. You only need <span class="ui">Edit</span> to change the report itself.</p>
<figure data-video="defect-status"><figcaption>Changing the status and adding a comment in one go</figcaption></figure>
<figure data-shot="defect-view-admin"><figcaption>A defect as an administrator sees it</figcaption></figure>
<ul>
  <li><b>Scheduled for repair</b> asks for the date; <b>Deferred</b> asks for the date it must be fixed by.</li>
  <li><b>Rectified</b> and <b>No fault found</b> record when, by whom (the engineer or maintenance organisation), the work done and the certificate of release to service reference.</li>
  <li>Every change is added to the history with your name and the time. Comments are read by everyone who can see the defect.</li>
  <li>Rectified, No fault found and Withdrawn close the defect.</li>
</ul>
<h2>Grounding and scheduled repairs</h2>
<p>An open <b>unserviceable</b> defect grounds the aircraft: nobody can book it, administrators and maintenance slots included, until the defect is closed or downgraded. Bookings made before stay (they can be cancelled, but not moved).</p>
<p>When every unserviceable defect on the aircraft is <b>Scheduled for repair</b> with a date, the aircraft is only out until the end of the repair day: the calendar shows <i>Unserviceable</i> until then, and it can be booked from the next day. If the date passes with the defect still open, it is grounded with no end again.</p>
<figure data-shot="calendar-repair"><figcaption>The calendar until a scheduled repair: the aircraft can be booked from the day after</figcaption></figure>
<p>Restricted and minor defects do not stop bookings. If an aircraft must not be booked for another reason, add an unavailable period under Settings, Aircraft.</p>
`,
  },
  {
    id: 'notices-admin', guide: 'admin', title: 'Managing notices', short: 'Notices',
    summary: 'Writing notices with pictures and videos, pinning them, and scheduling when they show.',
    body: `
<figure data-shot="notices-admin"><figcaption>Manage notices: every notice and its state</figcaption></figure>
<p>The list shows each notice's state: <b>Showing</b>, <b>Scheduled</b> (starts later) or <b>Ended</b>.</p>
<h2>Writing a notice</h2>
<ol class="steps">
  <li>Add a notice. Give it a title.</li>
  <li>Write the text with the toolbar: headings, bold, italic, lists, quotes, links and dividing lines.</li>
  <li>Choose <b>active from</b> and, if it should end, <b>active to</b> (blank: no end).</li>
  <li>Tick <b>pin to the top</b> for something everyone must see first.</li>
  <li>Save. It shows on everyone's Home from its start date.</li>
</ol>
<figure data-shot="notice-editor"><figcaption>The notice editor</figcaption></figure>
<h2>Pictures and videos</h2>
<p>Use <span class="ui">Photo / video</span>, or drop files onto the text. Click one in the editor to choose its size (Small, Medium, Large or Full width) or to remove it.</p>
<ul>
  <li>Photos: PNG, JPEG, GIF or WebP up to 10 MB (made smaller before sending).</li>
  <li>Videos: MP4, MOV or WebM up to 100 MB. MP4 (H.264) plays everywhere.</li>
</ul>
<div class="tip">Files are kept in the database, so backups grow with them. A file you remove from a notice is deleted when you save.</div>
`,
  },
  {
    id: 'reports', guide: 'admin', title: 'Reports', short: 'Reports',
    summary: 'People counts, flying totals, who owes money, and a row for each person.',
    body: `
<p>Choose a period: 30 days, 90 days, 12 months or all time.</p>
<figure data-shot="reports"><figcaption>Reports</figcaption></figure>
<ul>
  <li><b>People</b>: registered, invited, revoked, administrators, instructors, who signed in recently and who never has.</li>
  <li><b>Flying</b> in the period, and tacho hours by month.</li>
  <li><b>Who owes money</b> (all time), and active people with no flight in 90 days.</li>
  <li>A sortable row per person: flights, tacho, block and airborne time, landings, passengers, charges, paid, outstanding, last flight, bookings, sessions instructed, feedback sent. Click a column heading to sort.</li>
</ul>
<p>Export it as CSV. Maintenance flights are never counted.</p>
`,
  },
  {
    id: 'missing-tacho', guide: 'admin', title: 'Missing tacho', short: 'Missing tacho',
    summary: 'Find flights nobody logged: places where one flight\'s tacho start is not the previous end.',
    body: `
<p>When one flight's tacho start is higher than the previous flight's tacho end, someone flew in between and did not log it (or a reading is wrong). <b>Missing tacho</b> lists those gaps, and the menu item counts them.</p>
<figure data-shot="missing-tacho"><figcaption>Gaps in the tacho</figcaption></figure>
<ul>
  <li>Each gap shows the flights either side and the hours missing.</li>
  <li><span class="ui">Add flight</span> opens the flight form for the gap, with the tacho readings filled in; <span class="ui">Maintenance</span> logs it as a maintenance flight (a ground run, a test flight), which is never charged.</li>
  <li>Add a note to a gap you have explained (a ground run, a reading corrected), so you know it is dealt with.</li>
</ul>
`,
  },
  {
    id: 'missing-flights', guide: 'admin', title: 'Missing flights and flight data', short: 'Missing flights',
    summary: 'Compare the log with OpenSky or Flightradar24, sync nightly, and choose the source.',
    body: `
<p><b>Missing flights</b> compares the flight log with what a flight-tracking service saw of each aircraft (by its hex code), and lists the flights nobody logged.</p>
<figure data-shot="missing-flights"><figcaption>Missing flights</figcaption></figure>
<ul>
  <li>Each flight shows its date, aircraft, callsign, route, the times it was seen (UTC) and whether it is <b>Logged</b> or <b>Not logged</b>. Tick <span class="ui">Only flights not in the log</span> to hide the rest.</li>
  <li>A flight counts as logged when a logged flight on the same aircraft overlaps it (within 20 minutes). Several tracked flights can belong to one entry, for example circuits with full-stop landings.</li>
  <li><span class="ui">Add flight</span> logs it, with the date, times and route filled in. Choose the pilot.</li>
  <li>Click the route to see the track on a map, when one has been fetched.</li>
  <li><span class="ui">Dismiss</span> hides a flight that is not one to log: another operator's flight, a ground run, a duplicate. Give a reason if you like. It no longer counts as not logged, and the next sync does not bring it back (it is kept, not deleted). Tick <span class="ui">Show dismissed</span> to see those flights, with who dismissed them and why, and <span class="ui">Restore</span> one to put it back.</li>
</ul>
<h2>Choosing the source</h2>
<p><b>Settings, Flight data</b> chooses which service to use: <b>OpenSky Network</b> or <b>Flightradar24</b>. Only the chosen one is used; there is no automatic fallback.</p>
<figure data-shot="settings-opensky"><figcaption>Settings, Flight data</figcaption></figure>
<p>The sync panel for the chosen source is there too: <span class="ui">Sync now</span> asks for the last 7 days (to yesterday, UTC), skipping days already stored, and <b>Sync every night</b> does the same just after midnight. <b>Fetch older days</b> goes further back. It shows the last run and the credits used.</p>
<ul>
  <li><b>OpenSky</b>: free, needs an API client id and secret from your OpenSky account. Each two-day request costs credits; the remaining credits are shown after each lookup.</li>
  <li><b>Flightradar24</b>: needs an API key (Explorer plan or higher). <span class="ui">Check key</span> asks FR24's usage report, which costs no flight credits, and shows the credits used in the last 30 days. It reports actual take-off and landing times where it has them.</li>
  <li>Keys and secrets are stored encrypted and never shown again. Use the test box to try either source for an aircraft and a day or period.</li>
</ul>
<div class="tip">If a service cannot be reached, the reason is shown (for example a timeout) and written to the app log. Some hosting providers are blocked by OpenSky; Flightradar24 is the alternative.</div>
`,
  },
  {
    id: 'audit', guide: 'admin', title: 'Audit log, feedback and release notes', short: 'Audit and feedback',
    summary: 'Who did what and when, the feedback people sent, and what has changed in the app.',
    body: `
<h2>Audit log</h2>
<p>Every sign-in (and failed sign-in), registration and password reset, and every change: flights, bookings, people, aircraft, settings, notices, defects, imports, backups, restores and exports. Filter by kind, person, text and dates; export as CSV. Entries hold a short description, never passwords or uploaded files, and are kept for two years.</p>
<figure data-shot="audit"><figcaption>The audit log</figcaption></figure>
<h2>Feedback</h2>
<p>Everything people sent with <span class="ui">Give feedback</span>, newest first. Open one to read it and see its screenshots, then <span class="ui">Acknowledge</span> it (or mark it new again), edit it, or delete it.</p>
<figure data-shot="feedback-inbox"><figcaption>The feedback inbox</figcaption></figure>
<h2>Release notes</h2>
<p>One entry per day: what is new, what is fixed, and features suggested for later. The version at the bottom of the menu (<code>yyyy.mm.dd.x</code>) tells you which release is running.</p>
<figure data-shot="release-notes"><figcaption>Release notes</figcaption></figure>
`,
  },
  {
    id: 'settings', guide: 'admin', title: 'Email, LogTen and general settings', short: 'Settings',
    summary: 'SMTP for invitations and alerts, the LogTen field mapping, the public address and the About box.',
    body: `
<h2>Email</h2>
<p>Invitations, password resets and defect alerts need email. Enter your provider's SMTP host, port, security (STARTTLS, SSL/TLS or none), user, password and From address, then send a test email to yourself.</p>
<figure data-shot="settings-email"><figcaption>Settings, Email</figcaption></figure>
<h2>LogTen</h2>
<p>Which of the app's data goes into which LogTen field when pilots use <i>Send to LogTen</i>. Only data of a fitting kind is offered for each field. Add your own LogTen custom fields under <b>My own fields</b>. <span class="ui">Reset</span> goes back to the default mapping. It applies to every pilot.</p>
<figure data-shot="settings-logten"><figcaption>Settings, LogTen</figcaption></figure>
<h2>General</h2>
<p>The <b>public address</b> of the app (used for the links in emails, so set it to the address people actually use), and the creator name and short biography shown in the About box.</p>
<figure data-shot="settings-general"><figcaption>Settings, General</figcaption></figure>
`,
  },
  {
    id: 'data', guide: 'admin', title: 'Import, export and backups', short: 'Import and backups',
    summary: 'CSV export and import with a preview, automatic backups, and restoring one.',
    body: `
<h2>Export</h2>
<p><b>Settings, Import / export</b> exports flights as CSV, filtered by aircraft, pilot and dates. The columns match the old spreadsheet, plus aircraft, pilot, rates and flight type. Aircraft and people can be exported and imported too.</p>
<figure data-shot="settings-data"><figcaption>Settings, Import / export</figcaption></figure>
<h2>Import</h2>
<p>Import the app's own export, the CSV downloaded from the spreadsheet, or a plain CSV with <code>date,from,to,off,on,takeoff,landing,start,end</code>. Dates can be DD/MM/YYYY or YYYY-MM-DD; times are taken as UTC. You see a preview first. Flights already there (same pilot, aircraft, date, route and off-blocks time) are skipped.</p>
<h2>Backups</h2>
<p>A backup is made shortly after the app starts and then at a regular interval; the newest few are kept. <b>Settings, Backup</b> lists them: download one, make one now, or restore.</p>
<figure data-shot="settings-backup"><figcaption>Settings, Backup</figcaption></figure>
<ol class="steps">
  <li>Choose <span class="ui">Restore</span> on a backup in the list, or upload a backup file you downloaded.</li>
  <li>Check what is in it: the number of flights, bookings, people and aircraft, and the last flight.</li>
  <li>Confirm. The current data is saved as a backup first, then replaced in one step. The audit log is kept.</li>
</ol>
<div class="warn">Keep a copy of a backup somewhere other than the server: download one now and then.</div>
`,
  },
];
