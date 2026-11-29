# G-ABCD Flight Cost Log

Tracks the cost of hiring a club aircraft: flights, tacho-based charges, landing fees, payments and a running balance. Self-hosted, one user, works on desktop and phone. It replaced a Google Sheet; the sheet's CSV download can still be imported. Behaviour and UI are ported from `reference/prototype.html`; `CLAUDE.md` holds the original brief.

## What it does

* **Flight log**: one month at a time, with month navigation, an aircraft filter and a pilot filter.
* **Calendar**: book the aircraft. Everyone sees every booking and who made it. You edit your own; admins edit anyone's. Clashes and unavailable periods are refused.
* **Settings** (admins): users, aircraft (maintenance and unavailable dates), email (SMTP), import and export, backups, general.
* **Account**: change your name and password.

### Who sees what

| | Pilot (standard user) | Administrator |
| --- | --- | --- |
| Flight log | Everyone's flights: date, times, from, to, tacho readings, pilot, aircraft. **No costs, rates, payments or balances** (the server never sends them) | Everything, including per-pilot running balances. Starts on your own flights; switch to all pilots or one pilot |
| Add or edit flights | Their own only (aircraft, pilot, rates and payments are not theirs to set) | Any flight, rates and payments included |
| Calendar | See all bookings and who made them; create, change and cancel their own | Same, for anyone's, and book on someone's behalf |
| Settings | None | All of it |

Each pilot has their own running balance (brought forward, paid, balance), because each pays for their own flying. The money side lives under the administrator.

### Accounts and registration

* The first start creates the default global administrator from `ADMIN_EMAIL` and `ADMIN_PASSWORD`. If no password is given one is generated and printed once in the container logs.
* **Register**: name, email, password. A confirmation link is emailed; after confirming, the account waits for an administrator to approve it (Settings, Users). Admins are emailed when someone is waiting, and the person is emailed when approved.
* Registration needs email, so it is hidden until SMTP is set up (Settings, Email) and can be switched off (Settings, General). Without email, admins add users directly.
* Forgot password: emailed reset link, valid for an hour. A reset or password change signs out other devices.
* Passwords are hashed with scrypt, at least 10 characters. Sign-in, registration and reset requests are rate limited. Disabling a user signs them out at once. The last active administrator cannot be removed.

## Stack

| Part | Choice |
| --- | --- |
| Backend | Node 24 + TypeScript, Hono |
| Database | SQLite (`node:sqlite`) on a mounted volume |
| Frontend | Vanilla JS/CSS (ES modules, no build step) over a JSON API |
| Email | nodemailer, SMTP settings kept in the database (password encrypted) |

`node:sqlite` is flagged experimental in Node 24 and prints a warning on start. `src/db.ts` is the only file that touches it.

## Run it

```bash
cp .env.example .env        # set ADMIN_EMAIL and ADMIN_PASSWORD
docker compose up -d --build
docker compose exec app node dist/seed.js       # optional: load the 8 flights from the sheet
```

Open `http://<server>:3000` and sign in as the administrator. Health check: `GET /healthz`. Migrations run on start. Existing data is carried over: current flights go to the first administrator and the old global rates become the first aircraft, G-ABCD.

### Unraid

* Put the project in `/mnt/user/appdata/flightlogger/` and run the commands above, or use the Compose Manager plugin.
* In `.env`: `PUID=99`, `PGID=100`, `DATA_DIR=/mnt/user/appdata/flightlogger/data`, `BACKUP_HOST_DIR=/mnt/user/appdata/flightlogger/backups`. Create those folders first.
* The container has a `HEALTHCHECK`. Behind a reverse proxy over HTTPS set `COOKIE_SECURE=1` and set the public address in Settings, General so email links are right.

### Local development

```bash
npm install
npm test
npm run build && ADMIN_PASSWORD=change-me-please npm start
```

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

* **Users**: approve or reject registrations, add users, edit names, emails and roles, set a new password, disable or delete (users with flights or bookings are disabled, not deleted).
* **Aircraft**: add, edit, deactivate or delete aircraft (registration, type, hourly rate, landing fee, home airfield). Maintenance items per aircraft with a due date, a due tacho or both; they show as overdue or due soon (30 days or 10 hours) here and as a banner on the calendar. Unavailable periods block bookings; you are told how many existing bookings overlap.
* **Email**: SMTP host, port, TLS, user, password, From address, and a test email to yourself.
* **Import / export**: CSV export with filters, and CSV import with a preview.
* **Backup**: list, download, create and restore database backups (restore from the list, or upload a downloaded file).
* **General**: public address (for email links) and whether registration is open.

## Backups, import and export

* Automatic: a consistent copy (`VACUUM INTO`) shortly after start and then every `BACKUP_INTERVAL_HOURS`, keeping the newest `BACKUP_KEEP`. Also `make backup`, or the button under Settings, Backup.
* Restore: Settings, Backup, Restore (or upload a backup file). It shows what is in the backup, saves the current data as a `…-before-restore.db` backup first, then replaces everything in one step with no restart. The sign-in key is kept. By hand instead: stop the container, copy a backup over `data/flightlogger.db`, delete `flightlogger.db-wal` and `-shm`, start it.
* Export columns match the sheet, plus Aircraft, Pilot, Hourly rate and Landing fee rate. `Total` is the running figure (brought forward plus this charge), not the sheet footer's double-counted sum.
* Import accepts that export, the CSV downloaded from the sheet, or the seed format. Dates are DD/MM/YYYY or YYYY-MM-DD. Flights already present for that pilot and aircraft (same date, route and off-blocks time) are skipped, and you see a preview first.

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

`npm test` (Node's built-in runner). Covers the calculation module against the seed rows, the database, and the API end to end: sign-in and the registration, approval and reset flows, what pilots can and cannot see, flight and booking permissions, booking clashes, unavailable periods, admin guards, SMTP secrecy, and CSV import and export.

## Layout

```
src/calc.ts        pure calculations (shared with the browser)
src/importer.ts    CSV import parser
src/auth.ts        password hashing, sessions, throttling, encryption
src/mail.ts        SMTP sender
src/db.ts          SQLite, migrations, all queries
src/app.ts         Hono app assembly and static files
src/routes/        auth.ts (public), data.ts (log, bookings, account), admin.ts (settings)
public/            index.html, styles.css, js/ (log, calendar, settings, account), login page
seed/seed.csv      the original eight flights
reference/         original prototype
```
