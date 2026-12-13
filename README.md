# Flight Cost Log

Tracks the cost of hiring a club aircraft: flights, tacho-based charges, landing fees, payments and a running balance. Self-hosted, one user, works on desktop and phone. It replaced a Google Sheet; the sheet's CSV download can still be imported. Behaviour and UI are ported from `reference/prototype.html`; `CLAUDE.md` holds the original brief.

## What it does

* **Home**: the first page after signing in (and whenever the app opens without a page in the address). Everyone sees a red banner when there are open defects (it opens the Defects page), the notices showing today (pinned ones first) and the open defects. Administrators manage notices under *Manage notices*. See [Home and notices](#home-and-notices).
* **Defects**: pilots report aircraft defects; administrators work them through to rectified. See [Aircraft defects](#aircraft-defects).
* **Flight log**: one month at a time, with month navigation, an aircraft filter and a pilot filter.
* **Calendar**: book the aircraft. A new booking opens at the first free time on that day, not on top of an existing one. Everyone sees every booking and who made it. You edit your own; admins edit anyone's. Clashes and unavailable periods are refused.
* **Settings** (admins): users, aircraft (maintenance and unavailable dates), email (SMTP), import and export, backups, general.
* **Account**: change your name and password.
* **Help**: a user guide for everyone and an administrator guide for administrators, with screenshots and short clips. See [Help](#help).

### Who sees what

| | Pilot (standard user) | Administrator |
| --- | --- | --- |
| Flight log | Everyone's flights: date, times, from, to, tacho readings, pilot, aircraft. **No costs, rates, payments or balances** (the server never sends them) | Everything, including per-pilot running balances. Starts on your own flights; switch to all pilots or one pilot |
| Add or edit flights | Their own only (aircraft, pilot, rates and payments are not theirs to set) | Any flight, rates and payments included |
| Calendar | See all bookings and who made them; create, change and cancel their own | Same, for anyone's, and book on someone's behalf |
| Home | Read the notices showing today and the open defects | Same, and add, edit, pin, schedule and delete notices (*Manage notices*) |
| Defects | See defects on the aircraft they can book (and all their own reports), with comments; report defects; correct their own while open. Cannot delete, comment or set the status | Everything: edit any defect, set the status, record the rectification, comment, delete |
| Settings | None | All of it |

Each pilot has their own running balance (brought forward, paid, balance), because each pays for their own flying. The money side lives under the administrator.

### Accounts and registration

* The first start creates the default global administrator from `ADMIN_EMAIL` and `ADMIN_PASSWORD`. If no password is given one is generated and printed once in the container logs.
* **Invite only.** There is no public sign-up. An administrator adds a person under Settings, Users (email, optional name, role). They appear in the list as **Pending** with a **Send invite** button at the end of the row. Sending emails them a link (valid for 7 days, works once; sending again replaces it). On that page they give their name, a contact number, their pilot licence number and a secure password (at least 10 characters), and are signed in. Their row then changes to **Registered**.
* Sending invitations needs email, so set up SMTP first (Settings, Email). Adding someone sends nothing until you press the button. Changing a pending person's email address cancels the old link.
* **Revoke access** at any time (Settings, Users): they are signed out everywhere at once and cannot sign in or reset their password until you restore them. Flights and bookings keep their name. A pending person can be removed instead.
* **Account page**: everyone keeps their own name, contact number and licence number up to date, can change their password, and can ask for a reset link to be emailed to themselves.
* Forgot password: emailed reset link, valid for an hour. A reset or password change signs out other devices.
* Passwords are hashed with scrypt, at least 10 characters. Sign-in, invitation and reset requests are rate limited. Revoking a user signs them out at once. The last active administrator cannot be removed.

## Stack

| Part | Choice |
| --- | --- |
| Backend | Node 24 + TypeScript, Hono |
| Database | SQLite (`node:sqlite`) on a mounted volume |
| Frontend | Vanilla JS/CSS (ES modules, no build step) over a JSON API |
| Email | nodemailer, SMTP settings kept in the database (password encrypted); every email is HTML with a plain-text version (`src/emailTemplate.ts`) |

`node:sqlite` is flagged experimental in Node 24 and prints a warning on start. `src/db.ts` is the only file that touches it.

## Run it

```bash
cp .env.example .env        # set ADMIN_EMAIL and ADMIN_PASSWORD
docker compose up -d --build
```

Open `http://<server>:3000` and sign in as the administrator. Health check: `GET /healthz`. Migrations run on start. Existing data is carried over: current flights go to the first administrator and the old global rates become the first aircraft, registered as G-AAAA until you change it in Settings, Aircraft.

### Unraid

* Put the project in `/mnt/user/appdata/flightlogger/` and run the commands above, or use the Compose Manager plugin.
* In `.env`: `PUID=99`, `PGID=100`, `DATA_DIR=/mnt/user/appdata/flightlogger/data`, `BACKUP_HOST_DIR=/mnt/user/appdata/flightlogger/backups`. Create those folders first, and make them writable by that user (`chown -R 99:100 /mnt/user/appdata/flightlogger/data /mnt/user/appdata/flightlogger/backups`). If the logs say `unable to open database file` or `Cannot write to the data folder`, this is the cause: the container runs as `PUID:PGID` and the host folders are owned by someone else.
* The container has a `HEALTHCHECK`. Behind a reverse proxy over HTTPS set `COOKIE_SECURE=1` and set the public address in Settings, General so email links are right.

### Local development

```bash
npm install
npm test
npm run build && ADMIN_PASSWORD=change-me-please npm start
```

Or in Docker, next to the production container: `docker compose -f docker-compose.dev.yml up -d` runs this folder's source on port 3100 (`DEV_PORT`, the same as production, so stop that one first) with the production database (`data/flightlogger.db`), so never run both at once. A change in `src/` restarts the server (the whole folder is watched, so files replaced by git, such as on a checkout or rebase, are noticed too) and a change in `public/` reloads open browser tabs (`npm run dev`, `DEV_RELOAD=1`). Stop it with `docker compose -f docker-compose.dev.yml down`.

## Configuration

Most settings are in the app. Environment variables are for what must exist before the app starts.

| Variable | Default | Meaning |
| --- | --- | --- |
| `ADMIN_EMAIL`, `ADMIN_NAME`, `ADMIN_PASSWORD` | `admin@localhost` | Default administrator, first start only. `APP_PASSWORD` is still accepted as the password |
| `SESSION_SECRET` | random, stored in the database | Signs sessions and encrypts the SMTP password |
| `COOKIE_SECURE` | `0` | `1` when served over HTTPS |
| `PORT` | `3000` | Host port in compose |
| `TZ` | `Europe/London` | |
| `DB_PATH` | `/data/flightlogger.db` | SQLite file |
| `BACKUP_DIR`, `BACKUP_KEEP`, `BACKUP_INTERVAL_HOURS` | `/backups`, `14`, `24` | Automatic backups |

## Settings pages

* **Users**: add people and send their invitation, see who is Pending, Registered or Revoked (with contact number and licence number), edit names, emails and roles, set a new password for a registered person, revoke or restore access, remove or delete.
* **Aircraft**: add, edit, deactivate or delete aircraft (registration, type, hourly rate, landing fee, home airfield). **Bookable** (on by default): untick it for an aircraft that is only tracked, for example on OpenSky. An aircraft that is not bookable is left out of the calendar, the flight editor and the header for everyone, administrators included, and pilots do not receive it at all; the server refuses pilots' bookings and flights on it. An administrator can still log a flight on it from *Missing flights* (Add flight) or edit flights already on it, and the OpenSky sync still covers it while it is active. **Active** unticked retires an aircraft everywhere. The aircraft CSV export and import carry a Bookable column (a file without it imports as bookable). Maintenance items per aircraft with a due date, a due tacho or both; they show as overdue or due soon (30 days or 10 hours) here and as a banner on the calendar. Unavailable periods are listed with the past ones underneath, so an old one still on the calendar can be removed. Unavailable periods (and bookings) have an All day tick that sets midnight to 23:59; you are told how many existing bookings overlap.
* **Email**: SMTP host, port, connection security (STARTTLS, SSL/TLS or none), whether to check the server certificate, user, password, From address, and a test email to yourself.
  Emails (invitation, password reset, new defect, test) share one layout: the FLIGHT LOG plate as styled text (shows even when pictures are blocked), a card with the heading, a coloured warning where it matters (an unserviceable aircraft), a details table, a button with the address also written out, and a footer saying why it was sent, that its links are personal and not to forward it, and that the app never asks for a password by email. A plain-text version goes with each one.
* **Flight data** (the tab was called OpenSky; its address is still `#/settings/opensky`): choose the **flight data source**, OpenSky Network or Flightradar24, for Missing flights and its sync (see below); the sync panel for the chosen source; the **Flightradar24 API** key (stored encrypted, never sent back; **Check key** asks FR24's usage report, which costs no flight credits, and shows the credits used in the last 30 days); and the OpenSky keys. The test box has a *Source* list, so either can be tried whichever is chosen. For OpenSky: the OpenSky Network API client id and secret (create an API client under Account on opensky-network.org; the secret is stored encrypted), and a test box that lists an aircraft's flights on a day or over a period of up to 62 days, from a registration or 6-digit hex code. OpenSky lets one request touch at most two UTC days, so a period is fetched in two-day pieces (`chunks()`). Each piece costs credits (30 each when measured in December 2026, so a month is about 450 of a standard account's 4,000 a day); there is no endpoint for the balance, so the app keeps the `X-Rate-Limit-Remaining` header from OpenSky's last answer and shows it, with what each lookup used and, after a 429, when to try again. When OpenSky or hexdb.io cannot be reached or answers with an error, the app answers 424 with the reason (for example `fetch failed (ETIMEDOUT …)`) and writes it to the app log as `Flight data: …`. It does not use 502, because reverse proxies replace a 502 with their own error page and the reason is lost. Each outside request gives up after 15 seconds. Code: `src/opensky.ts`, tests in `test/opensky.test.ts`.
* **Import / export**: CSV export with filters, and CSV import with a preview.
* **Backup**: list, download, create and restore database backups (restore from the list, or upload a downloaded file).
* **General**: public address (for the links in emails), and the creator name and short biography shown in the About box.


## Phone layout

Screens up to 760 pixels wide (iPhones and the like) get their own layout from `public/mobile.css`, linked with a media query so computers never load it. Slim top bar (the logo opens About, a Feedback button sits at the top right), a bottom tab bar (Home, Flight log, Calendar, More) and a More sheet for the rest of the menu. Tables become cards (`labelTables()` in `app.js` copies each column heading onto its cells as `data-label`). The calendar is a month overview, and tapping a day lists it underneath with a Book this day button. Dialogs and the date and time picker are bottom sheets. In the booking dialog, From and To sit side by side. It also lists the day's bookings as text (the timeline is desktop only), and the suggested time skips them, moving to the next free day if needed. Fields are 16px so iOS does not zoom, and the layout respects the notch and home bar (`viewport-fit=cover`). Change phone styling there; leave `styles.css` for the desktop.

## Release notes

Administrators see **Release notes** in the left menu: one line per day, newest first, one open at a time, with what is new, what is fixed and features suggested for future releases (not chores or tests). They live in `public/js/release-notes.js`: every commit updates the release notes. One entry per day: if today already has one, add to it (and tidy it) instead of starting another, and keep the wording current if a later commit changes an earlier item.

## Version

The bottom of the left menu shows a small version, `yyyy.mm.dd.x`: the date of the latest commit and how many commits were made that day (`2026.12.01.3` is the third). Hover for the commit id. In development it is read from git. The Docker build reads it from the `.git` folder (the build stage installs git and runs `scripts/writeVersion.mjs`, which saves `dist/version.json`), so build from a clone of the repository. Without a `.git` folder in the build the menu shows `dev`. Code: `src/version.ts`.

## Caching and proxies

Every `/api/*` answer carries `Cache-Control: no-store` (a route may set its own, as feedback images do). This matters behind Cloudflare or another proxy: Cloudflare caches by file extension, so without it a `.csv` export can be served from an old copy. If you ever see stale data through a proxy, purge its cache for the site or add a cache rule that bypasses `/api/*`.

## Calendar list view

The calendar has a *List view* button (it remembers your choice) that lists bookings in a table: `GET /api/bookings/list` returns everyone's for an administrator and only the caller's (as pilot or instructor) for a pilot. Edit and Delete use the normal booking rules: your own bookings, or any for an administrator, and never once a booking has ended.

## Reports

Administrators have a *Reports* page (`/api/admin/reports/users`, `.csv` for the export). Choose a period (30 days, 90 days, 12 months or all time). It shows people counts (registered, invited, disabled, administrators, instructors, recent and never signed in), flying totals for the period, tacho hours by month, who owes money (all time), active people with no flight in 90 days, and one sortable row per person (flights, tacho, block and airborne time, landings, passengers, charges, paid, outstanding, last flight, bookings, sessions instructed, feedback sent). Maintenance flights are never counted. The calculations are in `src/reports.ts`, covered by `test/reports.test.ts`.

## Times are UTC
Flight times (off blocks, take off, landing, on blocks) and the flight date are stored and shown in UTC; UK local time (GMT/BST, worked out with `Intl`, so it follows clock changes) is shown under each field in the flight editor. Calendar bookings are different: they are scheduling slots and stay in UK local time. Schema version `UTC_TIMES_VERSION` marks where the change happened: the migration converted existing flights, and restoring an older backup converts its flights. The CSV export carries a `Times` column (`UTC`); on import, times in the file are always taken to be UTC and are not converted.

## Missing flights (OpenSky or Flightradar24)

Administrators have a *Missing flights* page: every flight the chosen flight data source saw the club's aircraft make, kept in the database, each checked against the log. A flight counts as logged when a logged flight on the same aircraft overlaps OpenSky's first and last seen times within 20 minutes (an entry without times matches any OpenSky flight on its date). The rest show as **Not logged** with an **Add flight** button that opens the editor with the date, airfields and take-off and landing times filled in. Flights with a track have a **Route** button: an interactive map of the path (drag and pinch on a phone, drag and scroll with a mouse), with **Map** (OpenStreetMap tiles) and **Satellite** (Esri World Imagery with Esri's place labels) views, start, end and airfield markers, dashed lines where no receiver heard the aircraft, and **Whole route** to zoom back out. Under it, an altitude profile: move along it and a marker shows where the aircraft was at that moment. The map library is Leaflet 1.9.4 (BSD-2), kept in `public/vendor/leaflet-1.9.4/` so the content security policy allows no outside scripts; only the two tile servers are added to `img-src`. Files under `/vendor/` are cached for a year, since each folder is named with its version. Both tile services require the attribution shown on the map; OpenStreetMap's tile policy suits light use like this, and heavy use should move to a commercial tile provider.

How it is fetched (`src/flightSync.ts`, tests in `test/flightSync.test.ts`):

* The sync controls are on Settings, Flight data (the Missing flights page only lists flights): every night at 00:00:30 server time (it can be switched off there), and when an admin presses **Sync now**, for each active aircraft, the last 7 UTC days up to yesterday. Days are UTC, like flight dates and OpenSky's own day partitions, so each day is one request (30 flight credits when measured in December 2026).
* A day is stored once. OpenSky processes a day some hours after it ends, so a day synced less than 20 hours after it ended is asked for again on a later run; after that it is final and never asked for again. Missed nights (server off) are caught up within the 7 days. **Fetch older days** backfills from a date, up to 62 days.
* **Fetch older days** is a one-off: the date applies to that sync only and is never stored (the run log records it), so Sync now and the nightly sync keep to the last 7 days. The date box clears once the sync starts and has `autocomplete="off"` so a browser does not refill it on reload.
* While a sync runs, **Cancel sync** replaces Sync now (`POST /api/admin/missing-flights/cancel`). The sync stops before its next OpenSky request (including during the pause between track requests); what it already stored is kept and the run is recorded as cancelled.
* Any error stops the sync straight away: no further aircraft, days or tracks. Data stored before the error is kept, the failing day is not marked as stored (so the next sync asks for it again), and the error, with the aircraft and day it happened on, shows on Settings, Flight data.
* The aircraft's Mode S hex code comes from Settings, Aircraft (*Mode S hex code*). If blank it is looked up from the registration on hexdb.io once and saved there.
* Tracks (`/tracks/all`) are fetched only for flights that ended in the last 48 hours: OpenSky charges more the older a track is (about 34 credits a day old, 360 at five days) and refuses old ones outright (a 429 with a retry time of about 290 years, which the app treats as "not available", not as out of credits). Tracks are trimmed to the flight's own times.
* OpenSky keeps separate allowances for the flights endpoints and for tracks and states; Settings, Flight data shows both balances, from the `X-Rate-Limit-Remaining` header of the last answer. Running out stops the run and the panel says when to try again.
* OpenSky sometimes reports one flight twice, seconds apart, with only one row knowing an airfield. Rows for the same aircraft that start and end within 5 minutes of each other are stored as one flight, keeping whatever either knew, and each sync merges any such pair already stored.
* Tables: `opensky_flights` (one row per flight, unique on source, hex code and first seen, with the raw row from the source and the track as JSON), `opensky_days` (which aircraft-days are stored for each source and whether they are final), `opensky_runs` (the last 200 runs, each with its source; the chosen source's latest is shown on Settings, Flight data). A restore from a backup made before this feature keeps the stored history.

### Choosing the source: OpenSky or Flightradar24

Settings, Flight data has a choice of **OpenSky Network** (free) or **Flightradar24** (paid API; the Explorer plan, $9 a month, is enough). Only the chosen source is used: there is no fallback, so if it fails the sync stops and says why. Each source keeps its own days and flights (the `source` column), so switching does not throw anything away and switching back carries on where that source left off. Missing flights lists the chosen source's flights only. The source cannot be changed while a sync runs, and the Flightradar24 key cannot be removed while Flightradar24 is chosen.

Flightradar24 (`src/fr24.ts`, tests in `test/fr24.test.ts`):

* API: `https://fr24api.flightradar24.com/api`, with `Authorization: Bearer <key>` and `Accept-Version: v1`. The key comes from Key management on the FR24 API site and is stored encrypted in `app_settings` (`fr24.api_key`); it is never sent to the browser or written to the audit log. FR24 also gives a sandbox key, which returns fixed sample data whatever is asked and costs nothing: useful to check that the server can reach FR24 before subscribing.
* Flights come from **Flight summary (light)**, asked for by registration (not hex code), up to 14 days per request: take off and landing times, origin, destination (the actual one if it diverted), callsign, hex and first and last seen. The sync asks for each aircraft's days still to fetch in runs of consecutive days, so the nightly sync is one request per aircraft. Days are UTC and become final 20 hours after they end, as with OpenSky. A day is stored under the registration it was asked for.
* Missing flights shows Flightradar24's take off and landing times (column *Airborne*) and matches the log against them; where one is missing it uses first or last seen (marked *). **Add flight** fills the take off and landing times from them.
* Tracks (**Flight tracks**, 40 credits each) are fetched for every new flight up to 30 days old (`FR24_TRACK_MAX_DAYS`, the Explorer plan's history). FR24 altitudes are in feet and are stored in metres, like OpenSky's, so the same map and altitude chart work.
* Costs: 2 credits per flight found (3 when older than 30 days), 1 for an empty answer, 40 per track. There is no balance call, so the app shows the credits used in the last 30 days from FR24's usage report (`/usage`), refreshed after each sync, test lookup and key check.
* Limits: requests are spaced to at most 10 a minute (Explorer). The Explorer plan reaches back 30 days, so a **Fetch older days** further back is refused by FR24 and the run says so. Errors are clear: a refused key (401), credits used up (402), the rate limit (429) or a refused request (400, with FR24's own reason).
* Flightradar24's terms limit keeping its data to 30 days. This app is for private, non-commercial use and keeps it like OpenSky's; anyone using it otherwise should check FR24's terms.
* API: `GET /api/admin/flight-data` (both sources, no secrets), `PUT /api/admin/flight-data/source` (`{source: 'opensky' | 'fr24'}`), `PUT /api/admin/fr24` (`{apiKey}` or `{remove: true}`), `POST /api/admin/fr24/check`, and `POST /api/admin/opensky/flights` takes `source` for the test box.


**Dismiss**: a flight that is not one to log (another operator's, a ground run, a duplicate) can be dismissed with an optional reason (`POST /api/admin/missing-flights/:id/dismiss`, `{ note }`). It is hidden, no longer counts as not logged, and stays stored with `dismissed_at`, `dismissed_by` and `dismiss_note`, so a sync that sees it again (which updates the row in place) does not bring it back; deleting it would. *Show dismissed* lists them with *Restore* (`DELETE` on the same address). Both are in the audit log.
## LogTen field mappings
LogTen's API (v2) cannot be asked for its fields: it has only `addEntities` and `modifyEntities`, no schema call and no reply. `src/logtenFields.ts` therefore carries a curated list of LogTen's Flight fields (from LogTen's published API reference), grouped by category, and a list of the app's own data (flight date, the four UTC times, total/block/airborne/night time, tacho, take-offs and landings, PIC and passenger names, aircraft...). **Settings, LogTen** lets an administrator pick, for each LogTen field, which data goes in it (only data of a fitting kind is offered), save it, or reset. It is stored in `app_settings` as `logten_mapping` and applies to every pilot; until saved, the default mapping (what the app has always sent) is used. The flight date must always be sent. Fields the built-in list lacks, such as an administrator's own LogTen custom fields, can be added under "My own fields" (exact `flight_...` name and kind); they are kept as `logten_ownfields` and cleared by Reset.

## Logbook CSV
The icon at the top of the Flight log offers **Download a CSV file** as well as Send to LogTen. `POST /api/logbook/csv` (`src/logbook.ts`) turns the pilot's chosen flights into the columns of the UK / EASA Part-FCL logbook (FCL.050 sample format): date, departure place and time, arrival place and time (UTC, off and on blocks), aircraft type (the aircraft's description) and registration, single-pilot time SE and ME, multi-pilot time, total time, name of PIC (`SELF`, or the PIC name edited on the flight), landings day and night, night time (see below), IFR, PIC, co-pilot, dual and instructor time, and remarks. The file assumes a single-pilot, single-engine aircraft with the pilot in command for the whole flight; IFR, dual and instructor time are left blank.

## Night hours
Each flight's night time is the part of off blocks to on blocks (UTC) after sunset + 30 minutes or before sunrise - 30 minutes at the **destination** airfield. Sunrise and sunset are calculated in `src/calc.ts` (`sunTimes`, `nightMinutes`; NOAA solar formulas, within about a minute) from the airfield's position in `public/airfield-pos.json` (ICAO to latitude and longitude, European airfields). Regenerate it with `node scripts/airfields.mjs airports.csv` (OurAirports, public domain). Night time is computed when shown, not stored. It shows in the flight editor and the Flight log tiles, and is sent to LogTen as `flight_night`. A destination not in the list gives no night time. It does not set the night take-off and landing counts; those stay as entered.

## LogTen Pro X
Pilots can send their own flights to LogTen Pro X (Mac or iPhone) with **Send to LogTen** on the Flight log. LogTen has no web API; it has a URL scheme (`logten://v2/addEntities?package=...`, [API docs](https://github.com/Coradine/LogTenProAPI)) that the app on the pilot's device handles and asks them to approve. The server builds the links (`src/logten.ts`, `src/routes/logten.ts`) in batches of five flights, and the browser shows them as buttons to tap on the device that has LogTen. LogTen reports nothing back, so the pilot confirms afterwards and the app stores a fingerprint of what was sent (`logten_sent`), which flags a flight edited later as "Changed since sent". Each flight has a stable `flight_key` (`flightlog:<id>`), so sending again updates it instead of duplicating it.

Mapping (checked on the Mac app): Out = off blocks, Off = take off, On = landing, In = on blocks, sent exactly as recorded (flight times are UTC); total time = block time, and the flight type (PIC, Dual received, Dual given, SIC or PIC under supervision, chosen on each flight) decides whether that time goes to PIC, Dual received, Dual given (also PIC), SIC or P1US; air time; tacho start and end; aircraft registration its ICAO type code and its class, e.g. Single-Engine Land (Settings, Aircraft, "ICAO type code" and "Aircraft class"), plus make and model; engine type is available to map to a field of your own; passengers; day and night take-offs and landings (recorded on each flight); remarks "Imported from Flight Log". Maintenance flights are never sent. Not sent yet: crew or instructor, deleted flights (remove them in LogTen by hand).

## Home and notices

**Home** (`#/notices`, or `#/home`) is the start page. When there are open defects, a banner at the top (red when an aircraft is unserviceable, amber when the worst is restricted, grey when all are minor) gives the count by severity, names any unserviceable aircraft ("do not fly") and opens the Defects page when clicked. Below it, Home shows the **notices** showing today, then the **open defects** that person can see. Only the first notice is open (pinned ones come first); the others are collapsed to their title, author and dates, and open with a click. The open defects are one list, unserviceable first, then restricted, then minor, newest first within each, up to 10 with a link to the rest. A notice you open stays open when the page refreshes itself. A row opens the defect; *Report a defect* and *All defects* are beside the heading.

Administrators add notices under **Manage notices**: a title, the text (a rich text editor: headings, bold, italic, underline, strikethrough, bulleted and numbered lists, quotes, links, dividing lines, undo), an **active from** date, an optional **active to** date (blank: no end) and **pin to the top**. The list there shows every notice with its state: *Showing*, *Scheduled* (starts later) or *Ended*.

**Viewing photos**: a photo in a notice, a defect's photos and feedback screenshots open full size in an image viewer over the page (`imageViewer` in `public/js/common.js`), not in a new tab: previous and next (buttons, arrow keys or a swipe) when there are several, closed with ✕, Esc or a click outside the picture. Ctrl-click or a middle click still opens a new tab. A defect's photos show as small square thumbnails, in the defect and in its edit form; a click opens the viewer.

**Photos and videos**: the editor's *Photo / video* button (or dropping files on the text) uploads them to `POST /api/admin/notices/media` and puts each on its own line where the cursor is. Click one in the editor to choose its size, *Small*, *Medium* (the default), *Large* or *Full width* (a third, half, three quarters or all of the width; larger on phones), or to remove it. Photos: PNG, JPEG, GIF or WebP up to 10 MB, scaled to 2000 px before sending. Videos: MP4, MOV or WebM up to 100 MB, sent as they are (they play in the page with the browser's controls, so H.264 MP4 is the safest choice). The type is checked from the file's bytes. Files are stored in the database (`notice_media`), so backups grow with them; a file removed from a notice, or uploaded and never saved, is deleted when the notice is saved or after a day. `GET /api/notices/media/:id` serves a file only to administrators or, for others, while its notice is showing; it supports range requests so videos can seek. A reverse proxy in front of the app must allow 100 MB request bodies for video uploads (nginx: `client_max_body_size 100m;`).

Everyone sees the notices showing today on **Home** (`GET /api/notices`), pinned first, then the newest, 10 to a page (choose 5, 10, 20 or 50; the choice is remembered in the browser). *Manage notices* pages the same way, 20 to a page. Both API lists take `?page=&per=` and return `total`, `page`, `pages` and `per`. It is the start page: the address `/` (where sign-in lands) opens it, and it is the first tab on phones. A badge on the menu counts notices added or changed since this browser last opened the board. Open defects that make an aircraft unserviceable or restricted are shown above the notices, and on the calendar for that aircraft.

Rich text is cleaned on the server (`src/richtext.ts`) before it is stored: it is rebuilt from an allowlist of formatting tags, with no attributes except link addresses, which must be `http`, `https` or `mailto`, and, in notices, photos and videos whose address is one of the app's own uploads (with their size). Everything else is dropped and text is escaped, so one person's text cannot run script in another's browser. The browser cleans it again before showing it (`public/js/rich.js`), and the page's content security policy allows no inline script. The editor is built in (the browser's own editing commands), so no outside library is loaded. Tables: `notices`, `notice_media`.

## Aircraft defects

The **Defects** page lists defects with when each was found, the aircraft, the title (with counts of photos and comments), severity, status and who reported it. Filters: open (the default), closed, reported by me, all, and the aircraft.

A report records what a tech log entry would:

* the aircraft, when it was found (date and time) and who reported it (from the account);
* a title and a rich text description, and up to 6 photos (PNG, JPEG, GIF or WebP, checked from their bytes; phone photos are scaled to 1600 px before sending);
* **severity**: *Unserviceable: do not fly*, *Flyable with restrictions* (for example no night flying) or *Minor* (does not affect airworthiness);
* the **part of the aircraft** (airframe, doors and seats, flight controls, landing gear and brakes, engine, propeller, fuel, electrical, radios and navigation, instruments and pitot-static, cabin, safety equipment, documents and placards, other) and **when it was found** (pre-flight, start or taxi, in flight, after flight, maintenance);
* the tacho reading (pre-filled from the last logged flight), where the aircraft is (blank: its home airfield) and the tech log entry reference.

Pilots report defects on aircraft they can book and can correct their own reports while the defect is open. They cannot delete a defect, comment or change its status; once a defect is closed it is read only (report a new one if the problem comes back). Administrators can edit everything, add comments (everyone can read them), delete a comment or a defect, and set the **status**: *Reported*, *Acknowledged*, *Awaiting parts*, *Scheduled for repair* (with a date), *Deferred* (with a date it must be fixed by), *Rectified*, *No fault found* or *Withdrawn*. *Rectified* and *No fault found* record when (date and time), by whom (the engineer or maintenance organisation; defaults to the administrator), the work done and the certificate of release to service reference. Each status change is added to the defect's history with who made it and when. Administrators change the status from the defect itself: an **Update status or add a comment** box, above *History and comments*, has the status (with its date or rectification fields) and a comment box, and one button that adds the comment, updates the status, or both. Edit is only needed to change the report itself. The last three statuses close a defect.

When a defect is reported, the active administrators are emailed (if email is set up), with the severity, system, when it was found and a link. A menu badge counts defects still *Reported* (not yet looked at). Open unserviceable and restricted defects show as warnings on the calendar, and any open defect puts a banner on Home.

**An open unserviceable defect grounds the aircraft**: no one can book it, administrators included and maintenance slots too (the server refuses with the defect's title), until the defect is rectified, found to be no fault, withdrawn or downgraded. To block it for the repair, add an unavailable period under Settings, Aircraft. Bookings made before it was grounded stay: their notes and instructor can change and they can be cancelled, but they cannot be moved. In the booking form a grounded aircraft is marked *(unserviceable)* and cannot be chosen. When every aircraft is grounded, *Book the aircraft* becomes a disabled *Booking closed* for everyone (on Home and the calendar, and clicking a day does nothing). `/api/state` marks each aircraft with `unserviceable`.

**Scheduled for repair**: when every open unserviceable defect on an aircraft is *Scheduled for repair* with a date of today or later, the aircraft is out only until the end of the latest repair day. The calendar shows it as unavailable from today to that day (*Unserviceable: <defect>*, which opens the defect; those days cannot be booked), and it can be booked from the next day. The booking form marks it *(unserviceable until dd/mm/yyyy)*, starts a new booking the day after, and the server refuses earlier slots with the date it can be booked from. If the repair date passes with the defect still open, or another unserviceable defect has no date, it is grounded with no end again. `/api/state` gives the day as `groundedUntil` (with `unserviceable` false), and `/api/bookings` adds the period to `blocks` with the defect's `defectId`. Code: `grounding`, `groundedMessage` and `groundedBlock` in `src/routes/defects.ts`. Restricted and minor defects do not stop bookings: add an unavailable period under Settings, Aircraft if the aircraft must not be booked for another reason. An aircraft with defects cannot be deleted (mark it inactive), so its history is kept.

API: `GET/POST /api/defects`, `GET/PUT/DELETE /api/defects/:id`, `POST /api/defects/:id/comments`, `POST /api/defects/:id/status` (administrators: status fields plus an optional comment), `DELETE /api/defects/comments/:id`, `GET /api/defects/images/:id`. Code: `src/routes/defects.ts`, `public/js/defects.js`; tables `defects`, `defect_comments`, `defect_images`. Notices and defects are in the audit log.

## Audit log
Administrators see an **Audit log** page (left menu). The `audit_log` table records sign in and out, failed sign ins, lockouts, registrations, password resets, and every successful change made through the API (flights, bookings, unavailable periods, people, aircraft, settings, imports, backups, restores) plus CSV exports and backup downloads. A middleware (`src/audit.ts`) writes the change entries from a route table, and the sign-in events are written in `src/routes/auth.ts`. Entries hold a short sentence built from named fields, never a whole request body, so passwords, tokens and uploads cannot reach the log. Entries older than two years are removed at start-up, and restoring a backup keeps the current log. Read it at `/api/admin/audit` (JSON) or `/api/admin/audit.csv`.

## About box

Clicking the logo at the top of the left menu opens an About box: the logo, the date the app was created, who created it, a short biography, which layout is in use (Phone or Desktop) and a **Give feedback** button. Administrators set the creator and biography under Settings, General.

## Help

**Help** sits at the bottom of the left menu, apart from the rest (on a phone, under More). Clicking it opens the list of topics under it (the choice is remembered; it is always open on a help page), and *Contents and search* opens `#/help`, with a search box and a card per topic. A topic is `#/help/<id>`: a lead, an "On this page" list on wide screens, the text with screenshots (click for the image viewer) and clips, and previous and next links.

There are two guides. The **user guide** is for everyone; the **administrator guide** is shown only to administrators (pilots never see its topics in the menu, the contents or search, and its address sends them to the contents). The text is in `public/js/help-content.js` (topics with fixed HTML and a little shorthand for figures, described at the top of the file) and the page in `public/js/help.js`. When a feature changes, change its topic too.

Screenshots (`public/help/img/*.webp`) and clips (`public/help/video/*.mp4`, with a poster `.jpg`) are made from **invented demonstration data** only (G-ABCD, G-ABCE, hex ABC123, made-up people), never from a real database. To make them again:

```sh
DEMO_IMAGES=scripts/help/assets node scripts/help/seed.ts /tmp/demo.db   # a fresh database of invented data, with example defect photos (password demo-password-1)
DB_PATH=/tmp/demo.db PORT=3300 node src/server.ts     # run the app on it
BASE=http://localhost:3300 OUT=/tmp/cap node scripts/help/capture.cjs [names...]   # Playwright (Chromium): PNGs and screencast frames
sh scripts/help/encode.sh /tmp/cap .                 # ffmpeg (libwebp, libx264): WebP pictures, MP4 clips and posters
```

The recordings change the demo database (they add a flight, a booking and a defect), so seed it again before a full run. Static files under `public/` are public (they hold no data), so the Help pictures load without signing in; the server answers range requests for `.mp4`, which Safari on iPhone needs.

## Feedback

Everyone has a **Give feedback** button at the top of the left menu. The form shows their name and the date and time (the server records both itself), a drop-down for what it is about (not working, idea, easier, confusing, something I like, other) and a box for the feedback. Up to three screenshots (PNG, JPEG, GIF or WebP, 4 MB each) can be attached, by choosing files or pasting an image. They are checked by their contents, kept in the database (so backups hold them) and only administrators can see them. Administrators also get **Feedback** in the left menu: every entry, newest first, one line each, expandable one at a time like the release notes. Opening one shows the message and its screenshots, and lets the administrator **Acknowledge** it (and mark it as new again), **Edit** the type or text, or **Delete** it, which also deletes its screenshots.

## Backups, import and export

* Automatic: a consistent copy (`VACUUM INTO`) shortly after start and then every `BACKUP_INTERVAL_HOURS`, keeping the newest `BACKUP_KEEP`. Also `make backup`, or the button under Settings, Backup.
* Restore: Settings, Backup, Restore (or upload a backup file). It shows what is in the backup, saves the current data as a `…-before-restore.db` backup first, then replaces everything in one step with no restart. The sign-in key is kept. By hand instead: stop the container, copy a backup over `data/flightlogger.db`, delete `flightlogger.db-wal` and `-shm`, start it.
* Export columns match the sheet, plus Aircraft, Pilot, Hourly rate and Landing fee rate. `Total` is the running figure (brought forward plus this charge), not the sheet footer's double-counted sum.
* The export has a `Flight type` column; import reads it (a blank or unknown value means PIC, and a file without the column leaves existing flights' type alone).
* Import accepts that export, the CSV downloaded from the sheet, or a plain CSV with `date,from,to,off,on,takeoff,landing,start,end` columns (optionally `landing_fee,paid_on,transferred`). Dates are DD/MM/YYYY or YYYY-MM-DD. Flights already present for that pilot and aircraft (same date, route and off-blocks time) are skipped, and you see a preview first.

## Business rules

All in `src/calc.ts`, used by the server, the tests and the browser (`/calc.js`). Money is integer pence, tacho is integer tenths. Cost is `rate x tenths / 10`, rounded to the penny. A pilot's balance chains by date then off blocks; a positive balance that rolls into the next row shows as Settled with a "carried fwd" note; only the latest row can show Owing. Outstanding is total charges minus total paid.

**Instructors.** An admin marks people as instructors with the *Instructor* tick in Settings, Users (the users table shows an Instructor tag). The booking form then offers an Instructor choice, and the calendar shows "pilot + instructor". The server checks the instructor is an active instructor, is not the pilot, and is not booked as pilot or instructor on another booking at that time. Maintenance slots have no instructor.

**Missing tacho and maintenance flights.** Admins get a *Missing tacho* page listing every gap in an aircraft's tacho: a flight that starts higher than the highest end so far. Each gap shows the tacho range, who flew before and after, and buttons to add a flight or a maintenance flight with the readings already filled in. A *maintenance* flight (test flight, engine run) takes up tacho time but is never charged: no cost, landings or payment, and in nobody's balance. It has an optional note and appears in the log and CSV export with its type.

**Landings.** Each flight records how many landings at the home airfield carry a landing fee (default 1, 0 to 20); the landing charge is that count times the flight's landing fee. In the sheet this is column N, which already multiplies by the landing fee, and old 1/0 values carry over unchanged. In the CSV import a number is read as the count, and yes/true as one.

**Rates are per flight.** A new flight is stamped with its aircraft's hourly rate and landing fee when created. Changing an aircraft's rates only affects flights added afterwards, and admins can edit a flight's own rates.

## Business rules

All in `src/calc.ts`, used by the server, the tests and the browser (`/calc.js`). Money is integer pence, tacho is integer tenths. Cost is `rate x tenths / 10`, rounded to the penny. Balance chains by date then off blocks; a positive balance that rolls into the next row shows as Settled with a "carried fwd" note; only the latest row can show Owing. Outstanding is total charges minus total paid.

**Rates are per flight.** A new flight is stamped with the hourly rate and landing fee in force when it is created, and its cost is calculated from those. Changing the rates in the Rates strip only affects flights added afterwards. Existing flights were stamped with the rates at the time of the upgrade.

## Tests

`npm test` (Node's built-in runner). Covers the calculation module against a set of invented flights (`test/fixtures.ts`), the database, and the API end to end: sign-in, the invitation, registration, revoke and reset flows, the upgrade of older databases, what pilots can and cannot see, flight and booking permissions, booking clashes, unavailable periods, admin guards, SMTP secrecy, and CSV import and export.

## Layout

```
src/calc.ts        pure calculations (shared with the browser)
src/importer.ts    CSV import parser
src/auth.ts        password hashing, sessions, throttling, encryption
src/mail.ts        SMTP sender
src/emailTemplate.ts  the HTML email layout (logo, button, details, disclaimer) and its plain-text twin
src/db.ts          SQLite, migrations, all queries
src/app.ts         Hono app assembly and static files
src/routes/        auth.ts (public), data.ts (log, bookings, account), admin.ts (settings)
public/            index.html, styles.css, js/ (log, calendar, settings, account), login page
reference/         original prototype
```
