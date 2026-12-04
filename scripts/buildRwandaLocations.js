/**
 * Builds the Rwanda address tree used by the location dropdowns.
 *
 * Source: data/rwa_locations/village.geojson (every village feature carries its
 * province, district, sector and cell names). Only the names are kept: the
 * polygons are far too large for the browser.
 *
 * Output: ../frontend/src/data/rwandaLocations.json
 *   { "Kigali City": { "Gasabo": { "Bumbogo": { "Kinyaga": ["Village", ...] } } } }
 *
 * Run from backend/:  node scripts/buildRwandaLocations.js
 */
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = path.resolve(here, '../data/rwa_locations/village.geojson');
const TARGET = path.resolve(here, '../../frontend/src/data/rwandaLocations.json');

// The source uses bilingual names; the app uses these English names everywhere.
const PROVINCE_NAMES = {
  'Kigali Town/Umujyi wa Kigali': 'Kigali City',
  'North/Amajyaruguru': 'Northern Province',
  'South/Amajyepfo': 'Southern Province',
  'East/Iburasirazuba': 'Eastern Province',
  'West/Iburengerazuba': 'Western Province'
};

// Names in the source that are misspelt for every record of the place.
const NAME_FIXES = {
  Mageregere: 'Mageragere'
};

const clean = (value) => String(value || '').replace(/\s+/g, ' ').trim();
// Some records are ALL CAPS ("SHYORONGI"); show them like the rest ("Shyorongi").
const tidy = (value) => {
  const name = clean(value);
  const cased = name === name.toUpperCase() && /[A-Z]/.test(name)
    ? name.toLowerCase().replace(/(^|[\s\-/(])([a-z])/g, (_, sep, ch) => sep + ch.toUpperCase())
    : name;
  return NAME_FIXES[cased] || cased;
};

/** Most common spelling per ID, so a one-off typo on a single record doesn't create a fake place. */
const majorityNames = (records, idKey, nameKey) => {
  const votes = new Map();
  for (const record of records) {
    const id = record[idKey];
    const name = tidy(record[nameKey]);
    if (!id || !name) continue;
    const tally = votes.get(id) || new Map();
    tally.set(name, (tally.get(name) || 0) + 1);
    votes.set(id, tally);
  }
  const winners = new Map();
  for (const [id, tally] of votes) {
    winners.set(id, [...tally.entries()].sort((a, b) => b[1] - a[1])[0][0]);
  }
  return winners;
};

async function main() {
  if (!fs.existsSync(SOURCE)) {
    throw new Error(`Missing ${SOURCE}`);
  }

  const tree = {};
  let villages = 0;
  const unknownProvinces = new Set();
  const records = [];

  // Each feature sits on one line, so the 165 MB file can be streamed.
  const lines = readline.createInterface({ input: fs.createReadStream(SOURCE), crlfDelay: Infinity });
  for await (const line of lines) {
    const start = line.indexOf('"properties": {');
    if (start === -1) continue;
    const end = line.indexOf('}', start);
    records.push(JSON.parse(line.slice(start + '"properties": '.length, end + 1)));
  }

  const sectorNames = majorityNames(records, 'Sector_ID', 'Sector');
  const cellNames = majorityNames(records, 'Cell_ID', 'Cell');

  for (const props of records) {
    const rawProvince = clean(props.Province);
    const province = PROVINCE_NAMES[rawProvince];
    if (!province) {
      unknownProvinces.add(rawProvince);
      continue;
    }
    const district = tidy(props.District);
    const sector = sectorNames.get(props.Sector_ID) || tidy(props.Sector);
    const cell = cellNames.get(props.Cell_ID) || tidy(props.Cell);
    const village = tidy(props.Name);
    if (!district || !sector || !cell || !village) continue;

    const cells = (((tree[province] ??= {})[district] ??= {})[sector] ??= {});
    (cells[cell] ??= new Set()).add(village);
    villages += 1;
  }

  if (unknownProvinces.size > 0) {
    throw new Error(`Unmapped province names: ${[...unknownProvinces].join(', ')}`);
  }

  // Sort every level alphabetically; provinces keep a fixed, familiar order.
  const byName = (a, b) => a.localeCompare(b, 'en', { sensitivity: 'base' });
  const sortObject = (obj, mapValue) =>
    Object.fromEntries(Object.keys(obj).sort(byName).map((key) => [key, mapValue(obj[key])]));
  const output = {};
  for (const province of Object.values(PROVINCE_NAMES)) {
    if (!tree[province]) continue;
    output[province] = sortObject(tree[province], (sectors) =>
      sortObject(sectors, (cells) => sortObject(cells, (set) => [...set].sort(byName)))
    );
  }

  fs.mkdirSync(path.dirname(TARGET), { recursive: true });
  fs.writeFileSync(TARGET, JSON.stringify(output));

  const count = (level) => {
    let n = 0;
    const walk = (node, depth) => {
      if (depth === level) { n += Array.isArray(node) ? node.length : Object.keys(node).length; return; }
      Object.values(node).forEach((child) => walk(child, depth + 1));
    };
    walk(output, 0);
    return n;
  };
  console.log(
    `Wrote ${path.relative(process.cwd(), TARGET)}: ${count(0)} provinces, ${count(1)} districts, ` +
      `${count(2)} sectors, ${count(3)} cells, ${count(4)} villages (${villages} features read), ` +
      `${(fs.statSync(TARGET).size / 1024).toFixed(0)} KB`
  );
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
