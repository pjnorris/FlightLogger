# G-ABCD Flight Cost Log

A small self-hosted web app that tracks the cost of hiring a club aircraft (G-ABCD): flights, tacho-based charges, landing fees, payments and a running balance. It replaces a Google Sheet and keeps the two in sync. It runs in Docker on the owner's home server with its own database.

A working single-file prototype is in `reference/prototype.html`. It was built as a Claude artifact, so it uses that platform's storage and Google connector. Port its behaviour and UI, but not its storage or sync plumbing.

## Goal

1. Web app, one user (the owner), used from desktop and phone.
2. Docker Compose: `app` + `db` (own database, data on a named volume or bind mount).
3. Two-way sync with the existing Google Sheet (see below).
4. Export to CSV. Regular database backups.

## Suggested stack (change if you prefer, but say so)

- Backend: Python 3.12 + FastAPI, SQLAlchemy + Alembic. (Node/TypeScript with Fastify or Hono is fine too.)
- Database: PostgreSQL 16 in its own container. SQLite on a volume is an acceptable simpler alternative for one user. Ask before choosing.
- Frontend: keep it light. Port the prototype's vanilla JS/CSS UI against a JSON REST API, or use server-rendered templates with a sprinkle of JS. No heavy SPA framework needed.
- Google access: Google Sheets API with a service account (share the sheet with the service account's email, Editor). Credentials via env var or mounted secret file, never committed.
- Auth: the app will sit on a home LAN. Add simple protection (single shared password or basic auth, configurable by env), and note that a reverse proxy can add more.

## Business rules (these must match the sheet exactly)

Inputs per flight: date, from, to (ICAO), off blocks, on blocks, take off, landing (times, HH:MM), tacho start, tacho end (one decimal), landing fee applies (boolean), paid date (optional), amount transferred (optional).

Global settings: hourly rate (currently £180 per tacho hour), landing fee (currently £24), home airfield ICAO (EGLK).

Derived per flight:
- Block time = on blocks - off blocks (wrap past midnight).
- Airborne time = landing - take off.
- Tacho hours = tacho end - tacho start. Use integer tenths to avoid float error.
- Flight cost = rate x tacho hours, rounded to pence.
- Landing charge = landing fee if the flag is set. Default the flag to true when `to` equals the home airfield. The user can override it per flight.
- Charge = flight cost + landing charge.
- Flights are ordered by date, then off blocks.
- Brought forward = previous flight's balance (0 for the first).
- Total due = brought forward + charge.
- Balance = total due - amount transferred.
- A row whose balance is positive but rolls into the next row's brought forward is shown as Settled (with a "carried fwd" note). Only the latest row can show Owing.
- Outstanding = sum of charges - sum of payments (equals the last row's balance).

Do not copy the sheet's footer "Total" sum: it adds carried-forward balances more than once. Show total charges and total paid instead.

Money: store as integer pence or `NUMERIC(10,2)`. Never float.

## Data model (suggested)

- `settings`: single row (rate, landing_fee, home_icao).
- `flights`: id (uuid), date, from_icao, to_icao, off_blocks, on_blocks, take_off, landing (times, nullable), tacho_start, tacho_end (numeric 8,1), landing_fee_applies, paid_on (date, nullable), amount_transferred (numeric, nullable), created_at, updated_at, deleted_at (soft delete, so deletions can sync), sheet_row_key (nullable).
- Unique-ish natural key: date + from + to + off_blocks. Allow duplicates by occurrence number.

## Google Sheet sync

Sheet ID: `YOUR_SHEET_ID`, tab `Sheet1` (sheetId 0).

Layout:
- Rate in `S1` (named range `HrRate`), landing fee in `S2` (named range `Landing`). Labels in `R1`, `R2`.
- A Google Sheets "table" named `GABCD` with the header in row 5. Data starts in row 6. The table ends in a totals footer row (`=count(GABCD[Date])`, `=SUM(GABCD[LogBook])`, and so on). **The table range from the API includes that footer, so the last flight is the last row with a date in column A, not the table's last row.** Read the table range plus one row and stop at the first row that is not a date.
- Columns A to R: Date, From, To, Off Blocks, On Blocks, LogBook, Take Off, Landing, Airborne, Start, End, Tacho, Cost, EGLK (landing fee flag, 1 or 0), Total, Paid (date), Transferred (amount), Difference.
- Input columns: A, B, C, D, E, G, H, J, K, N, P, Q. The rest are formulas. Column J (Start) is usually `=K<previous row>` but is a typed value when another pilot flew in between.
- Formulas for row `r`, as they exist today:
  - F `=E{r}-D{r}`, I `=sum(H{r}-G{r})`, L `=sum(K{r}-J{r})`, M `=sum(HrRate*L{r})`
  - O `=sum(N{r}*Landing)+M{r}+R{r-1}` (no `+R` part on the first data row; note that one existing row in the sheet's history lacked it)
  - R `=sum(O{r}-Q{r})`
- Displayed formats: dates `dd/mm/yyyy`, times `HH:MM:SS`, money `£1,234.00`. `get_values` returns these formatted strings, so parse them. Prefer `valueRenderOption=UNFORMATTED_VALUE` and `dateTimeRenderOption=SERIAL_NUMBER` when calling the API directly. That removes the parsing.
- When writing, send dates and times as serial numbers (days since 1899-12-30; times as fractions of a day) so the cells keep their own formats.

Algorithm used in the prototype (port it, then improve it):
1. Read the sheet rows and the two rate cells.
2. Match app and sheet flights on the key date|from|to|off blocks (with an occurrence suffix for duplicates).
3. Flights only in the app are appended to the sheet. Flights only in the sheet are added to the app. Flights in both but different: show a diff and let the user choose which side wins, per flight or in bulk. Do the same for the rates.
4. To append rows safely inside the table: insert `k` rows at the index of the last data row (0-based `lastRow - 1`) with `inheritFromBefore: true`, which pushes the footer down and keeps the table expanding. Then rewrite the old last data row plus the new rows as a block, with inputs as values and the computed columns as the formulas above. For changed existing rows write only the input cells that differ, so formulas stay intact.
5. Do all writes in one atomic `spreadsheets.batchUpdate`. Use `writeControl.requiredRevisionId` where possible to refuse if the sheet changed since the read.
6. Re-read afterwards and confirm both sides match.

Improvements to make in the real app:
- Deletions can sync using the soft-delete column (a flight deleted in the app is removed from the sheet, and the reverse needs a "missing from sheet but previously synced" rule, so store `sheet_row_key` and last-synced hash).
- Scheduled sync as an option, plus the manual button.
- A dry-run view before any write, as in the prototype.

**The sheet write path in the prototype has not been tested against the real sheet.** Test against a copy of the spreadsheet first (File, Make a copy) and only then point it at the real one.

## UI (from the prototype)

- Header with the registration plate "G-ABCD", title, save/sync status, buttons: Sync with Google Sheet, Export CSV, Add flight.
- Rates strip: hourly rate, landing fee, home airfield.
- Summary tiles: outstanding balance (prominent; amber when owing, green when clear), total charges (flying plus landing), paid, tacho hours (at the current rate), block time and airborne time.
- Ledger table: Date, Route, Block (with off to on times), Airborne (with take off to landing times), Tacho (start to end), Flight cost, Landing, Brought fwd, Paid (with date), Balance with a status pill (Settled, Owing, Credit), Edit. Footer with totals.
- Add/Edit flight dialog: grouped fields, live preview of block, airborne, tacho, cost, landing and charge, validation (tacho end must not be below start), delete with a confirm step.
- Tacho start defaults to the previous flight's end and is editable.
- Light and dark themes, readable on a phone, wide table scrolls sideways. Fonts: IBM Plex Sans, Plex Sans Condensed, Plex Mono. Accent is an instrument blue, amber for owing.

## Seed data (the sheet's current rows)

```csv
date,from,to,off,on,takeoff,landing,start,end,landing_fee,paid_on,transferred
2026-01-01,EGLK,EGLK,10:00,11:00,10:05,10:55,1000.0,1001.0,0,,
2026-01-01,EGLK,EGLK,10:00,11:00,10:05,10:55,1000.0,1001.0,0,,
2026-01-01,EGLK,EGLK,10:00,11:00,10:05,10:55,1000.0,1001.0,0,,
2026-01-01,EGLK,EGLK,10:00,11:00,10:05,10:55,1000.0,1001.0,0,,
2026-01-01,EGLK,EGLK,10:00,11:00,10:05,10:55,1000.0,1001.0,0,,
2026-01-01,EGLK,EGLK,10:00,11:00,10:05,10:55,1000.0,1001.0,0,,
2026-01-01,EGLK,EGLK,10:00,11:00,10:05,10:55,1000.0,1001.0,0,,
2026-01-01,EGLK,EGLK,10:00,11:00,10:05,10:55,1000.0,1001.0,0,,
```

Expected results with rate £180 and landing fee £24 (matches the sheet's footer, apart from its `Total`):
- 8 flights, tacho 7.0 h, block time 07:36, airborne time 05:43
- flight cost £1,260.00, landing fees £120.00 (5 landings), total charges £1,380.00
- paid £1,380.00, outstanding £0.00
- the sheet footer's `Total` of £1,542.00 is the double-counted figure, so do not reproduce it

Use these as test fixtures, and write unit tests for the calculation module covering the carry-forward chain: the 07/06 EGHO to EGLK row owes £18 after a £96 payment and is cleared by the next row (14/06 total due £258.00); the first 29/07 row owes £144 and is cleared by the next row (total due £294.00). Add a test where the last flight is unpaid, so Outstanding and the Owing pill show.

## Deployment

- `docker-compose.yml` with `app` and `db`. App listens on a configurable port. DB on an internal network only, not published.
- `.env.example` for: database URL or credentials, `GOOGLE_SERVICE_ACCOUNT_JSON` (path to a mounted file), `SHEET_ID`, `APP_PASSWORD`, `TZ=Europe/London`, `PORT`.
- Target host is a home server running Docker (Unraid-style: bind mounts under appdata). Provide an Unraid-friendly note on paths and a healthcheck endpoint.
- Migrations run on start. A `make backup` (or similar) that dumps the database, plus the CSV export in the UI.
- Multi-stage Dockerfile, non-root user, pinned base image versions.

## Working agreements

- Ask before big choices (database, stack, auth). Otherwise pick the simple option and note it in the README.
- Write tests for the calculation module and the sheet-matching logic before wiring up the UI.
- Keep a README with run instructions, env vars and the sync design.
- Never write to the real Google Sheet during development. Use a copy.
- Every commit updates the release notes (`public/js/release-notes.js`). One entry per day: fold the day's commits into that day's entry, and keep earlier entries accurate when later work changes them.
