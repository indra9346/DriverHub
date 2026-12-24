// One web server: the website, and its API under /api.
import http from 'node:http';
import zlib from 'node:zlib';
import { Auth } from './auth.js';
import { createDb } from './db.js';
import { ApiError, fromDbError } from './errors.js';
import { callFunction } from './functions.js';
import { Live } from './live.js';
import { Payments } from './payments.js';
import * as rest from './rest.js';
import { Storage } from './storage.js';
import { TABLES } from './tables.js';

const JSON_LIMIT = 3 * 1024 * 1024;
const FILE_LIMIT = 7 * 1024 * 1024;
const CORS = {
  'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Expose-Headers': 'Content-Range, Content-Length', 'Access-Control-Max-Age': '86400'
};
const OFFLINE = new Set(['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EHOSTUNREACH', 'PROTOCOL_CONNECTION_LOST', 'ECONNRESET', 'ER_ACCESS_DENIED_ERROR',
  'ER_BAD_DB_ERROR', 'ER_CON_COUNT_ERROR', 'ER_USER_LIMIT_REACHED', 'ER_TOO_MANY_USER_CONNECTIONS', 'ER_NO_SUCH_TABLE']);

/** The address of the visitor. Only the last hop is believed; earlier ones can be made up. */
function clientIp(req) {
  const socket = req.socket.remoteAddress || '';
  const local = /^(::1|127\.|::ffff:127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|::ffff:(10|192\.168)\.|f[cd])/.test(socket) || !socket;
  return (local && String(req.headers['x-forwarded-for'] || '').split(',').at(-1).trim()) || socket;
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > limit) { chunks.length = 0; reject(new ApiError(413, '413', 'The request is too large')); } else chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
    req.on('close', () => { if (!req.complete) reject(new ApiError(400, '400', 'The request was interrupted')); });
  });
}

async function readJson(req, limit = JSON_LIMIT) {
  const raw = await readBody(req, limit);
  if (!raw.length) return {};
  try { return JSON.parse(raw.toString('utf8')) ?? {}; } catch { throw new ApiError(400, 'PGRST102', 'Empty or invalid json'); }
}

async function readUpload(req) {
  const raw = await readBody(req, FILE_LIMIT);
  const type = req.headers['content-type'] || '';
  if (!/^multipart\/form-data/i.test(type)) {
    return { type, bytes: raw, cache: /max-age=(\d+)/.exec(req.headers['cache-control'] || '')?.[1] };
  }
  const form = await new Response(raw, { headers: { 'content-type': type } }).formData().catch(() => null);
  const file = form && [...form.values()].find(v => typeof v !== 'string');
  if (!file) throw new ApiError(400, '400', 'No file was sent');
  return { type: file.type, bytes: Buffer.from(await file.arrayBuffer()), cache: form.get('cacheControl') };
}

function send(req, res, status, body, headers = {}) {
  const all = { ...CORS, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers };
  if (body === undefined) { res.writeHead(status, all).end(); return; }
  let bytes = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
  all['Content-Type'] ??= typeof body === 'string' ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8';
  if (bytes.length > 1400 && all['Content-Type'].startsWith('application/json') && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    bytes = zlib.gzipSync(bytes, { level: 5 });
    all['Content-Encoding'] = 'gzip';
    all.Vary = 'Accept-Encoding';
  }
  all['Content-Length'] = bytes.length;
  res.writeHead(status, all).end(req.method === 'HEAD' ? undefined : bytes);
}

