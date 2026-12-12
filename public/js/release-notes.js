/**
 * Release notes, newest day first. One entry per day. Add a new object at the top when you ship.
 *   date   YYYY-MM-DD
 *   new    what is new (or changed or removed)
 *   fixed  what was fixed
 *   todo   features suggested for future releases (not chores or tests)
 */
export const RELEASE_NOTES = [
  {
    date: '2026-12-12',
    new: [
      'New Missing flights page (administrators): every flight OpenSky saw the club\'s aircraft make, stored so each day is fetched only once, and checked against the log. Flights nobody logged show as Not logged with an Add flight button that fills in the date, airfields and times. Recent flights have a Route button with an interactive map of the path flown: Map and Satellite views, drag and pinch on a phone or drag and scroll with a mouse, and an altitude chart that shows on the map where the aircraft was as you move along it. A sync runs every night just after midnight. Its controls are on Settings, OpenSky: switch the nightly sync off, Sync now, Cancel sync while one runs, Fetch older days (a one-off, up to 62 days back; later syncs go back to the last 7 days), the flight and track credits left, and what the last sync did. Any error stops a sync straight away and is shown there.',
      'Settings, Aircraft: a Mode S hex code for each aircraft, used by OpenSky. Left blank, it is looked up from the registration and saved.',
      'Settings, Aircraft: a Bookable tick box. Untick it for an aircraft you only track: it leaves the calendar, the flight editor and the header for everyone, and pilots cannot book it or log flights on it. Administrators can still log one of its flights from Missing flights, and the OpenSky sync still covers it. Existing aircraft stay bookable. The aircraft CSV export and import have a Bookable column.',
      'Settings, OpenSky: store the OpenSky Network API client id and secret (pasting the downloaded credentials.json fills both). The secret is kept encrypted and never shown again. Once saved, the keys are hidden and an Edit API keys button at the bottom of the page shows them again.',
      'Settings, OpenSky has a test box: enter a registration or a 6-digit hex code and a day, or a period of up to 62 days (with Yesterday, Last 7 days, This month and Last month buttons), to list the flights OpenSky saw, with date, callsign, estimated airfields, local times, duration and the total. Under it, the OpenSky credits left (as of the last answer), what the lookup used, and when you can try again if they run out. A registration is turned into its hex code with hexdb.io.',
    ],
    todo: [
      'Use OpenSky to suggest a pilot\'s times and airfields when they log a flight.',
      'A badge on Missing flights with the number of flights not in the log.',
    ],
  },
  {
    date: '2026-12-03',
    new: [
      'Each flight has a Flight type (PIC, Dual received, Dual given, SIC or PIC under supervision), next to Passengers (no longer "Passengers (not counting the PIC)"), and it is a column in the CSV export and import. The summary tile and the time sent to LogTen follow it: PIC, Dual received, Dual given, SIC or P1US time goes to the matching LogTen field.',
      'Settings, LogTen shows the field list straight away, with no need to press Load.',
      'LogTen mappings gain Pilot flying (flight_pilotFlyingCapacity) and Landing capacity (flight_landingCapacity), plus fixed values 1 and 0 to put in them. Pilot flying is sent as 1 by default.',
      'Send to LogTen has a "Show what is being sent" panel listing every LogTen field and value in the flight, where each came from, and any mapped field left out because there was no data. Passengers go to LogTen\'s Custom crew 1 to 3 fields: LogTen\'s API has no passenger-name fields (only a passenger count), so flight_selectedPax1 to 3 are not offered.',
      'Aircraft also record a make (e.g. PIPER AIRCRAFT CORP. (USA)), a model (e.g. PA-28RT Arrow 4) and an engine type (e.g. Reciprocating) in Settings, Aircraft. All are available in the LogTen mappings; make and model go to LogTen by default.',
      'Aircraft have a class (for example Single-Engine Land), chosen in Settings, Aircraft. It is sent to LogTen as the flight\'s aircraft class, and can be picked in the LogTen mappings.',
      'Send to LogTen is laid out as two numbered steps: 1 Open LogTen, 2 Confirm here once you have approved the flights.',
      'Settings, LogTen: add your own LogTen fields (for example custom fields you set up in LogTen) under "My own fields". The landings at the home airfield (the landing-fee count) can now be chosen as data to send. Each can be edited (name, field name, kind) or removed. Enter the exact field name, such as flight_customNote1, its kind, and choose what to send into it.',
      'CSV import now takes the times in the file as UTC, as they are stored. It used to convert files without a Times column from UK local time.',
      'The flight summary in the editor is a tidy grid: PIC (the block time), Day (PIC minus night), Night, Airborne and Tacho.',
      'Each passenger box has a × at its right end to clear the name (and the passenger count follows).',
      'Passengers are remembered: names you enter on a flight are saved, and tapping a passenger box suggests them (typing narrows the list). Each suggestion has a × to remove the name from your saved list. Your earlier flights fill the list the first time.',
      'Tap or click the month name in a date picker, or the month heading on the Flight log and Calendar, to see a whole year of months and jump straight to one. Use the arrows to change year.',
      'Account, Appearance: each person can choose Light, Dark or Match my device. The choice is remembered on that device.',
    ],
  },
  {
    date: '2026-12-02',
    new: [
      'The Settings tabs on a phone: the chosen tab scrolls into view and is highlighted, a tapped tab no longer keeps a stuck outline, and the LogTen tab has a short name so more tabs fit.',
      'Settings, Users on a phone: each person is a compact card with the name and status on top, then the email, contact and licence number, role and last sign-in, and the action buttons in an even row at the bottom.',
      'Audit log on a phone: the filters sit in a tidy two-column grid with the same date boxes as the rest of the app (the From and To boxes were blank black blocks), and each entry is a compact card with the time and action, the person and IP address, then the details.',
      'Missing tacho on a phone: each gap is a neat card, with the size of the gap across the top, the flights before and after it side by side, the notes box at full width and the Add flight and Maintenance buttons in a row.',
      'The icon at the end of each Flight log row now opens the same choice as the icon at the top, for that one flight: Send to LogTen, or Download a CSV file.',
      'Settings has a new LogTen tab (LogTen field mappings). LogTen cannot be asked for its fields, so the app carries LogTen\'s published list of Flight fields (a curated set, in groups such as Times, Flight time, Pilot function time, Take-offs and landings, Crew and aircraft). Load them, then pick from a list for each LogTen field which of the app\'s data goes into it, or leave it Not sent. Save, reset to the defaults, or fill the defaults in. The default is what the app has always sent.',
      'In the Calendar, a day on which the aircraft is unavailable all day (for example an annual service) no longer offers Book this day, and clicking it does not open a booking.',
      'The Calendar has a Pilot filter next to the aircraft (All pilots, My bookings, or one pilot), which also applies to the list view for administrators. Filtering shows only that pilot\'s bookings, but each day\'s 24 hour bar still shows everything that is taken. The aircraft list shows just the registration.',
      'The Calendar header matches the Flight log on a phone: the month arrows come first with This month beside them (only shown when you are on another month; it replaces Today), then the List view button and the aircraft on one row.',
      'Download a logbook CSV. The icon beside Add flight in the Flight log now offers Send to LogTen or Download a CSV file. The CSV holds your own flights, which you tick, in the UK / EASA logbook layout (FCL.050): date, departure and arrival place and time (UTC), aircraft type and registration, single-pilot and total time, name of PIC (SELF), landings by day and night, night time, PIC time and remarks. It assumes a single-pilot, single-engine aircraft with the pilot in command for the whole flight.',
      'The top of the Flight log is tidier. Add flight sits beside the title, with a Send to LogTen icon next to it, which now offers two choices: Send to LogTen, or Download a CSV file. The Add maintenance button is gone from the Flight log (choose Maintenance as the type when adding a flight). The month arrows come first, This month only appears when you are on another month, on the same line as the month arrows, and the All flights button, aircraft and pilot filters share one row.',
      'Pages, styles and scripts are now marked no-store, so a proxy such as Cloudflare cannot keep an old copy of them after an update (which could show a new page with old styling).',
      'On a phone every window (the flight editor, bookings and the rest) is a bottom sheet you can drag down from the handle or title to close, as well as using Cancel.',
      'Opening the flight editor no longer jumps into the Aircraft box, which popped the aircraft list open on a phone.',
      'In the flight editor, Rates for this flight is now a titled section laid out like Payment (hourly rate and landing fee side by side, lined up in two even columns on a phone), instead of a small line of text.',
      'The flight editor shows sunrise and sunset (UTC) at the destination airfield, with icons, next to the Times heading. Night starts 30 minutes after the sunset shown.',
      'In the flight editor the tacho start, tacho end and landings boxes now share the row evenly, with landings at the far end.',
      'In the flight editor the calculated fields (flight cost, landing charges, total charge and the passenger count) and any greyed-out field can no longer be clicked, and the passenger count has the same shaded background as the cost fields.',
      'The Landings box in the flight editor is now the same width as the tacho boxes, instead of twice as wide.',
      'Night hours. Each flight now works out its night time: the part of off blocks to on blocks that falls after sunset + 30 minutes or before sunrise - 30 minutes at the destination airfield. Sunrise and sunset are calculated in the app from the airfield\'s position (the OurAirports list), so no internet is needed. The flight editor shows Night in its summary line, the Flight log tiles show the night time of the flights listed, and Send to LogTen sends it as the flight\'s night time. It says unknown airfield when the destination is not in the list.',
      'The time boxes in the flight editor can be typed into as well as picked: enter 0930, 930 or 09:30 on a computer and it is tidied to 09:30 when you leave the box or press Enter. The picker follows what you type, highlighting the hour and minute as you enter them. Phones still use the picker.',
      'Audit log, for administrators, in the left menu (under More on a phone). It records every sign in and sign out, failed sign ins (with whether the email was known), people locked out after too many attempts, registrations and password resets, and every change anyone makes: flights added, changed or deleted; calendar bookings and unavailable periods; people added, invited, changed or deleted; aircraft, services and maintenance; settings; imports, backups, restores and CSV exports; and feedback. Each entry shows when, who, what, the details and the IP address. Filter by type, person, dates or a search, page through older entries, and Export CSV. Passwords, tokens and uploaded files are never stored in it. Entries are kept for two years, and restoring a backup does not rewind the log.',
      'The administrator menu is reordered: Flight log, Calendar, Reports, Missing tacho, Audit log, Feedback, Release notes, Settings. Account is no longer in the menu: click your name at the bottom of the menu to open it.',
      'Flight times are now recorded in UTC. The flight editor labels the date and the four times as UTC, and shows the same moment on UK clocks in small type under each time (for example "Local 11:16 BST", with "next day" or "previous day" where it applies). The Flight log shows times as UTC, and new flights start from the current UTC time. Existing flights were converted from UK local time to UTC when this version first started (a flight at 00:30 BST is now the evening before in UTC, and its date moves back a day). Restoring a backup made before this change converts its flights too. The flights CSV export now ends with a Times column saying UTC, plus the day and night counts; importing a file with that column keeps the times as they are, and a file without it (the sheet, the seed data) is taken to be UK local time and converted.',
      'Send to LogTen. Pilots who keep their logbook in LogTen Pro X can add their Flight log entries to it: the new Send to LogTen button (top of the Flight log) lists your own flights, marks which are new, changed since sent or already sent, and prepares links that open LogTen on the Mac or iPhone you are using. LogTen asks you to approve each batch. Sending a flight again updates it instead of adding a copy. Out is the off-blocks time, Off the take-off, On the landing and In the on-blocks time; times go to LogTen exactly as recorded (UTC), with the flight as pilot in command, total time as block time, air time, tacho readings, aircraft, passengers and the remark "Imported from Flight Log". Administrators set each aircraft\'s ICAO type code (for example P28A) under Settings, Aircraft.',
      'Each of your own flights in the Flight log has an icon at the end to send it to LogTen straight away (green once sent, amber if changed since), and Edit is now an icon too.',
      'On board in the flight editor: person 1 is the pilot (PIC), shown with a PIC badge and editable (for example when someone else is in command), and there are name boxes for passengers 1, 2 and 3 (P1, P2, P3). The passenger count is read only: it goes up as each name is filled in and down as it is cleared. Only the pilot and administrators can see the names. Send to LogTen now sends the pilot as PIC and passengers 1 to 3 in LogTen\'s Custom crew 1 to 3 (LogTen has no passenger role of its own, so they show under whatever you have named those roles). Flights you sent before will show as changed once, because they now carry these names.',
      'The Flight log summary tile now says PIC time (PIC / airborne for administrators), in place of Block time. PIC time is the block time of the flights shown, since the pilot is in command for all of each flight.',
      'The flight editor records day take-offs, day landings, night take-offs and night landings for your logbook. A new flight starts with one day take-off and one day landing, and existing flights are taken to have one of each.',
      'Missing tacho has a Notes column at the end of each gap. Type a note and it saves itself a moment after you stop typing, or when you click away (it shows Saving… then Saved). The note belongs to the entry after the gap.',
    ],
  },
  {
    date: '2026-12-01',
    new: [
      'Calendar list view: a List view button next to the month controls shows every booking as a table (upcoming, past or all). Administrators see everyone\'s; a pilot sees their own, as pilot or instructor. Edit and Delete appear on bookings you may change (your own, or any for an administrator) that have not ended; others open to view.',
      'Reports, for administrators, in the left menu (under More on a phone). Pick a period (30 days, 90 days, 12 months or all time) to see how many people are registered, invited or disabled, who has signed in lately and who never has; flights, tacho, block and airborne time, landings, passengers, charges and bookings for the period; tacho hours by month; who owes money; active people who have not flown in 90 days; and a table of every person with their flying, money, bookings, sessions instructed and feedback sent, sortable by any column. Export CSV gives the same table for a spreadsheet.',
      'A small version at the bottom of the left menu, in the form yyyy.mm.dd.x (the date of the latest commit and how many commits were made that day, for example 2026.12.01.3), so you can tell which build is running. Hover for the commit id. The Docker build reads it from the repository\'s git history, so build from a clone.',
      'On the Flight log, the All flights / By month button moved to the start of the line, like List view on the calendar.',
    ],
    fixed: [
      'Downloads could show deleted flights. Behind a proxy such as Cloudflare, which keeps copies of files ending in .csv, an old export was served. The server now marks every API answer, including exports, as not to be cached, and each download button asks for a new address every time.',
    ],
  },
  {
    date: '2026-11-30',
    new: [
      'A new layout for iPhones and other phones (screens up to 760 pixels wide); computers are unchanged. A slim top bar with a Feedback button at the top right, and a tab bar at the bottom (Flight log, Calendar, More) with the rest of the menu under More. Flights, gaps, users and the other tables become cards. The calendar is a month overview with the chosen day listed underneath, and you can book from it. Forms and the date and time picker slide up from the bottom, with larger buttons and fields that stop iOS zooming in.',
      'Booking: a new booking opens at the first free time on that day (three hours from 09:00 if there is room, otherwise the nearest free gap), never on top of an existing booking, and moves to the next day with room when the day is full. The same happens when you switch aircraft in the dialog.',
      'On a phone, the booking dialog shows From and To side by side and lists what is already booked on the chosen day.',
      'Feedback. Everyone has a Give feedback button (top of the left menu on a computer, top right on a phone): it fills in your name and the time, and asks what it is about and for your feedback. Feedback can carry up to three screenshots, chosen from a file or pasted. Administrators see every entry under Feedback in the left menu, and can acknowledge it (and mark it as new again), edit it, or delete it.',
      'Click the logo, top left, for an About box: the logo, when it was created, who made it, a short biography and which layout you are on, with a Give feedback button. An administrator can change the creator and biography in Settings, General.',
      'Release notes now include the earlier days, back to 26 Nov.',
    ],
    fixed: [
      'Settings, Aircraft now lists past unavailable periods too. They used to disappear from the list while staying on the calendar, with no way to remove them.',
    ],
    todo: [
      'Reply to the person who sent feedback, and show them what happened to it.',
      'Email administrators when new feedback arrives.',
    ],
  },
  {
    date: '2026-11-29',
    new: [
      'Invite only registration. An administrator adds a person under Settings, Users, then presses Send invite. The person registers with their name, contact number, pilot licence number and a password. Their row changes from Pending to Registered.',
      'Revoke and restore access at any time. Revoked people are signed out at once.',
      'Everyone can keep their own contact and licence details up to date, and ask for a password reset link from the Account page.',
      'Email settings show the connection security (STARTTLS, SSL/TLS or none) and whether the server certificate is checked.',
      'An All day tick on bookings and unavailable periods. Ticked, the boxes and the picker show the date only.',
      'Unavailable periods can be edited. Whole-day periods show as dates only in the table.',
      'Release notes page for administrators, in the left menu.',
    ],
    fixed: [
      'A data folder the container cannot write to now gives a clear message (unable to open database file) instead of a stack trace.',
      'Email errors are no longer hidden by a reverse proxy. They return 422 instead of 502, and an error with no message now shows the HTTP status.',
      'With All day ticked, choosing a start day after the end day moves the end to the same day.',
    ],
    todo: [
      'Email reminders for upcoming bookings, and a heads-up to administrators when maintenance or a service is coming due.',
      'A monthly statement emailed to each pilot: their flights, payments and balance.',
      'A calendar feed (iCal) so bookings show up in a phone or desktop calendar.',
      'Recurring unavailable periods, for example every Sunday or a yearly annual inspection.',
      'An audit log of who changed what, for flights, payments and users.',
      'Two-step sign-in for administrators.',
    ],
  },
  {
    date: '2026-11-28',
    new: [
      'Restore a database backup from Settings, Backup, from the list or by uploading a file. The current data is saved as a "before restore" backup first.',
      'Removed: the Google Sheet sync. The sheet CSV can still be imported from Settings, Import / export.',
      'One date and time picker everywhere, in the flight editor and in Settings. Minutes go in 15-minute steps for bookings and unavailable periods.',
      'Passengers on a flight: the pilot is shown read-only and you enter the number of passengers (default 0).',
      'More aircraft details in Settings, Aircraft (serial number, engine, weights, when the insurance and ARC expire), with a Default aircraft tick. The default aircraft is selected for everyone on the home page; only one can be the default.',
      'The 50-hour service record, with a Record service button that restarts the count, edit and delete on each entry, and a countdown block showing hours to the next service.',
      'Export everything, with separate buttons for flights, bookings, aircraft and settings.',
      'Import recognises which export a file is, shows the default aircraft, and previews each record with what is already there before anything is saved.',
      'Wider, tidier editors for flights, bookings and aircraft, with divider lines, so they no longer scroll on a normal screen.',
    ],
    fixed: [
      'Editing a service now opens in the notes box, and the date picker no longer pops open by itself when a dialog opens.',
    ],
  },
  {
    date: '2026-11-27',
    new: [
      'Airport lookup as you type: from the second character it searches codes and names, and picking one fills in the full entry.',
      'Amount transferred suggests the amount when you enter a paid date, and follows changes to landings or tacho while it is still the suggestion. Money fields show a pound sign and two decimal places.',
      'The tacho end is worked out from the off and on blocks times.',
      'Landings at the home airfield are a count (default 1) instead of a tick. The flight shows its own rates in the footnote, and read-only Flight, Landings and Total charge boxes.',
      'Missing tacho page for administrators: every gap in an aircraft\'s tacho, who flew before and after, the readings either side, and buttons to add a flight or a maintenance flight with the gap already filled in. Maintenance flights are never charged.',
      'Calendar: past days are greyed and view-only, maintenance bookings are red, and each day cell shows how busy it is.',
      'Instructors: administrators choose who is an instructor, and anyone can pick one on a booking.',
      'The booking dialog shows the day on the right with existing bookings. Click and drag to choose a time, and drag the handles to resize a booking.',
      'A site icon (favicon).',
    ],
    fixed: [
      'Calendar day cells rendered differently in Chrome and Firefox. They now match.',
    ],
  },
  {
    date: '2026-11-26',
    new: [
      'The prototype became a proper application: sign-in with a default global administrator, pilots and administrators, an administrator Settings area, a calendar for bookings, and aircraft with their own rates.',
      'Each flight is stamped with the aircraft\'s hourly rate and landing fee when it is created, so a later rate change only affects new flights. Administrators can edit a flight\'s own rates.',
      'Import the sheet\'s CSV download instead of syncing with Google Sheets.',
      'The flight log can show every flight, not just one month, and the table is wider so it does not scroll sideways.',
      'The full day name under each date, in the log, the flight and booking dialogs and the calendar cells.',
      'Airport names in small type under each code.',
      'Your choices are remembered: the date filter, aircraft and pilot filters, the calendar\'s month and aircraft, and the aircraft in the flight editor.',
      'Time checks: take off must be after off blocks and landing before on blocks, strictly. Times you have not changed are not rechecked.',
      'A new flight starts with today\'s date, off blocks an hour ago, on blocks an hour later, take off ten minutes after off blocks and landing ten minutes before on blocks.',
      'The Settled badge was removed from the log, and the dev server reloads the page when code changes.',
    ],
    fixed: [
      'The flight log failed to load after the time checks were added because a shared module was missing an export.',
    ],
  },
];
