// Shared by build-import.js and check-import.js: reads an export and turns it
// into the exact rows that belong in MySQL. Stops at anything that would be lost.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { BUCKETS } from '../src/storage.js';
import { TABLES, coerce, validate } from '../src/tables.js';
import { parseTs } from '../src/time.js';

// Columns of `profiles` that belong to another app in the same Supabase project.
const OTHER_APP = { profiles: ['display_name', 'is_admin'] };

/** The JSON itself, or the one-cell CSV file that the SQL Editor downloads. */
export function parseExport(text) {
  let source = text.replace(/^\uFEFF/, '').trim();
  if (!source.startsWith('{') && !source.startsWith('[')) {
    const cell = source.slice(source.indexOf('\n') + 1).trim();
    source = cell.startsWith('"') ? cell.slice(1, cell.lastIndexOf('"')).replace(/""/g, '"') : cell;
  }
  let data = JSON.parse(source);
  if (Array.isArray(data)) data = data[0];
  if (data.driverhub_export) data = data.driverhub_export;
  if (typeof data === 'string') data = JSON.parse(data);
  return data;
}

export function convert(data, filesDir, { site = 'https://driverhub.in' } = {}) {
  const problems = [], notes = [];
  let moved = 0;
  // Photos keep their path; only the address in front of it changes.
  const readdress = text => text.replace(/https:\/\/[a-z0-9]+\.supabase\.co\/storage\/v1\/object\/public\/(driverhub-blog-images|company-logos)\//g,
    (_, bucket) => { moved += 1; return `${site}/api/storage/v1/object/public/${bucket}/`; });
  const time = v => (v ? parseTs(v) : null);

  const users = data.users.map(u => {
    if (!u.email || !/^\$2[aby]\$\d\d\$.{53}$/.test(u.encrypted_password || '')) problems.push(`user ${u.id}: no email or password`);
    return {
      id: u.id, email: u.email.toLowerCase(), encrypted_password: u.encrypted_password, user_metadata: JSON.stringify(u.user_metadata || {}),
      email_confirmed_at: time(u.email_confirmed_at), last_sign_in_at: time(u.last_sign_in_at), banned_until: time(u.banned_until),
      created_at: time(u.created_at), updated_at: time(u.updated_at || u.created_at)
    };
  });

  // A profile whose sign-in account was deleted still owns posts and history. It is kept
  // behind a locked account: no password fits, and a ban also refuses password-reset codes.
  for (const p of data.tables.profiles.filter(row => !users.some(u => u.id === row.id))) {
    const email = p.email?.toLowerCase();
    users.push({
      id: p.id, email: email && !users.some(u => u.email === email) ? email : `${p.id}@locked.invalid`, encrypted_password: '!', user_metadata: '{}',
      email_confirmed_at: null, last_sign_in_at: null, banned_until: '9999-12-31 00:00:00.000000', created_at: time(p.created_at), updated_at: time(p.created_at)
    });
    notes.push(`profile ${p.id} (${p.role}) has no sign-in account; kept as a locked account`);
  }

  const ids = { users: new Set(users.map(u => u.id)) };
  const tables = {};
  for (const [name, table] of Object.entries(TABLES)) {
    const source = data.tables[name];
    if (!source) { problems.push(`${name}: missing from the export`); continue; }
    ids[name] = new Set(source.map(r => r.id));
    tables[name] = source.map(given => {
      const row = {}, label = `${name} ${given[table.primary]}`;
      for (const [column, value] of Object.entries(given)) {
        if (!table.columns[column] && value !== null && !OTHER_APP[name]?.includes(column)) problems.push(`${label}: column ${column} has no place in MySQL`);
      }
      for (const [column, spec] of Object.entries(table.columns)) {
        if (!(column in given)) { problems.push(`${label}: column ${column} is missing from the export`); continue; }
        const value = typeof given[column] === 'string' ? readdress(given[column]) : given[column];
        try { row[column] = coerce(spec, value); } catch (error) { problems.push(`${label}: ${column}: ${error.message}`); }
        if (typeof row[column] === 'string' && spec.size && row[column].length > spec.size) problems.push(`${label}: ${column} is too long`);
        if (typeof row[column] === 'string' && row[column].includes('.supabase.co')) problems.push(`${label}: ${column} still points to Supabase`);
      }
      try { validate(table, row); } catch (error) { problems.push(`${label}: ${error.message}`); }
      return row;
    });
    for (const [column, target] of table.foreign || []) {
      for (const row of tables[name]) {
        if (row[column] && !ids[target]?.has(row[column])) problems.push(`${name} ${row[table.primary]}: ${column} points to somebody or something not in the export`);
      }
    }
    for (const unique of table.unique || []) {
      const seen = new Set();
      for (const row of tables[name]) {
        const value = unique.map(c => row[c]);
        if (value.includes(null)) continue;
        const text = JSON.stringify(value);
        if (seen.has(text)) problems.push(`${name}: two rows share the same ${unique.join(' + ')}`);
        seen.add(text);
      }
    }
  }

  const files = data.files.map(f => {
    const label = `file ${f.bucket}/${f.path}`;
    const local = path.join(filesDir, f.bucket, ...f.path.split('/'));
    if (!fs.existsSync(local)) { problems.push(`${label}: not downloaded`); return null; }
    const bytes = fs.readFileSync(local);
    if (f.size !== null && bytes.length !== Number(f.size)) problems.push(`${label}: ${bytes.length} bytes here, ${f.size} in Supabase`);
    if (bytes.length > BUCKETS[f.bucket].limit) notes.push(`${label}: larger than today's upload limit; kept`);
    const cache = /max-age=(\d+)/.exec(f.cache || '');
    return {
      bucket: f.bucket, path: f.path, type: f.type || 'application/octet-stream', bytes, cacheSeconds: cache ? Number(cache[1]) : 3600,
      owner: f.owner || null, createdAt: time(f.created_at), sha256: crypto.createHash('sha256').update(bytes).digest('hex')
    };
  }).filter(Boolean);
  const has = new Set(files.map(f => `${f.bucket}/${f.path}`));
  for (const d of tables.driver_documents || []) if (!has.has(`driver-documents/${d.file_url}`)) notes.push(`driver_documents ${d.id}: its file is not stored under "file_url" exactly`);
  notes.push(`${moved} photo address(es) changed from Supabase to ${site}`);
  return { users, tables, files, problems, notes };
}
