// The data API: the same requests the website already sends (filters, ordering,
// counts, insert, upsert, update, delete), answered from MySQL.
import { ACCESS } from './access.js';
import { ApiError, denied } from './errors.js';
import { run } from './rules.js';
import { coerce, decode, present, TABLES, withDefaults } from './tables.js';

const MAX_ROWS = 5000;
const OPS = { eq: '=', neq: '<>', gt: '>', gte: '>=', lt: '<', lte: '<=' };
const RESERVED = new Set(['select', 'order', 'limit', 'offset', 'on_conflict', 'columns', 'or', 'and', 'not.or', 'not.and']);
const bad = message => new ApiError(400, 'PGRST100', message);

function columnOf(table, name) {
  const column = Object.hasOwn(table.columns, name) ? table.columns[name] : null;
  if (!column) throw new ApiError(400, '42703', `column ${table.name}.${name} does not exist`);
  return column;
}

/** Split on commas that are not inside brackets or quotes. */
function split(text) {
  const parts = [];
  let depth = 0, quoted = false, current = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted && ch === '\\') { current += ch + (text[i += 1] ?? ''); continue; }
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === '(') depth += 1;
    else if (!quoted && ch === ')') depth -= 1;
    if (ch === ',' && !quoted && depth === 0) { parts.push(current); current = ''; } else current += ch;
  }
  if (current !== '' || parts.length) parts.push(current);
  return parts;
}
const unquote = v => (v.length > 1 && v.startsWith('"') && v.endsWith('"') ? v.slice(1, -1).replace(/\\(.)/g, '$1') : v);

function condition(table, name, expression, quoted = false) {
  const column = columnOf(table, name);
  const field = `t.\`${name}\``;
  let rest = expression, negate = false;
  if (rest.startsWith('not.')) { negate = true; rest = rest.slice(4); }
  const dot = rest.indexOf('.');
  if (dot < 0) throw bad(`failed to parse filter (${expression})`);
  const op = rest.slice(0, dot);
  // Inside or=(...) a value with commas or brackets is wrapped in quotes.
  const value = quoted ? unquote(rest.slice(dot + 1)) : rest.slice(dot + 1);
  const param = v => { const x = coerce(column, v); return typeof x === 'boolean' ? Number(x) : x; };
  let sql, args = [];
  if (OPS[op]) {
    if (column.type === 'list') throw bad('Lists cannot be compared');
    sql = `${field} ${OPS[op]} ?`; args = [param(value)];
  } else if (op === 'is') {
    if (value === 'null') sql = `${field} IS NULL`;
    else if (['true', 'false'].includes(value) && column.type === 'bool') sql = `(${field} IS NOT NULL AND ${field} = ${value === 'true' ? 1 : 0})`;
    else throw bad(`failed to parse filter (${expression})`);
  } else if (op === 'in') {
    if (!value.startsWith('(') || !value.endsWith(')')) throw bad(`failed to parse filter (${expression})`);
    args = split(value.slice(1, -1)).map(v => param(unquote(v)));
    sql = args.length ? `${field} IN (${args.map(() => '?').join(', ')})` : '1 = 0';
  } else if (op === 'like' || op === 'ilike') {
    const pattern = value.replace(/\*/g, '%');
    sql = op === 'like' ? `${field} LIKE ?` : `LOWER(${field}) LIKE LOWER(?)`; args = [pattern];
  } else throw bad(`unknown filter operator "${op}"`);
  return { sql: negate ? `NOT (${sql})` : sql, args };
}

function group(table, joiner, text) {
  if (!text.startsWith('(') || !text.endsWith(')')) throw bad(`failed to parse logic tree (${text})`);
  const parts = split(text.slice(1, -1)).map(item => {
    const nested = /^(not\.)?(and|or)(\(.*\))$/s.exec(item);
    if (nested) {
      const inner = group(table, nested[2] === 'or' ? ' OR ' : ' AND ', nested[3]);
      return nested[1] ? { sql: `NOT ${inner.sql}`, args: inner.args } : inner;
    }
    const dot = item.indexOf('.');
    if (dot < 0) throw bad(`failed to parse logic tree (${text})`);
    return condition(table, item.slice(0, dot), item.slice(dot + 1), true);
  });
  if (!parts.length) throw bad('empty logic tree');
  return { sql: `(${parts.map(p => p.sql).join(joiner)})`, args: parts.flatMap(p => p.args) };
}

