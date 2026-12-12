import { nightMinutes, span, type AirfieldPositions, type Flight } from './calc.ts';

/**
 * Which of our flight data goes into which LogTen field. LogTen's API (v2) cannot be asked for its fields, so the list of
 * fields below is built from LogTen's published API reference (the Flight attributes) and is a curated subset of it:
 * the fields that make sense for data this app holds. An administrator chooses, for each LogTen field, which of our
 * data goes into it (Settings, LogTen field mappings). The default mapping is what the app has always sent.
 */
export type Kind = 'date' | 'datetime' | 'duration' | 'number' | 'int' | 'text';

export interface LogtenField { key: string; label: string; category: string; type: Kind }
export interface Source { id: string; label: string; category: string; kind: Kind }

const F = (category: string, type: Kind, rows: [string, string][]): LogtenField[] => rows.map(([key, label]) => ({ key, label, category, type }));
const custom = (prefix: string, label: string, n: number) => Array.from({ length: n }, (_, i): [string, string] => [`${prefix}${i + 1}`, `${label} ${i + 1}`]);

export const LOGTEN_FIELDS: LogtenField[] = [
  ...F('Flight', 'date', [['flight_flightDate', 'Flight date']]),
  ...F('Flight', 'text', [['flight_from', 'From'], ['flight_to', 'To'], ['flight_route', 'Route'], ['flight_flightNumber', 'Flight number'], ['flight_remarks', 'Remarks']]),
  ...F('Times (clock)', 'datetime', [
    ['flight_actualDepartureTime', 'Out (off blocks)'], ['flight_takeoffTime', 'Off (take off)'], ['flight_landingTime', 'On (landing)'], ['flight_actualArrivalTime', 'In (on blocks)'],
    ['flight_scheduledDepartureTime', 'Scheduled departure'], ['flight_scheduledArrivalTime', 'Scheduled arrival'], ['flight_taxiOutTime', 'Taxi out'], ['flight_taxiInTime', 'Taxi in'],
  ]),
  ...F('Flight time', 'duration', [
    ['flight_totalTime', 'Total time'], ['flight_duration', 'Airborne duration'], ['flight_night', 'Night'], ['flight_crossCountry', 'Cross country'], ['flight_crossCountryNight', 'Cross country night'],
  ]),
  ...F('Pilot function time', 'duration', [
    ['flight_pic', 'PIC'], ['flight_picNight', 'PIC night'], ['flight_sic', 'SIC'], ['flight_solo', 'Solo'], ['flight_dualReceived', 'Dual received'], ['flight_dualGiven', 'Dual given'],
    ['flight_multiPilot', 'Multi-pilot'], ['flight_p1us', 'P1 under supervision'], ['flight_commandPractice', 'Command practice'],
  ]),
  ...F('Instrument and simulator time', 'duration', [
    ['flight_ifr', 'IFR'], ['flight_actualInstrument', 'Actual instrument'], ['flight_simulatedInstrument', 'Simulated instrument'], ['flight_simulator', 'Simulator'], ['flight_ground', 'Ground'],
  ]),
  ...F('Custom times', 'duration', custom('flight_customTime', 'Custom time', 10)),
  ...F('Take-offs and landings', 'int', [
    ['flight_dayTakeoffs', 'Day take-offs'], ['flight_dayLandings', 'Day landings'], ['flight_nightTakeoffs', 'Night take-offs'], ['flight_nightLandings', 'Night landings'],
    ['flight_fullStops', 'Full stops'], ['flight_touchAndGoes', 'Touch and goes'], ['flight_goArounds', 'Go-arounds'],
  ]),
  ...F('Crew and passengers', 'text', [
    ['flight_selectedCrewPIC', 'PIC'], ['flight_selectedCrewSIC', 'SIC'], ['flight_selectedCrewInstructor', 'Instructor'], ['flight_selectedCrewStudent', 'Student'],
    ['flight_selectedCrewCommander', 'Commander'], ['flight_selectedCrewObserver', 'Observer'], ...custom('flight_selectedCrewCustom', 'Custom crew', 10),
  ]),
  ...F('Crew and passengers', 'int', [['flight_paxCount', 'Passenger count']]),
  ...F('Pilot function time', 'int', [['flight_pilotFlyingCapacity', 'Pilot flying (1 yes, 0 no)'], ['flight_landingCapacity', 'Landing capacity (LogTen sets 1 on every flight)']]),
  ...F('Aircraft', 'text', [
    ['flight_selectedAircraftID', 'Aircraft registration'], ['flight_selectedAircraftType', 'Aircraft type (ICAO code)'], ['flight_selectedAircraftClass', 'Aircraft class'],
    ['flight_selectedMake', 'Make'], ['flight_selectedModel', 'Model'],
  ]),
  ...F('Tacho and hobbs', 'number', [['flight_tachStart', 'Tach start'], ['flight_tachStop', 'Tach stop'], ['flight_hobbsStart', 'Hobbs start'], ['flight_hobbsStop', 'Hobbs stop']]),
  ...F('Notes', 'text', custom('flight_customNote', 'Custom note', 5)),
];

