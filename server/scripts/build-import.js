// node server/scripts/build-import.js <export.json|csv> <files folder> <out.sql>
// Writes one SQL file (tables + data + files) for phpMyAdmin > Import into an
// EMPTY database. Contains personal data: keep it out of Git and delete it later.
import fs from 'node:fs';
import mysql from 'mysql2';
import { schemaStatements } from '../src/schema.js';
import { saveFile } from '../src/storage.js';
import { TABLES, encode } from '../src/tables.js';
import { convert, parseExport } from './export.js';

const [source, filesDir, target] = process.argv.slice(2);
if (!target) { console.error('Use: node server/scripts/build-import.js <export> <files folder> <out.sql>'); process.exit(2); }
const { users, tables, files, problems, notes } = convert(parseExport(fs.readFileSync(source, 'utf8')), filesDir);
notes.forEach(n => console.log(`note  ${n}`));
if (problems.length) { problems.forEach(p => console.error(`STOP  ${p}`)); process.exit(1); }

const out = fs.openSync(target, 'w');
const write = text => fs.writeSync(out, `${text};\n`);
const literal = v => (Buffer.isBuffer(v) ? `0x${v.toString('hex')}` : mysql.escape(v));
const insert = (table, row, extra = '') => write(`INSERT INTO ${table} (${Object.keys(row).map(k => `\`${k}\``).join(', ')}) VALUES (${Object.values(row).map(literal).join(', ')})${extra}`);

write('SET NAMES utf8mb4'); write("SET time_zone = '+00:00'");
write("SET sql_mode = 'STRICT_TRANS_TABLES,NO_ZERO_DATE,NO_ZERO_IN_DATE,ERROR_FOR_DIVISION_BY_ZERO'");
schemaStatements().forEach(write);
write('START TRANSACTION');
users.forEach(u => insert('users', u));
for (const [name, table] of Object.entries(TABLES)) {
  for (const row of tables[name]) {
    const values = Object.fromEntries(Object.entries(row).map(([k, v]) => [k, encode(table.columns[k], v)]));
    insert(name, values, name === 'driverhub_settings' ? ' ON DUPLICATE KEY UPDATE `value` = VALUES(`value`), updated_by = VALUES(updated_by), updated_at = VALUES(updated_at)' : '');
  }
}
// The server's own saving code decides how a file is stored.
const recorder = { rows: async (sql, args) => { let i = 0; write(sql.replace(/\?/g, () => literal(args[i++]))); } };
for (const f of files) await saveFile(recorder, f.bucket, f.path, f);
write('COMMIT');
const counts = ['users', ...Object.keys(TABLES), 'stored_files'];
write(counts.map(n => `SELECT '${n}' AS table_name, COUNT(*) AS row_count FROM ${n}`).join(' UNION ALL '));
fs.closeSync(out);
console.log(`${target}: ${(fs.statSync(target).size / 1048576).toFixed(1)} MB`);
console.log(['users', ...Object.keys(TABLES)].map(n => `${n} ${n === 'users' ? users.length : tables[n].length}`).join(', ') + `, files ${files.length}`);