function filters(table, query) {
  const parts = [];
  for (const [name, value] of query) {
    if (name === 'or' || name === 'and') parts.push(group(table, name === 'or' ? ' OR ' : ' AND ', value));
    else if (name === 'not.or' || name === 'not.and') {
      const inner = group(table, name === 'not.or' ? ' OR ' : ' AND ', value);
      parts.push({ sql: `NOT ${inner.sql}`, args: inner.args });
    } else if (!RESERVED.has(name)) parts.push(condition(table, name, value));
  }
  return parts;
}

function selection(table, query) {
  const text = (query.get('select') || '*').replace(/\s+/g, '');
  if (text === '*') return Object.keys(table.columns);
  const names = [];
  for (const part of text.split(',')) {
    if (part === '*') names.push(...Object.keys(table.columns));
    else { columnOf(table, part); names.push(part); }
  }
  return [...new Set(names)];
}

function ordering(table, query) {
  const text = query.get('order');
  if (!text) return '';
  const parts = text.split(',').flatMap(item => {
    const [name, ...flags] = item.split('.');
    const column = columnOf(table, name);
    const desc = flags.includes('desc');
    const nullsFirst = flags.includes('nullsfirst') || (desc && !flags.includes('nullslast'));
    const collate = ['text', 'key'].includes(column.type) ? ' COLLATE utf8mb4_unicode_ci' : '';
    return [`t.\`${name}\` IS NULL ${nullsFirst ? 'DESC' : 'ASC'}`, `t.\`${name}\`${collate} ${desc ? 'DESC' : 'ASC'}`];
  });
  return ` ORDER BY ${parts.join(', ')}`;
}

const whole = (text, fallback) => (text !== null && /^\d+$/.test(text) ? Number(text) : fallback);

/** Rows visible to the caller that also match the request. Null when nothing can match. */
async function scope(c, table, policy, extra) {
  const parts = [...extra];
  for (const p of policy) {
    if (!p) return null;
    const allowed = await p(c);
    if (!allowed) return null;
    parts.push(allowed);
  }
  return { sql: parts.length ? parts.map(p => p.sql).join(' AND ') : '1 = 1', args: parts.flatMap(p => p.args) };
}

function accessTo(c, name) {
  const table = Object.hasOwn(TABLES, name) ? TABLES[name] : null;
  if (!table) throw new ApiError(404, 'PGRST205', `Could not find the table 'public.${name}' in the schema cache`);
  const access = ACCESS[name];
  if (!access || (!c.uid && !access.visitors)) throw denied(c, `permission denied for table ${name}`);
  return { table, access };
}

function input(table, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ApiError(400, 'PGRST102', 'Empty or invalid json');
  const row = {};
  for (const [name, value] of Object.entries(body)) {
    if (!Object.hasOwn(table.columns, name)) {
      throw new ApiError(400, 'PGRST204', `Could not find the '${name}' column of '${table.name}' in the schema cache`);
    }
    row[name] = coerce(table.columns[name], value);
  }
  return row;
}

const rls = (c, name) => denied(c, `new row violates row-level security policy for table "${name}"`);
const pick = (row, names) => Object.fromEntries(names.map(n => [n, row[n]]));

