// Builds public/airfields.json (ICAO -> name) from the OurAirports airports.csv (public domain).
// Also writes public/airfield-pos.json (ICAO -> [latitude, longitude]) for the night-hours calculation.
// Usage: node scripts/airfields.mjs path/to/airports.csv
import { readFileSync, writeFileSync } from 'node:fs';
const rows = []; let row = [], cur = '', q = false;
const text = readFileSync(process.argv[2], 'utf8');
for (let i = 0; i < text.length; i++) {
  const c = text[i];
  if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
  else if (c === '"') q = true;
  else if (c === ',') { row.push(cur); cur = ''; }
  else if (c === '\n') { row.push(cur); cur = ''; rows.push(row); row = []; }
  else if (c !== '\r') cur += c;
}
const head = rows.shift(); const ix = Object.fromEntries(head.map((h, i) => [h, i]));
const out = {}, pos = {};
for (const r of rows) {
  const code = r[ix.icao_code] || r[ix.gps_code] || r[ix.ident];
  if (!/^[A-Z]{4}$/.test(code) || r[ix.type] === 'closed' || r[ix.continent] !== 'EU') continue;
  out[code] = r[ix.name].replace(/\s+/g, ' ').trim();
  const lat = Number(r[ix.latitude_deg]), lon = Number(r[ix.longitude_deg]);
  if (Number.isFinite(lat) && Number.isFinite(lon) && r[ix.latitude_deg] !== '') pos[code] = [Math.round(lat * 1000) / 1000, Math.round(lon * 1000) / 1000];
}
const sorted = Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(new URL('../public/airfields.json', import.meta.url), JSON.stringify(sorted));
writeFileSync(new URL('../public/airfield-pos.json', import.meta.url), JSON.stringify(Object.fromEntries(Object.entries(pos).sort(([a], [b]) => a.localeCompare(b)))));
console.log(Object.keys(sorted).length, 'airfields');