export function createApp({ pool, secret, mailer, razorpay, liveHoldSeconds = 20, publicKey = 'driverhub-web', site, ready = true }) {
  const app = { ready };
  let live;
  const db = createDb(pool, id => live.changed(id));
  live = new Live({ db, holdSeconds: liveHoldSeconds });
  const auth = new Auth({ db, secret, mailer });
  const storage = new Storage({ db, auth });
  const payments = new Payments({ db, auth, razorpay });

  const bearer = req => /^Bearer\s+(.+)$/i.exec(req.headers.authorization || '')?.[1]?.trim() || '';
  const uidOf = req => auth.identify(bearer(req), publicKey)?.sub ?? null;

  async function handleAuth(req, res, route, query) {
    const post = req.method === 'POST', ip = clientIp(req);
    const token = bearer(req) === publicKey ? '' : bearer(req);
    if (route === 'health' && req.method === 'GET') return send(req, res, 200, { name: 'DriverHub', ok: true });
    if (route === 'user' && req.method === 'GET') return send(req, res, 200, await auth.getUser(token));
    if (route === 'user' && req.method === 'PUT') return send(req, res, 200, await auth.updateUser(token, await readJson(req)));
    if (post && route === 'signup') return send(req, res, 200, await auth.signUp(await readJson(req), ip));
    if (post && route === 'token') {
      const body = await readJson(req), kind = query.get('grant_type');
      if (kind === 'password') return send(req, res, 200, await auth.signIn(body, ip));
      if (kind === 'refresh_token') return send(req, res, 200, await auth.refresh(body));
      throw new ApiError(400, 'validation_failed', 'unsupported_grant_type');
    }
    if (post && route === 'logout') { await auth.signOut(token, query.get('scope') || 'global'); return send(req, res, 204); }
    if (post && route === 'recover') { await auth.recover(await readJson(req), ip); return send(req, res, 200, {}); }
    if (post && route === 'verify') return send(req, res, 200, await auth.verify(await readJson(req), ip));
    throw new ApiError(404, 'not_found', 'Not found');
  }

  async function handleRest(req, res, route, query) {
    const uid = uidOf(req);
    if (route.startsWith('rpc/')) {
      if (req.method !== 'POST') throw new ApiError(405, 'PGRST101', 'Only POST is supported');
      const result = await callFunction(db, uid, route.slice(4), await readJson(req));
      return send(req, res, 200, Buffer.from(JSON.stringify(result ?? null)), { 'Content-Type': 'application/json; charset=utf-8' });
    }
    const prefer = String(req.headers.prefer || '');
    const single = String(req.headers.accept || '').includes('vnd.pgrst.object');
    const returning = prefer.includes('return=representation');
    // Checked before the change is saved, so a refused answer never leaves a change behind.
    const shape = rows => {
      if (!single) return rows;
      if (rows.length !== 1) {
        throw new ApiError(406, 'PGRST116', 'Cannot coerce the result to a single JSON object', `The result contains ${rows.length} rows`);
      }
      return rows[0];
    };
    if (req.method === 'GET' || req.method === 'HEAD') {
      const head = req.method === 'HEAD';
      const { rows, total, offset = 0 } = await db.read(uid, c => rest.select(c, route, query, { count: prefer.includes('count='), head }));
      const span = rows.length ? `${offset}-${offset + rows.length - 1}` : '*';
      return send(req, res, 200, head ? [] : shape(rows), { 'Content-Range': `${span}/${total ?? '*'}` });
    }
    if (req.method === 'POST') {
      let body = await readJson(req);
      const upsert = /resolution=(merge|ignore)-duplicates/.exec(prefer)?.[1] ?? null;
      if (Array.isArray(body) && query.get('columns') && !prefer.includes('missing=default')) {
        const names = query.get('columns').split(',').map(n => n.replace(/^"|"$/g, ''));
        body = body.map(row => ({ ...Object.fromEntries(names.map(n => [n, null])), ...row }));
      }
      const rows = await db.tx(uid, async c => shape(await rest.insert(c, route, query, body, { upsert, returning: returning || single })),
        { retryDuplicates: Boolean(upsert) });
      return returning ? send(req, res, 201, rows) : send(req, res, 201);
    }
    if (req.method === 'PATCH' || req.method === 'DELETE') {
      const body = req.method === 'PATCH' ? await readJson(req) : null;
      const rows = await db.tx(uid, async c => {
        const out = body ? await rest.update(c, route, query, body, { returning }) : await rest.remove(c, route, query, { returning });
        return returning ? shape(out) : out;
      });
      return returning ? send(req, res, 200, rows) : send(req, res, 204);
    }
    throw new ApiError(405, 'PGRST101', 'Method not allowed');
  }

  function sendFile(req, res, file, cache) {
    const headers = {
      'Content-Type': file.type, 'Cache-Control': cache, ETag: file.etag, 'X-Content-Type-Options': 'nosniff',
      ...(file.inline ? {} : { 'Content-Disposition': 'attachment', 'Content-Security-Policy': "default-src 'none'; sandbox" })
    };
    if (req.headers['if-none-match'] === file.etag) return send(req, res, 304, undefined, headers);
    return send(req, res, 200, file.bytes, headers);
  }

  async function handleStorage(req, res, route, query) {
    const parts = route.split('/');
    if (parts.shift() !== 'object') throw new ApiError(404, '404', 'Not found');
    const reading = req.method === 'GET' || req.method === 'HEAD';
    if (reading && parts[0] === 'public') {
      const file = await storage.byPublicUrl(parts[1], parts.slice(2).join('/'));
      return sendFile(req, res, file, `public, max-age=${file.cacheSeconds}`);
    }
    if (reading && parts[0] === 'sign') return sendFile(req, res, await storage.bySignature(parts[1], parts.slice(2).join('/'), query.get('token')), 'private, no-store');
    const uid = uidOf(req);
    if (req.method === 'POST' && parts[0] === 'sign') {
      return send(req, res, 200, { signedURL: await storage.signUrl(uid, parts[1], parts.slice(2).join('/'), (await readJson(req)).expiresIn) });
    }
    if (req.method === 'POST' || req.method === 'PUT') {
      const file = await readUpload(req);
      return send(req, res, 200, await storage.upload(uid, parts[0], parts.slice(1).join('/'), file, {
        upsert: req.method === 'PUT' || req.headers['x-upsert'] === 'true',
        cacheSeconds: /^\d{1,8}$/.test(file.cache || '') ? Number(file.cache) : 3600
      }));
    }
    if (req.method === 'DELETE') {
      const paths = parts.length > 1 ? [parts.slice(1).join('/')] : (await readJson(req)).prefixes;
      return send(req, res, 200, await storage.remove(uid, parts[0], paths));
    }
    throw new ApiError(404, '404', 'Not found');
  }

  async function handleLive(req, res, route, query) {
    if (route !== 'changes' || req.method !== 'GET') throw new ApiError(404, '404', 'Not found');
    const since = query.get('since');
    const answer = await live.changes(uidOf(req), {
      since: since !== null && /^\d{1,15}$/.test(since) ? Number(since) : null, hold: query.get('hold') === '1',
      tables: new Set((query.get('tables') || '').split(',').filter(t => Object.hasOwn(TABLES, t)))
    }, done => res.on('close', done));
    return send(req, res, 200, answer);
  }

  async function handleApi(req, res, pathname, query) {
    if (req.method === 'OPTIONS') {
      return send(req, res, 204, undefined, { 'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] || '*' });
    }
    const [, area, route] = /^\/(auth|rest|storage|functions|live)\/v1\/(.*)$/.exec(pathname) || [];
    try {
      // Before the database is ready no login can be judged; 503 keeps people signed in.
      if (!app.ready) throw new ApiError(503, '57P03', 'DriverHub is starting or briefly unavailable. Please try again.');
      const path = area && decodeURIComponent(route);
      if (area === 'auth') return await handleAuth(req, res, path, query);
      if (area === 'rest') return await handleRest(req, res, path, query);
      if (area === 'storage') return await handleStorage(req, res, path, query);
      if (area === 'live') return await handleLive(req, res, path, query);
      if (area === 'functions') {
        if (req.method !== 'POST') return send(req, res, 405, { error: 'Method not allowed' });
        const answer = path === 'razorpay-webhook'
          ? await payments.webhook(await readBody(req, JSON_LIMIT), req.headers['x-razorpay-signature'])
          : await payments.handle(path, bearer(req) === publicKey ? '' : bearer(req), await readJson(req));
        return send(req, res, answer.status, answer.body);
      }
      throw new ApiError(404, '404', 'Not found');
    } catch (thrown) {
      let error = thrown instanceof URIError ? new ApiError(400, '400', 'Bad address') : thrown;
      if (!(error instanceof ApiError)) error = fromDbError(error) || error;
      if (!(error instanceof ApiError)) {
        console.error(`${req.method} ${area}/${String(route).split('/')[0]} failed:`, error.code || '', error.stack || error.message);
        error = OFFLINE.has(thrown.code) || thrown.fatal
          ? new ApiError(503, '57P03', 'DriverHub is starting or briefly unavailable. Please try again.')
          : new ApiError(500, 'XX000', 'Something went wrong on the server. Please try again.');
      }
      if (res.headersSent) { res.destroy(); return undefined; }
      const { status, code, message, details } = error;
      const body = area === 'storage' ? error.body || { statusCode: String(status), error: code, message }
        : area === 'auth' ? { code: status, error_code: code, msg: message, ...error.extra }
          : { code, message, details, hint: null };
      if (!req.complete) { res.shouldKeepAlive = false; req.resume(); }
      return send(req, res, status, body);
    }
  }

  const server = http.createServer({ maxHeaderSize: 65536 }, (req, res) => {
    const cut = req.url.indexOf('?');
    const pathname = cut < 0 ? req.url : req.url.slice(0, cut);
    const search = cut < 0 ? '' : req.url.slice(cut);
    const work = pathname.startsWith('/api/')
      ? handleApi(req, res, pathname.slice(4), new URLSearchParams(search))
      : site(req, res, pathname, search);
    Promise.resolve(work).catch(error => {
      console.error('Request failed:', error.message);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  server.requestTimeout = 120000;
  Object.assign(app, { server, db, auth, live, storage });
  return app;
}
