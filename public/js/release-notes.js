/**
 * Release notes, newest day first. One entry per day. Add a new object at the top when you ship.
 *   date   YYYY-MM-DD
 *   new    what is new (or changed or removed)
 *   fixed  what was fixed
 *   todo   features suggested for future releases (not chores or tests)
 */
export const RELEASE_NOTES = [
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