export const SOURCES: Source[] = [
  { id: 'date', label: 'Flight date (UTC)', category: 'Flight', kind: 'date' },
  { id: 'from', label: 'From (ICAO)', category: 'Flight', kind: 'text' },
  { id: 'to', label: 'To (ICAO)', category: 'Flight', kind: 'text' },
  { id: 'route', label: 'Route (From – To)', category: 'Flight', kind: 'text' },
  { id: 'notes', label: 'Notes on the flight (administrators only)', category: 'Flight', kind: 'text' },
  { id: 'remarksConst', label: 'Fixed text "Imported from Flight Log"', category: 'Flight', kind: 'text' },
  { id: 'offBlocks', label: 'Off blocks (UTC)', category: 'Times', kind: 'datetime' },
  { id: 'takeoff', label: 'Take off (UTC)', category: 'Times', kind: 'datetime' },
  { id: 'landing', label: 'Landing (UTC)', category: 'Times', kind: 'datetime' },
  { id: 'onBlocks', label: 'On blocks (UTC)', category: 'Times', kind: 'datetime' },
  { id: 'total', label: 'Total time (block time)', category: 'Durations', kind: 'duration' },
  { id: 'block', label: 'Block time (off to on blocks)', category: 'Durations', kind: 'duration' },
  { id: 'airborne', label: 'Airborne time (take off to landing)', category: 'Durations', kind: 'duration' },
  { id: 'night', label: 'Night time (sunset + 30 min)', category: 'Durations', kind: 'duration' },
  { id: 'tachoStart', label: 'Tacho start', category: 'Tacho', kind: 'number' },
  { id: 'tachoEnd', label: 'Tacho end', category: 'Tacho', kind: 'number' },
  { id: 'dayTakeoffs', label: 'Day take-offs', category: 'Take-offs and landings', kind: 'int' },
  { id: 'dayLandings', label: 'Day landings', category: 'Take-offs and landings', kind: 'int' },
  { id: 'nightTakeoffs', label: 'Night take-offs', category: 'Take-offs and landings', kind: 'int' },
  { id: 'nightLandings', label: 'Night landings', category: 'Take-offs and landings', kind: 'int' },
  { id: 'homeLandings', label: 'Landings at the home airfield (the landing-fee count, e.g. EGLK)', category: 'Take-offs and landings', kind: 'int' },
  { id: 'picTime', label: 'PIC time (the block time when flying as PIC or giving dual)', category: 'Durations', kind: 'duration' },
  { id: 'dualReceivedTime', label: 'Dual received time (when flying as dual received)', category: 'Durations', kind: 'duration' },
  { id: 'dualGivenTime', label: 'Dual given time (when instructing)', category: 'Durations', kind: 'duration' },
  { id: 'sicTime', label: 'SIC time (when flying as SIC)', category: 'Durations', kind: 'duration' },
  { id: 'p1usTime', label: 'PIC under supervision time', category: 'Durations', kind: 'duration' },
  { id: 'yes', label: 'Fixed value 1 (yes)', category: 'Fixed values', kind: 'int' },
  { id: 'no', label: 'Fixed value 0 (no)', category: 'Fixed values', kind: 'int' },
  { id: 'picName', label: 'PIC name (Person 1)', category: 'People', kind: 'text' },
  { id: 'pax1', label: 'Passenger 1 name', category: 'People', kind: 'text' },
  { id: 'pax2', label: 'Passenger 2 name', category: 'People', kind: 'text' },
  { id: 'pax3', label: 'Passenger 3 name', category: 'People', kind: 'text' },
  { id: 'passengers', label: 'Number of passengers', category: 'People', kind: 'int' },
  { id: 'registration', label: 'Aircraft registration', category: 'Aircraft', kind: 'text' },
  { id: 'typeCode', label: 'Aircraft ICAO type code', category: 'Aircraft', kind: 'text' },
  { id: 'aircraftMake', label: 'Aircraft make (e.g. PIPER AIRCRAFT CORP. (USA))', category: 'Aircraft', kind: 'text' },
  { id: 'aircraftModel', label: 'Aircraft model (e.g. PA-28RT Arrow 4)', category: 'Aircraft', kind: 'text' },
  { id: 'engineType', label: 'Engine type (e.g. Reciprocating)', category: 'Aircraft', kind: 'text' },
  { id: 'aircraftClass', label: 'Aircraft class (e.g. Single-Engine Land)', category: 'Aircraft', kind: 'text' },
];

