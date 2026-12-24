// Starts the real server on a throwaway MySQL database and signs in with the
// same client library the website uses. Refuses anything but this computer.
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import mysql from 'mysql2/promise';
import { createApp } from '../src/app.js';
import { createPool, migrate } from '../src/db.js';
import { createSite } from '../src/site.js';

export const results = [];
export const check = (name, ok, detail = '') => {
  results.push({ name, ok: Boolean(ok), detail });
  if (!ok) console.log(`FAIL ${name}${detail ? `  -- ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`);
};
export const ok = async (name, request) => { const r = await request; check(name, !r.error, r.error?.message); return r; };
export const refused = async (name, request, text = '') => {
  const r = await request;
  check(name, r.error && r.error.message.toLowerCase().includes(text.toLowerCase()), r.error ? r.error.message : 'succeeded but should have been refused');
  return r;
};
/** The request must touch exactly n rows (use with .select()). */
export const rows = async (name, request, n) => {
  const r = await request;
  check(name, r.error ? n === 0 : r.data?.length === n, r.error ? `error: ${r.error.message}` : `rows=${r.data?.length}`);
  return r;
};

export async function start({ database, port = 0, options = {} }) {
  const base = { host: '127.0.0.1', port: Number(process.env.TEST_DB_PORT || 33999), user: 'root', password: '' };
  const admin = await mysql.createConnection(base);
  await admin.query(`DROP DATABASE IF EXISTS ${database}`);
  await admin.query(`CREATE DATABASE ${database} CHARACTER SET utf8mb4`);
  await admin.end();
  const pool = createPool({ ...base, database, connectionLimit: 12 });
  await migrate(pool);
  await migrate(pool); // must be safe to run at every start

  const mails = [];
  const razorpayState = { orders: [], payments: {} };
  const razorpayServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', d => { body += d; });
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      if (req.method === 'POST' && req.url === '/orders') {
        const order = { id: `order_${razorpayState.orders.length + 1}`, ...JSON.parse(body) };
        razorpayState.orders.push(order);
        return res.end(JSON.stringify(order));
      }
      const payment = razorpayState.payments[decodeURIComponent(req.url.split('/').pop())];
      res.statusCode = payment ? 200 : 404;
      return res.end(JSON.stringify(payment || { error: { code: 'BAD_REQUEST_ERROR' } }));
    });
  });
  await new Promise(r => razorpayServer.listen(0, '127.0.0.1', r));
  const razorpay = { keyId: 'rzp_test_local', keySecret: 'local-test-secret', webhookSecret: 'local-hook-secret', api: `http://127.0.0.1:${razorpayServer.address().port}` };

  const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'dist');
  const app = createApp({
    pool, secret: 'local-test-secret-for-tokens', mailer: async (to, subject, html) => { mails.push({ to, subject, html }); },
    razorpay, liveHoldSeconds: 5, site: createSite(dist), ...options
  });
  app.live.start();
  await new Promise(r => app.server.listen(port, '127.0.0.1', r)); // this computer only
  const url = `http://127.0.0.1:${app.server.address().port}`;

  const client = () => createClient(`${url}/api`, 'driverhub-web', { auth: { persistSession: false, autoRefreshToken: false } });
  const sql = async (text, args = []) => (await pool.query(text, args))[0];
  const one = async (text, args) => (await sql(text, args))[0];

  /** Registers through the website's own sign-up request. */
  const join = async (email, data) => {
    const c = client();
    const { data: out, error } = await c.auth.signUp({ email, password: 'test-pass-1', options: { data } });
    if (error) throw error;
    c.id = out.user.id;
    return c;
  };
  const joinAdmin = async () => {
    const c = await join('admin@test.local', { full_name: 'Test Admin' });
    await app.db.tx(null, d => d.insertRow('profiles', { id: c.id, role: 'admin', full_name: 'Test Admin', email: 'admin@test.local', status: 'active' }));
    return c;
  };
  const stop = async () => {
    app.live.stop();
    app.server.closeAllConnections();
    razorpayServer.closeAllConnections();
    await Promise.all([new Promise(r => app.server.close(r)), new Promise(r => razorpayServer.close(r))]);
    await pool.end();
  };
  return { app, pool, url, client, sql, one, join, joinAdmin, stop, mails, razorpay, razorpayState };
}

export function finish() {
  const failed = results.filter(r => !r.ok).length;
  console.log(`TOTAL ${results.length}  PASS ${results.length - failed}  FAIL ${failed}`);
  process.exitCode = failed || !results.length ? 1 : 0;
}
