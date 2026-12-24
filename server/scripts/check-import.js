// node server/scripts/check-import.js <export> <files folder>   (database from the usual settings)
// Compares every value and every file in MySQL with the export. Prints no personal data.
import crypto from 'node:crypto';
import fs from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { loadConfig } from '../src/config.js';
import { createPool } from '../src/db.js';
import { TABLES, decode } from '../src/tables.js';
import { convert, parseExport } from './export.js';

const [source, filesDir] = process.argv.slice(2);
const { users, tables, files, problems } = convert(parseExport(fs.readFileSync(source, 'utf8')), filesDir);
const pool = createPool(loadConfig().db);
const wrong = [...problems];
let values = 0;
const compare = (name, key, expected, actual) => {
  if (expected.length !== actual.length) wrong.push(`${name}: ${actual.length} rows, expected ${expected.length}`);
  const byKey = new Map(actual.map(r => [r[key], r]));
  for (const row of expected) {
    const found = byKey.get(row[key]);
    if (!found) { wrong.push(`${name} ${row[key]}: missing`); continue; }
    for (const [column, value] of Object.entries(row)) {
      values += 1;
      if (!isDeepStrictEqual(value, found[column])) wrong.push(`${name} ${row[key]}: ${column} differs`);
    }
  }
};
compare('users', 'id', users, (await pool.query('SELECT * FROM users'))[0]);
for (const [name, table] of Object.entries(TABLES)) {
  compare(name, table.primary, tables[name], (await pool.query(`SELECT * FROM ${name}`))[0].map(r => decode(table, r)));
}
const stored = (await pool.query('SELECT * FROM stored_files'))[0];
if (stored.length !== files.length) wrong.push(`files: ${stored.length}, expected ${files.length}`);
for (const f of files) {
  const row = stored.find(s => s.bucket === f.bucket && s.path === f.path);
  if (!row) { wrong.push(`file ${f.bucket}: one is missing`); continue; }
  const parts = (await pool.query('SELECT bytes FROM stored_file_parts WHERE file_id = ? ORDER BY part', [row.id]))[0];
  if (crypto.createHash('sha256').update(Buffer.concat(parts.map(p => p.bytes))).digest('hex') !== f.sha256) wrong.push(`file ${row.id}: contents differ`);
}
await pool.end();
wrong.forEach(w => console.log(`WRONG ${w}`));
console.log(`${values} values and ${files.length} files compared, ${wrong.length} wrong`);
process.exitCode = wrong.length ? 1 : 0;