export async function select(c, name, query, { count = false, head = false } = {}) {
  const { table, access } = accessTo(c, name);
  const names = selection(table, query);
  const where = await scope(c, table, [access.read], filters(table, query));
  const order = ordering(table, query);
  if (!where) return { rows: [], total: count ? 0 : null };
  const limit = Math.min(whole(query.get('limit'), MAX_ROWS), MAX_ROWS);
  const offset = whole(query.get('offset'), 0);
  const rows = head ? [] : await c.rows(
    `SELECT ${names.map(n => `t.\`${n}\``).join(', ')} FROM ${name} t WHERE ${where.sql}${order} LIMIT ${limit} OFFSET ${offset}`, where.args);
  const total = count ? Number((await c.one(`SELECT COUNT(*) AS n FROM ${name} t WHERE ${where.sql}`, where.args)).n) : null;
  return { rows: rows.map(r => present(table, decode(table, r))), total, offset };
}

/** One row through the rules, exactly as an UPDATE on the old database. */
async function changeRow(c, table, access, old, changes) {
  const next = { ...old, ...changes };
  await run(c, table.name, 'beforeUpdate', next, old);
  if (access.keep && !await access.keep(c, next)) throw rls(c, table.name);
  await c.updateRow(table.name, old, next);
  await run(c, table.name, 'afterUpdate', next, old);
  return next;
}

export async function insert(c, name, query, body, { upsert = null, returning = false } = {}) {
  const { table, access } = accessTo(c, name);
  if (access.readOnly || access.noInsert || !access.insert) throw denied(c, `permission denied for table ${name}`);
  const names = selection(table, query);
  const conflict = (query.get('on_conflict') || table.primary).split(',');
  conflict.forEach(n => columnOf(table, n));
  const items = Array.isArray(body) ? body : [body];
  const out = [];
  for (const item of items) {
    const given = input(table, item);
    const row = withDefaults(table, given, c.now);
    await run(c, name, 'beforeInsert', row);
    if (!await access.insert(c, row)) throw rls(c, name);
    if (upsert) {
      const old = conflict.every(n => row[n] !== null)
        && await c.find(name, conflict.map(n => `\`${n}\` = ?`).join(' AND '), conflict.map(n => row[n]), { lock: true });
      if (old) {
        if (upsert === 'ignore') continue;
        const allowed = access.update && await access.update(c);
        const mayChange = allowed && await c.exists(
          `SELECT 1 FROM ${name} t WHERE t.\`${table.primary}\` = ? AND ${allowed.sql}`, [old[table.primary], ...allowed.args]);
        if (!mayChange) throw rls(c, name);
        out.push(await changeRow(c, table, access, old, pick(row, Object.keys(given))));
        continue;
      }
    }
    out.push(await c.insertRow(name, row));
    await run(c, name, 'afterInsert', row);
  }
  return returning ? out.map(r => present(table, pick(r, names))) : [];
}

async function matching(c, table, access, policy, query) {
  const wanted = filters(table, query);
  if (!wanted.length) throw new ApiError(400, '21000', 'A filter is required to change or delete rows');
  const where = await scope(c, table, [policy, access.read], wanted);
  if (!where) return [];
  const rows = await c.rows(`SELECT t.* FROM ${table.name} t WHERE ${where.sql} ORDER BY t.\`${table.primary}\` FOR UPDATE`, where.args);
  return rows.map(r => decode(table, r));
}

export async function update(c, name, query, body, { returning = false } = {}) {
  const { table, access } = accessTo(c, name);
  if (access.readOnly || !c.uid) throw denied(c, `permission denied for table ${name}`);
  const changes = input(table, body);
  if (access.updateColumns && Object.keys(changes).some(n => !access.updateColumns.includes(n))) {
    throw denied(c, `permission denied for table ${name}`);
  }
  const names = selection(table, query);
  const out = [];
  for (const old of await matching(c, table, access, access.update, query)) out.push(await changeRow(c, table, access, old, changes));
  return returning ? out.map(r => present(table, pick(r, names))) : [];
}

export async function remove(c, name, query, { returning = false } = {}) {
  const { table, access } = accessTo(c, name);
  if (access.readOnly || access.noDelete || !c.uid) throw denied(c, `permission denied for table ${name}`);
  const names = selection(table, query);
  const rows = await matching(c, table, access, access.remove, query);
  for (const row of rows) {
    await c.touch(name, row);
    await c.rows(`DELETE FROM ${name} WHERE \`${table.primary}\` = ?`, [row[table.primary]]);
  }
  return returning ? rows.map(r => present(table, pick(r, names))) : [];
}