/** What the app has always sent. Used until an administrator saves a mapping. */
export const DEFAULT_MAPPING: Record<string, string> = {
  flight_flightDate: 'date', flight_from: 'from', flight_to: 'to', flight_remarks: 'remarksConst',
  flight_dayTakeoffs: 'dayTakeoffs', flight_dayLandings: 'dayLandings', flight_nightTakeoffs: 'nightTakeoffs', flight_nightLandings: 'nightLandings',
  flight_actualDepartureTime: 'offBlocks', flight_takeoffTime: 'takeoff', flight_landingTime: 'landing', flight_actualArrivalTime: 'onBlocks',
  flight_totalTime: 'total', flight_pic: 'picTime', flight_dualReceived: 'dualReceivedTime', flight_dualGiven: 'dualGivenTime', flight_sic: 'sicTime', flight_p1us: 'p1usTime', flight_duration: 'airborne', flight_night: 'night',
  flight_tachStart: 'tachoStart', flight_tachStop: 'tachoEnd',
  flight_selectedAircraftID: 'registration', flight_selectedAircraftType: 'typeCode', flight_selectedAircraftClass: 'aircraftClass', flight_selectedMake: 'aircraftMake', flight_selectedModel: 'aircraftModel',
  flight_paxCount: 'passengers', flight_selectedCrewPIC: 'picName',
  flight_pilotFlyingCapacity: 'yes',
  flight_selectedCrewCustom1: 'pax1', flight_selectedCrewCustom2: 'pax2', flight_selectedCrewCustom3: 'pax3',
};

/** Whether data of kind `s` can go in a field of type `t`. */
export const compatible = (t: Kind, s: Kind) => t === s || t === 'text' || (t === 'number' && s === 'int');

export const OWN_CATEGORY = 'My own fields';
const OWN_TYPES: Kind[] = ['text', 'number', 'int', 'duration', 'date', 'datetime'];
/** Fields the administrator added by hand (their own LogTen custom fields, or any the built-in list lacks). Checked and cleaned. */
export function cleanOwnFields(raw: unknown): LogtenField[] {
  if (raw == null) return [];
  if (!Array.isArray(raw)) throw new Error('The extra fields are not valid.');
  if (raw.length > 50) throw new Error('At most 50 extra fields.');
  const seen = new Set(LOGTEN_FIELDS.map((f) => f.key));
  return raw.map((r: any) => {
    const key = String(r?.key ?? '').trim();
    if (!/^flight_[A-Za-z0-9_]{1,60}$/.test(key)) throw new Error(`"${key.slice(0, 40)}" is not a LogTen field name. It looks like flight_customNote1.`);
    if (seen.has(key)) throw new Error(`${key} is already listed.`);
    seen.add(key);
    const type = OWN_TYPES.includes(r?.type) ? (r.type as Kind) : 'text';
    return { key, label: String(r?.label ?? '').trim().slice(0, 60) || key.slice(7), category: OWN_CATEGORY, type };
  });
}

