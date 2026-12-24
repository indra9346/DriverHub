// Times are stored as UTC DATETIME(6) and handled as "YYYY-MM-DD HH:MM:SS.ffffff"
// strings, so microseconds survive and plain string comparison orders them.
const pad = (n, w = 2) => String(n).padStart(w, '0');

export const fromDate = (d, micros = d.getUTCMilliseconds() * 1000) =>
  `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ` +
  `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}.${pad(micros, 6)}`;

/** Any ISO-like input to the stored form, or null when it is not a time. */
export function parseTs(value) {
  const text = String(value).trim();
  const m = /^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?)?\s*(Z|[+-]\d{2}(?::?\d{2})?)?$/i.exec(text);
  if (!m) return null;
  let zone = (m[5] || 'Z').toUpperCase();
  if (/^[+-]\d{2}$/.test(zone)) zone += ':00';
  else if (/^[+-]\d{4}$/.test(zone)) zone = `${zone.slice(0, 3)}:${zone.slice(3)}`;
  const d = new Date(`${m[1]}T${m[2] || '00:00'}:${m[3] || '00'}${zone}`);
  if (Number.isNaN(d.getTime())) return null;
  return fromDate(d, Number((m[4] || '').padEnd(6, '0').slice(0, 6)));
}

export const toDate = ts => new Date(`${ts.slice(0, 10)}T${ts.slice(11, 23)}Z`);
export const toIso = ts => `${ts.slice(0, 10)}T${ts.slice(11)}+00:00`;
export const addDays = (ts, days) => fromDate(new Date(toDate(ts).getTime() + days * 86400000), Number(ts.slice(20).padEnd(6, '0')));
export const addSeconds = (ts, s) => fromDate(new Date(toDate(ts).getTime() + s * 1000), Number(ts.slice(20).padEnd(6, '0')));

export function parseDate(value) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/.exec(String(value).trim());
  if (!m) return null;
  const d = new Date(`${m[1]}-${m[2]}-${m[3]}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.getUTCDate() !== Number(m[3]) ? null : `${m[1]}-${m[2]}-${m[3]}`;
}
