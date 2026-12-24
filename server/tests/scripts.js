// The phpMyAdmin scripts must do exactly what the server's own code does.
import crypto from 'node:crypto';
import fs from 'node:fs';
import mysql from 'mysql2/promise';
import { completePayment } from '../src/functions.js';
import { check, finish, start } from './harness.js';

const database = 'driverhub_test_scripts';
const t = await start({ database });
const { sql, one } = t;
const admin = await mysql.createConnection({ host: '127.0.0.1', port: Number(process.env.TEST_DB_PORT || 33999), user: 'root', database, multipleStatements: true });
const runScript = async (file, changes) => {
  let text = fs.readFileSync(new URL(`../scripts/${file}`, import.meta.url), 'utf8');
  for (const [from, to] of changes) text = text.replace(from, to);
  const [out] = await admin.query(text);
  return out.at(-1)[0].result;
};
const activate = (email, plan) => runScript('activate-plan.sql', [['CHANGE-ME@example.com', email], ["@plan = 'jobs-3'", `@plan = '${plan}'`]]);
const PLANS = { 'jobs-3': ['3 Job credits', 2300, 3, 0, 0, 30], 'jobs-6': ['6 Job credits', 4306, 6, 0, 0, 90], 'jobs-13': ['13 Job credits', 8377, 13, 0, 0, 180], 'unlimited-quarterly': ['DriverHub Unlimited', 7079, 0, 600, 1, 90] };
const online = (id, code) => {
  const [plan_name, amount, job_credits, database_credits, active_job_slots, validity_days] = PLANS[code], order = crypto.randomUUID();
  return t.app.db.tx(null, async c => {
    await c.insertRow('driverhub_payment_orders', { id: order, employer_id: id, provider_order_id: `order_${order}`, plan_code: code, plan_name, amount_paise: amount * 100, job_credits, database_credits, active_job_slots, validity_days });
    await c.insertRow('billing_transactions', { id: order, employer_id: id, plan_details: plan_name, amount, status: 'Pending' });
    await completePayment(c, order, `pay_${order}`);
  });
};
const state = async id => {
  const clean = rows => rows.map(r => Object.fromEntries(Object.entries(r).filter(([k]) => !/^(id|employer_id|user_id|provider_order_id|provider_payment_id|invoice_id)$/.test(k))
    .map(([k, v]) => [k, typeof v === 'string' && /^\d{4}-\d\d-\d\d[ T]/.test(v) ? v.slice(0, 10) + (v.includes('T') ? v.slice(-6) : '') : v])));
  return JSON.stringify([await sql('SELECT * FROM employer_subscriptions WHERE employer_id = ?', [id]), await sql('SELECT * FROM driverhub_payment_orders WHERE employer_id = ? ORDER BY created_at', [id]),
    await sql('SELECT * FROM billing_transactions WHERE employer_id = ? ORDER BY created_at', [id]), await sql("SELECT * FROM notifications WHERE user_id = ? AND title = 'Hiring plan activated' ORDER BY created_at", [id])].map(clean));
};

const a = await t.join('a@test.local', { role: 'employer', full_name: 'Same', company_name: 'Same' });
const b = await t.join('b@test.local', { role: 'employer', full_name: 'Same', company_name: 'Same' });
for (const plan of ['jobs-3', 'unlimited-quarterly', 'jobs-13', 'jobs-6']) {
  await online(a.id, plan);
  check(`offline plan ${plan}: script runs`, (await activate(' B@test.local', plan)).includes('activated until'));
  const [x, y] = [await state(a.id), await state(b.id)];
  check(`offline plan ${plan}: same result as an online payment`, x === y, x === y ? '' : `\n${x}\n${y}`);
}
// an expired plan starts again from zero
await sql("UPDATE employer_subscriptions SET expires_at = UTC_TIMESTAMP(6) - INTERVAL 1 DAY");
await online(a.id, 'jobs-3'); await activate('b@test.local', 'jobs-3');
check('offline plan after expiry: same result', await state(a.id) === await state(b.id));
check('offline plan after expiry: old credits are not revived', (await one('SELECT job_credits AS n FROM employer_subscriptions WHERE employer_id = ?', [b.id])).n === 3);
// an employer without a subscription row
await sql('DELETE FROM employer_subscriptions'); await online(a.id, 'jobs-6'); await activate('b@test.local', 'jobs-6');
check('offline plan without a subscription row: same result', await state(a.id) === await state(b.id));
const before = await state(b.id);
check('offline plan: unknown email or plan changes nothing', (await activate('x@test.local', 'jobs-3')).startsWith('NOTHING') && (await activate('b@test.local', 'nope')).startsWith('NOTHING') && before === await state(b.id));
const session = (await b.auth.getSession()).data.session.access_token;
const live = await (await fetch(`${t.url}/api/live/v1/changes?since=0&tables=employer_subscriptions`, { headers: { authorization: `Bearer ${session}` } })).json();
check('offline plan: open pages are told', live.tables.includes('employer_subscriptions'));

const d = await t.join('boss@test.local', { role: 'driver', full_name: 'Boss' });
check('make admin: script runs', (await runScript('make-admin.sql', [['CHANGE-ME@example.com', 'Boss@test.local']])).startsWith('This account'));
const p = await one('SELECT * FROM profiles WHERE id = ?', [d.id]);
check('make admin: role changed, name kept, driver profile gone', p.role === 'admin' && p.full_name === 'Boss' && !(await one('SELECT 1 AS x FROM driver_profiles WHERE user_id = ?', [d.id])));
check('make admin: sees every account', (await d.from('profiles').select('id')).data.length === 3);
check('make admin: unknown email changes nothing', (await runScript('make-admin.sql', [['CHANGE-ME@example.com', 'none@test.local']])).startsWith('NOTHING'));

await admin.end();
await t.stop();
finish();