/** Checks an administrator's mapping: known fields, known sources of a fitting kind. Returns the clean mapping (field -> source id or ''). */
export function cleanMapping(raw: unknown, extra: LogtenField[] = []): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('The mapping is not valid.');
  const out: Record<string, string> = {};
  for (const fld of [...LOGTEN_FIELDS, ...extra]) {
    const v = (raw as Record<string, unknown>)[fld.key];
    if (v == null || v === '') { out[fld.key] = ''; continue; }
    const s = SOURCES.find((x) => x.id === v);
    if (!s) throw new Error(`Unknown data "${String(v).slice(0, 40)}" for ${fld.label}.`);
    if (!compatible(fld.type, s.kind)) throw new Error(`${s.label} does not fit ${fld.label}.`);
    out[fld.key] = s.id;
  }
  return out;
}

const addDays = (date: string, n: number) => new Date(Date.parse(date) + n * 86400000).toISOString().slice(0, 10);
const hm = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, '0')}`;
export const LOGTEN_REMARKS = 'Imported from Flight Log';

/** The value of each kind of our data for one flight. Missing data is left out (null). */
export function sourceValues(f: Flight, plane: { registration: string; typeCode?: string; aircraftClass?: string; aircraftMake?: string; aircraftModel?: string; engineType?: string } | null, pilot: string, pos: AirfieldPositions | null): Record<string, string | number | null> {
  // Times are UTC. A time earlier than the one before it means the flight ran past midnight.
  let day = 0, prev = -1;
  const at = (t: string): string | null => {
    if (!t) return null;
    const mins = Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
    if (prev >= 0 && mins < prev) day++;
    prev = mins;
    return `${addDays(f.date, day)} ${t}`;
  };
  const offBlocks = at(f.off), takeoff = at(f.takeoff), landing = at(f.land), onBlocks = at(f.on);
  const block = span(f.off, f.on), air = span(f.takeoff, f.land), total = block ?? air, night = nightMinutes(f, pos);
  const d = (m: number | null) => (m == null ? null : hm(m));
  const crew = f.crew ?? [], cap = f.capacity ?? 'pic';
  return {
    yes: 1, no: 0,
    picTime: cap === 'pic' || cap === 'dualGiven' ? d(total) : null, dualReceivedTime: cap === 'dualReceived' ? d(total) : null,
    dualGivenTime: cap === 'dualGiven' ? d(total) : null, sicTime: cap === 'sic' ? d(total) : null, p1usTime: cap === 'p1us' ? d(total) : null,
    date: f.date, from: f.from, to: f.to, route: f.from && f.to ? `${f.from} – ${f.to}` : null, notes: f.notes || null, remarksConst: LOGTEN_REMARKS,
    offBlocks, takeoff, landing, onBlocks,
    total: d(total), block: d(block), airborne: d(air), night: d(night),
    tachoStart: f.tachoStart == null ? null : f.tachoStart / 10, tachoEnd: f.tachoEnd == null ? null : f.tachoEnd / 10,
    dayTakeoffs: f.dayTakeoffs ?? 1, dayLandings: f.dayLandings ?? 1, nightTakeoffs: f.nightTakeoffs ?? 0, nightLandings: f.nightLandings ?? 0,
    homeLandings: f.landings ?? 0,
    picName: crew[3] || pilot || null, pax1: crew[0] || null, pax2: crew[1] || null, pax3: crew[2] || null, passengers: f.passengers || null,
    registration: plane?.registration || null, typeCode: plane?.typeCode || null, aircraftClass: plane?.aircraftClass || null,
    aircraftMake: plane?.aircraftMake || null, aircraftModel: plane?.aircraftModel || null, engineType: plane?.engineType || null,
  };
}
