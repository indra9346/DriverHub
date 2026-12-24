// Sign-in, files, payments, live updates, simultaneous clicks and refused tricks.
import crypto from 'node:crypto';
import { ilike } from '../src/functions.js';
import { check, finish, ok, refused, rows, start } from './harness.js';

const t = await start({ database: 'driverhub_test_platform' });
const { sql, one, url } = t;
const raw = (path, init = {}) => fetch(`${url}${path}`, init);
const tokenOf = async c => (await c.auth.getSession()).data.session?.access_token;
const as = async (c, path, init = {}) => raw(path, { ...init, headers: { authorization: `Bearer ${await tokenOf(c)}`, 'content-type': 'application/json', ...init.headers } });
const count = async (table, where = '1=1', args = []) => Number((await one(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`, args)).n);

const adm = await t.joinAdmin();
const emp = await t.join('emp@test.local', { role: 'employer', full_name: 'Emp', company_name: 'Emp Movers', city: 'Kolar', state: 'Karnataka' });
const emp2 = await t.join('emp2@test.local', { role: 'employer', full_name: 'Emp B' });
const drv = await t.join('drv@test.local', { role: 'driver', full_name: 'Drv', driver_category: 'HMV', experience_years: 7, phone: '9100000001' });
const drv2 = await t.join('drv2@test.local', { role: 'driver', full_name: 'Drv B' });
const visitor = t.client();
await adm.from('companies').update({ verified: true }).eq('user_id', emp.id);

// ================= accounts
{
  let c = t.client();
  let r = await c.auth.signInWithPassword({ email: ' DRV@test.local ', password: 'test-pass-1' });
  check('login: works, email in any case', r.data.session && r.data.user.id === drv.id, r.error?.message);
  check('login: the user carries the sign-up details', r.data.user.user_metadata.full_name === 'Drv' && r.data.user.identities.length === 1);
  check('login: getUser agrees', (await c.auth.getUser()).data.user?.id === drv.id);
  r = await t.client().auth.signInWithPassword({ email: 'drv@test.local', password: 'wrong-pass' });
  check('login: wrong password', r.error?.message === 'Invalid login credentials' && r.error.code === 'invalid_credentials');
  r = await t.client().auth.signInWithPassword({ email: 'nobody@test.local', password: 'wrong-pass' });
  check('login: unknown email gives the same answer', r.error?.message === 'Invalid login credentials');
  r = await t.client().auth.signUp({ email: 'DRV@test.local', password: 'test-pass-1' });
  check('register: email already used', r.error?.code === 'user_already_exists', r.error?.message);
  r = await t.client().auth.signUp({ email: 'short@test.local', password: '12345' });
  check('register: short password refused', r.error?.code === 'weak_password');
  r = await t.client().auth.signUp({ email: 'not-an-email', password: 'test-pass-1' });
  check('register: bad email refused', Boolean(r.error));
  const twice = await Promise.all([1, 2].map(() => t.client().auth.signUp({ email: 'race@test.local', password: 'test-pass-1', options: { data: { role: 'driver' } } })));
  check('register: double click makes one account', twice.filter(x => !x.error).length === 1 && twice.some(x => x.error?.code === 'user_already_exists') && await count('users', "email = 'race@test.local'") === 1);
  r = await t.client().auth.signUp({ email: 'sneaky@test.local', password: 'test-pass-1', options: { data: { role: 'admin' } } });
  check('register: nobody can register as admin', await count('profiles', 'id = ?', [r.data.user.id]) === 0);

  // refresh
  const before = (await c.auth.getSession()).data.session;
  r = await c.auth.refreshSession();
  check('session: refresh gives new tokens', r.data.session && r.data.session.refresh_token !== before.refresh_token, r.error?.message);
  const tabs = await Promise.all([1, 2, 3].map(() => raw('/api/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: JSON.stringify({ refresh_token: before.refresh_token }) })));
  check('session: several tabs refreshing together all stay signed in', tabs.every(x => x.status === 200));
  // An old copy used long after its replacement was used: the whole session ends.
  await sql('UPDATE refresh_tokens SET used_at = used_at - INTERVAL 1 HOUR WHERE used_at IS NOT NULL');
  await c.auth.refreshSession();
  const stolen = await raw('/api/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: JSON.stringify({ refresh_token: before.refresh_token }) });
  check('session: a copied old token is refused', stolen.status === 400);
  check('session: and the copied session is closed', (await c.auth.getUser()).error !== null);

  // password change signs out other devices, keeps this one
  c = t.client(); const other = t.client();
  await c.auth.signInWithPassword({ email: 'drv@test.local', password: 'test-pass-1' });
  await other.auth.signInWithPassword({ email: 'drv@test.local', password: 'test-pass-1' });
  r = await c.auth.updateUser({ password: 'test-pass-1' });
  check('password: must be different', r.error?.code === 'same_password');
  r = await c.auth.updateUser({ password: 'test-pass-2' });
  check('password: change works', !r.error, r.error?.message);
  check('password: this device stays signed in, others do not', !(await c.auth.getUser()).error && (await other.auth.getUser()).error);
  check('password: old one stops working', (await t.client().auth.signInWithPassword({ email: 'drv@test.local', password: 'test-pass-1' })).error);

  // forgotten password by emailed code
  const f = t.client();
  r = await f.auth.resetPasswordForEmail('nobody@test.local');
  check('reset: unknown email looks the same and sends nothing', !r.error && t.mails.length === 0);
  r = await f.auth.resetPasswordForEmail('drv@test.local', { redirectTo: `${url}/reset-password` });
  const code = /\d{6}/.exec(t.mails[0]?.html.replace(/#0A2540/g, '') || '')?.[0];
  check('reset: email with a 6-digit code', !r.error && t.mails[0]?.to === 'drv@test.local' && code && t.mails[0].subject === 'Reset Your Password');
  r = await f.auth.resetPasswordForEmail('drv@test.local');
  check('reset: asking again at once is slowed down', r.error?.status === 429);
  r = await f.auth.verifyOtp({ email: 'drv@test.local', token: code === '000000' ? '111111' : '000000', type: 'recovery' });
  check('reset: wrong code', r.error?.code === 'otp_expired');
  r = await f.auth.verifyOtp({ email: 'drv@test.local', token: code, type: 'recovery' });
  check('reset: right code opens a session', r.data.session && r.data.user.id === drv.id, r.error?.message);
  r = await f.auth.updateUser({ password: 'test-pass-3' });
  check('reset: new password saved', !r.error);
  r = await t.client().auth.verifyOtp({ email: 'drv@test.local', token: code, type: 'recovery' });
  check('reset: a code works once', Boolean(r.error));
  r = await f.auth.signOut({ scope: 'global' });
  check('reset: sign out everywhere', !r.error && await count('user_sessions', 'user_id = ?', [drv.id]) === 0);
  r = await drv.auth.signInWithPassword({ email: 'drv@test.local', password: 'test-pass-3' });
  check('reset: sign in with the new password', !r.error);
  // guessing codes
  await sql('INSERT INTO recovery_codes (user_id, code_hash, attempts, created_at, expires_at) VALUES (?, ?, 5, UTC_TIMESTAMP(6), UTC_TIMESTAMP(6) + INTERVAL 5 MINUTE)', [drv2.id, t.app.auth.codeHash(drv2.id, '123456')]);
  r = await t.client().auth.verifyOtp({ email: 'drv2@test.local', token: '123456', type: 'recovery' });
  check('reset: after 5 wrong tries even the right code is refused', Boolean(r.error));
  await sql('UPDATE recovery_codes SET attempts = 0, expires_at = UTC_TIMESTAMP(6) - INTERVAL 1 SECOND');
  r = await t.client().auth.verifyOtp({ email: 'drv2@test.local', token: '123456', type: 'recovery' });
  check('reset: an old code is refused', Boolean(r.error));

  // local sign out keeps the other device
  const a = t.client(), b = t.client();
  await a.auth.signInWithPassword({ email: 'drv2@test.local', password: 'test-pass-1' });
  await b.auth.signInWithPassword({ email: 'drv2@test.local', password: 'test-pass-1' });
  await a.auth.signOut({ scope: 'local' });
  check('logout: this device only', !(await b.auth.getUser()).error && !(await a.auth.getSession()).data.session);

  // password guessing
  let last;
  for (let i = 0; i < 11; i += 1) last = await t.client().auth.signInWithPassword({ email: 'emp2@test.local', password: `bad-${i}xx` });
  check('login: guessing is stopped after 10 tries', last.error?.status === 429);
  // forged tokens
  const [h, p] = (await tokenOf(emp)).split('.');
  const forged = JSON.parse(Buffer.from(p, 'base64url')); forged.sub = adm.id;
  const bad = [`${h}.${Buffer.from(JSON.stringify(forged)).toString('base64url')}.${(await tokenOf(emp)).split('.')[2]}`,
    `${Buffer.from('{"alg":"none"}').toString('base64url')}.${Buffer.from(JSON.stringify(forged)).toString('base64url')}.`, 'x.y.z', 'junk'];
  for (const token of bad) check('token: a forged one is refused', (await raw('/api/rest/v1/profiles?select=*', { headers: { authorization: `Bearer ${token}` } })).status === 401);
}

// ================= data requests as the pages send them
{
  const j = (title, extra = {}) => ({ employer_id: emp.id, title, location: 'Kolar', description: 'd', status: 'draft', ...extra });
  let r = await emp.from('jobs').insert([j('A, "one"', { vacancies: 5, perks: ['Food', 'ಕನ್ನಡ ✓'] }), j('b two'), j('C (three)')]).select();
  check('data: several rows at once', r.data?.length === 3 && r.data[0].perks[1] === 'ಕನ್ನಡ ✓' && r.data[1].vacancies !== undefined, r.error?.message);
  const ids = r.data.map(x => x.id);
  check('data: times come back as ISO text', /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d+\+00:00$/.test(r.data[0].created_at) && !Number.isNaN(Date.parse(r.data[0].created_at)));
  check('data: dates come back as plain dates', /^\d{4}-\d\d-\d\d$/.test(r.data[0].posted_date));
  check('data: yes/no come back as true/false', r.data[0].night_shift === false);
  r = await emp.from('jobs').select('id,title').in('title', ['A, "one"', 'C (three)']).order('title');
  check('data: names with commas, quotes and brackets', r.data?.length === 2 && Object.keys(r.data[0]).length === 2, r.error?.message);
  r = await emp.from('jobs').select('title').order('title', { ascending: true }).range(1, 2);
  check('data: order ignores capitals; paging', r.data?.map(x => x.title).join('|') === 'b two|C (three)', r.data);
  r = await emp.from('jobs').select('*', { count: 'exact', head: true }).eq('status', 'draft');
  check('data: counting only', r.count === 3 && !r.data?.length, r);
  r = await emp.from('jobs').select('*').or(`title.eq."b two",vacancies.gte.5`);
  check('data: either-or filter', r.data?.length === 2, r.error?.message);
  r = await emp.from('jobs').select('*').eq('id', ids[0]).single();
  check('data: one row', r.data?.id === ids[0]);
  r = await emp.from('jobs').select('*').eq('id', crypto.randomUUID()).maybeSingle();
  check('data: maybe one row', r.data === null && !r.error);
  r = await emp.from('jobs').update({ title: 'new' }).in('id', ids).select().single();
  check('data: a refused "exactly one" answer changes nothing', r.error?.code === 'PGRST116' && await count('jobs', "title = 'new'") === 0);
  r = await emp.from('jobs').select('*').eq('id', 'not-an-id');
  check('data: bad id is a clean error', r.error?.code === '22P02');
  r = await emp.from('jobs').select('*').eq("id` = '' OR 1=1 -- ", 'x');
  check('data: column names cannot carry SQL', r.error?.code === '42703');
  r = await emp.from('jobs').select("id,(select encrypted_password from users limit 1)");
  check('data: select list cannot carry SQL', Boolean(r.error));
  r = await emp.from('jobs').select('*').eq('title', "x' OR '1'='1");
  check('data: values cannot carry SQL', r.data?.length === 0);
  for (const table of ['users', 'user_sessions', 'refresh_tokens', 'recovery_codes', 'server_secrets', 'stored_files', 'change_log', 'driverhub_settings', 'driverhub_payment_orders', '__proto__', 'constructor']) {
    r = await adm.from(table).select('*');
    check(`data: ${table} is never served, even to an admin`, r.error && !r.data, r);
  }
  r = await emp.from('jobs').update({ title: 'z' }).eq('id', ids[0]).select();
  check('data: updated_at moves on edit', r.data?.[0].updated_at > r.data?.[0].created_at);
  await rows('data: owner deletes a draft', emp.from('jobs').delete().eq('id', ids[2]).select(), 1);
  await rows('data: others cannot delete it', emp2.from('jobs').delete().eq('id', ids[1]).select(), 0);
  // profile saves use upsert
  r = await drv.from('driver_profiles').upsert({ user_id: drv.id, bio: 'hello' }, { onConflict: 'user_id' }).select().single();
  check('data: saving an existing profile keeps the other fields', r.data?.bio === 'hello' && r.data.years_experience === 7, r.error?.message);
  await refused('data: cannot save into somebody else\'s profile', drv2.from('driver_profiles').upsert({ user_id: drv.id, bio: 'x' }, { onConflict: 'user_id' }));
  r = await emp.from('companies').upsert({ user_id: emp.id, company_name: 'Emp Movers 2' }, { onConflict: 'user_id' }).select().single();
  check('data: company save keeps verification', r.data?.verified === true && r.data.status === 'active', r.error?.message);
  await ok('data: experience', drv.from('driver_experiences').insert({ driver_id: drv.id, company_name: 'X', role_title: 'Driver', duration_years: 1.5, start_date: '2020-01-01', end_date: null }));
  r = await drv.from('driver_experiences').select('*').eq('driver_id', drv.id);
  check('data: half years kept', r.data?.[0].duration_years === 1.5 && r.data[0].end_date === null);
}

// ================= callbacks and blogs
{
  const call = (p_name, p_phone, extra = {}) => visitor.rpc('request_driverhub_callback', { p_name, p_phone, p_message: '', p_page: '/', ...extra });
  await ok('callback: visitor asks', call('  Ravi   K ', '+91 98765-43210'));
  const row = await one('SELECT * FROM driverhub_callback_requests');
  check('callback: name and number cleaned', row.name === 'Ravi K' && row.phone === '+919876543210' && row.user_id === null);
  check('callback: admin told', await count('notifications', "user_id = ? AND link = '/admin/callbacks'", [adm.id]) === 1);
  let r = await call('', '9876543210');
  check('callback: name needed', r.error?.code === '22023' && r.error.message === 'Please enter your name.');
  await refused('callback: number checked', call('A', '12345'), 'valid 10-digit');
  await refused('callback: long message', call('A', '9876543211', { p_message: 'x'.repeat(501) }), '500 characters');
  await call('R', '09876543210'); await call('R', '919876543210');
  await refused('callback: fourth in an hour', call('R', '9876543210'), 'already have your request');
  await refused('callback: visitors cannot read them', visitor.from('driverhub_callback_requests').select('*'));
  await rows('callback: employers see none', emp.from('driverhub_callback_requests').select('*'), 0);
  await rows('callback: admin marks as contacted', adm.from('driverhub_callback_requests').update({ status: 'contacted', contacted_at: new Date().toISOString(), contacted_by: adm.id }).eq('id', row.id).select(), 1);
  await refused('callback: only the status can change', adm.from('driverhub_callback_requests').update({ name: 'x' }).eq('id', row.id));

  const blog = (slug, extra = {}) => ({ slug, name: 'N', title: 'T', content_html: '<p>x</p>', published_at: '2026-01-01T00:00:00Z', status: 'active', ...extra });
  await ok('blog: admin writes', adm.from('driverhub_blogs').insert([blog(' My-Post '.trim()), blog('hidden-post', { status: 'inactive' }), blog('later-post', { published_at: '2099-01-01T00:00:00Z' })]));
  r = await visitor.from('driverhub_blogs').select('*').order('published_at', { ascending: false });
  check('blog: visitors see only published posts', r.data?.length === 1 && r.data[0].slug === 'my-post', r.data);
  check('blog: writer recorded by the server', r.data?.[0].created_by === adm.id);
  r = await adm.from('driverhub_blogs').insert(blog('my-post'));
  check('blog: address already used', r.error?.code === '23505');
  r = await adm.from('driverhub_blogs').insert(blog('install-driver-hub-app-on-your-phone'));
  check('blog: built-in address refused', r.error?.code === '23514');
  await refused('blog: employers cannot write', emp.from('driverhub_blogs').insert(blog('emp-post')));
  await rows('blog: admin deletes', adm.from('driverhub_blogs').delete().eq('slug', 'hidden-post').select(), 1);
}

// ================= files
{
  const pdf = new Blob([Buffer.concat([Buffer.from('%PDF-1.4\n'), crypto.randomBytes(1200000)])], { type: 'application/pdf' });
  const path = `${drv.id}/licence_a b.pdf`;
  const docs = c => c.storage.from('driver-documents');
  let r = await docs(drv).upload(path, pdf, { contentType: 'application/pdf', upsert: false });
  check('files: driver uploads a document', r.data?.path === path, r.error?.message);
  check('files: same name again is refused', (await docs(drv).upload(path, pdf)).error);
  check('files: not into somebody else\'s folder', (await docs(drv2).upload(`${drv.id}/x.pdf`, pdf)).error);
  check('files: not by a visitor', (await docs(visitor).upload(`${drv.id}/x.pdf`, pdf)).error);
  check('files: no climbing out of the folder', (await as(drv, `/api/storage/v1/object/driver-documents/${drv.id}%2F..%2F${drv2.id}%2Fx.pdf`, { method: 'POST', body: 'x', headers: { 'content-type': 'application/pdf' } })).status === 400);
  check('files: over 5 MB is refused', (await docs(drv).upload(`${drv.id}/big.pdf`, new Blob([Buffer.alloc(5 * 1024 * 1024 + 1)], { type: 'application/pdf' }))).error);
  r = await docs(drv).createSignedUrl(path, 60);
  let file = await fetch(r.data.signedUrl);
  check('files: opens unchanged through a short link', file.status === 200 && Buffer.from(await file.arrayBuffer()).equals(Buffer.from(await pdf.arrayBuffer())) && file.headers.get('content-type') === 'application/pdf');
  check('files: the link opens only that file', (await fetch(r.data.signedUrl.replace('licence_', 'other_'))).status === 400);
  check('files: a session token is not a file link', (await raw(`/api/storage/v1/object/sign/driver-documents/${encodeURI(path)}?token=${await tokenOf(drv)}`)).status === 400);
  check('files: private bucket has no public address', (await raw(`/api/storage/v1/object/public/driver-documents/${encodeURI(path)}`)).status === 400);
  const link = c => docs(c).createSignedUrl(path, 60).then(x => !x.error);
  check('files: admin may open it', await link(adm));
  check('files: another driver may not', !await link(drv2));
  check('files: an employer without a link to the driver may not', !await link(emp));
  // application, but no plan
  const job = (await emp.from('jobs').insert({ employer_id: emp.id, title: 'Live', location: 'Kolar', description: 'd', status: 'active' }).select().single()).data;
  await ok('files: (driver applies)', drv.from('applications').insert({ job_id: job.id, driver_id: drv.id }));
  await drv.from('driver_documents').insert({ driver_id: drv.id, name: 'l', type: 'driving_license', file_url: path });
  check('files: an applicant\'s document needs an active plan', !await link(emp) && (await emp.from('driver_documents').select('*').eq('driver_id', drv.id)).data.length === 0);
  await sql("UPDATE employer_subscriptions SET status = 'active', expires_at = UTC_TIMESTAMP(6) + INTERVAL 1 DAY WHERE employer_id = ?", [emp.id]);
  check('files: with a plan it opens', await link(emp) && (await emp.from('driver_documents').select('*').eq('driver_id', drv.id)).data.length === 1);
  await docs(emp).remove([path]);
  check('files: the employer cannot delete it', await count('stored_files', 'path = ?', [path]) === 1);
  // harmful file
  await docs(drv).upload(`${drv.id}/page.html`, new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), { contentType: 'text/html' });
  file = await fetch((await docs(drv).createSignedUrl(`${drv.id}/page.html`, 60)).data.signedUrl);
  check('files: a web page is only ever downloaded, never run', file.headers.get('content-disposition') === 'attachment' && file.headers.get('content-type') === 'application/octet-stream' && file.headers.get('x-content-type-options') === 'nosniff');
  // blog photos
  const photos = c => c.storage.from('driverhub-blog-images');
  const png = new Blob([crypto.randomBytes(5000)], { type: 'image/png' });
  check('files: only admins add blog photos', (await photos(emp).upload('a.png', png)).error && !(await photos(adm).upload('a.png', png, { cacheControl: '31536000' })).error);
  check('files: blog photos must be photos', (await photos(adm).upload('b.pdf', pdf, { contentType: 'application/pdf' })).error);
  const pub = photos(adm).getPublicUrl('a.png').data.publicUrl;
  file = await fetch(pub);
  check('files: blog photo is public and kept by browsers', file.status === 200 && file.headers.get('cache-control') === 'public, max-age=31536000');
  check('files: unchanged photo is not sent again', (await fetch(pub, { headers: { 'if-none-match': file.headers.get('etag') } })).status === 304);
  r = await docs(drv).remove([path]);
  check('files: driver deletes the document', r.data?.length === 1 && await count('stored_files', 'path = ?', [path]) === 0);
  check('files: its contents are gone too', await count('stored_file_parts p', 'NOT EXISTS (SELECT 1 FROM stored_files f WHERE f.id = p.file_id)') === 0);
}

// ================= payments (pretend Razorpay on this computer)
{
  const buy = (c, plan) => as(c, '/api/functions/v1/create-payment-order', { method: 'POST', body: JSON.stringify({ plan_code: plan }) }).then(async r => ({ status: r.status, ...(await r.json()) }));
  const confirm = (c, body) => c.functions.invoke('verify-payment', { body });
  const sign = (o, p) => crypto.createHmac('sha256', t.razorpay.keySecret).update(`${o}|${p}`).digest('hex');
  const sub = () => one('SELECT * FROM employer_subscriptions WHERE employer_id = ?', [emp2.id]);
  check('pay: drivers cannot buy', (await buy(drv, 'jobs-3')).status === 403);
  check('pay: visitors cannot buy', (await raw('/api/functions/v1/create-payment-order', { method: 'POST', body: '{}' })).status === 401);
  check('pay: unknown plan', (await buy(emp2, 'constructor')).status === 400);
  const amounts = {};
  for (const plan of ['jobs-3', 'jobs-6', 'jobs-13', 'unlimited-quarterly']) amounts[plan] = (await buy(emp2, plan)).amount;
  check('pay: prices with 18% GST', JSON.stringify(amounts) === JSON.stringify({ 'jobs-3': 230000, 'jobs-6': 430600, 'jobs-13': 837700, 'unlimited-quarterly': 707900 }), amounts);
  check('pay: order and pending bill saved together', await count('billing_transactions', "status = 'Pending'") === 4 && await count('driverhub_payment_orders') === 4);
  const [o1, o2] = t.razorpayState.orders;
  const paid = (id, order, extra = {}) => { t.razorpayState.payments[id] = { id, order_id: order.id, amount: order.amount, currency: 'INR', status: 'captured', ...extra }; };
  let r = await confirm(emp2, { razorpay_order_id: o1.id, razorpay_payment_id: 'pay_a', razorpay_signature: 'f'.repeat(64) });
  check('pay: false signature refused', r.error && (await sub()).job_credits === 0);
  paid('pay_low', o1, { amount: 100 });
  r = await confirm(emp2, { razorpay_order_id: o1.id, razorpay_payment_id: 'pay_low', razorpay_signature: sign(o1.id, 'pay_low') });
  check('pay: wrong amount refused', r.error && (await sub()).job_credits === 0);
  paid('pay_wait', o1, { status: 'authorized' });
  r = await confirm(emp2, { razorpay_order_id: o1.id, razorpay_payment_id: 'pay_wait', razorpay_signature: sign(o1.id, 'pay_wait') });
  check('pay: not yet captured gives no plan', r.error?.context.status === 409 && (await sub()).job_credits === 0);
  paid('pay_ok', o1);
  const good = { razorpay_order_id: o1.id, razorpay_payment_id: 'pay_ok', razorpay_signature: sign(o1.id, 'pay_ok') };
  check('pay: another employer cannot use the order', (await confirm(emp, good)).error?.context.status === 404);
  // The page and Razorpay's own notice arrive at the same moment, several times.
  const event = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: t.razorpayState.payments.pay_ok } } });
  const hook = (body, signature) => raw('/api/functions/v1/razorpay-webhook', { method: 'POST', body, headers: { 'x-razorpay-signature': signature } });
  const hookSign = body => crypto.createHmac('sha256', t.razorpay.webhookSecret).update(body).digest('hex');
  check('pay: false notice refused', (await hook(event, 'a'.repeat(64))).status === 401);
  await Promise.all([confirm(emp2, good), confirm(emp2, good), hook(event, hookSign(event)), hook(event, hookSign(event))]);
  let s = await sub();
  check('pay: plan given exactly once', s.job_credits === 3 && s.status === 'active' && s.plan_name === '3 Job credits', s);
  check('pay: bill marked paid once', await count('billing_transactions', "status = 'Success'") === 1 && await count('notifications', "title = 'Hiring plan activated'") === 1);
  // Two different orders finishing together must add up.
  const o3 = t.razorpayState.orders[2];
  const notice = (id, order) => { paid(id, order); return JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: t.razorpayState.payments[id] } } }); };
  const e2 = notice('pay_2', o2), e3 = notice('pay_3', o3);
  const answers = await Promise.all([hook(e2, hookSign(e2)), hook(e3, hookSign(e3))]);
  s = await sub();
  check('pay: two orders at once add up (3 + 6 + 13)', s.job_credits === 22 && s.total_job_credits === 22 && answers.every(x => x.status === 200), s);
  const other = JSON.stringify({ event: 'payment.failed' });
  check('pay: other notices ignored', (await hook(other, hookSign(other))).status === 200);
  t.razorpay.keyId = '';
  check('pay: without keys the page says "not available yet"', (await buy(emp2, 'jobs-3')).status === 404);
  t.razorpay.keyId = 'rzp_test_local';
}

// ================= simultaneous clicks
{
  const fresh = await t.join('fresh@test.local', { role: 'employer', full_name: 'Fresh' });
  const post = c => c.from('jobs').insert({ employer_id: c.id, title: 'Same time', location: 'x', description: 'd', status: 'active' });
  let out = await Promise.all(Array.from({ length: 8 }, () => post(fresh)));
  check('together: 8 posts at once use only the 2 free ones', out.filter(r => !r.error).length === 2 && out.filter(r => r.error).every(r => r.error.message.includes('No free job posts')), out.map(r => r.error?.message));
  await sql('UPDATE employer_subscriptions SET job_credits = 3 WHERE employer_id = ?', [emp2.id]);
  await sql('UPDATE driverhub_free_job_posts SET free_posts_used = 2');
  out = await Promise.all(Array.from({ length: 8 }, () => post(emp2)));
  const s = await one('SELECT * FROM employer_subscriptions WHERE employer_id = ?', [emp2.id]);
  const used = await one('SELECT * FROM driverhub_free_job_posts WHERE employer_id = ?', [emp2.id]);
  check('together: 8 posts at once: 3 credits then 2 free posts', out.filter(r => !r.error).length === 5 && s.job_credits === 0 && used.free_posts_used === 2, { ok: out.filter(r => !r.error).length, credits: s.job_credits, used: used.free_posts_used });
  await sql('UPDATE employer_subscriptions SET db_unlock_credits = 5 WHERE employer_id = ?', [emp.id]);
  await Promise.all(Array.from({ length: 6 }, () => emp.from('candidate_unlocks').upsert({ employer_id: emp.id, driver_id: drv2.id }, { onConflict: 'employer_id,driver_id' })));
  check('together: 6 clicks on one driver cost 1 credit', (await one('SELECT db_unlock_credits AS n FROM employer_subscriptions WHERE employer_id = ?', [emp.id])).n === 4 && await count('candidate_unlocks', 'driver_id = ?', [drv2.id]) === 1);
  const job = (await one("SELECT id FROM jobs WHERE status = 'active' AND employer_id = ? LIMIT 1", [emp.id])).id;
  out = await Promise.all(Array.from({ length: 5 }, () => drv2.from('applications').insert({ job_id: job, driver_id: drv2.id })));
  check('together: 5 clicks on Apply make one application', out.filter(r => !r.error).length === 1 && out.filter(r => r.error?.code === '23505').length === 4, out.map(r => r.error));
  check('together: and one notification', await count('notifications', "user_id = ? AND title = 'New driver application'", [emp.id]) === 2);
}

// ================= live updates
{
  const ask = (c, since, tables, hold = 1) => (c === visitor ? raw(`/api/live/v1/changes?tables=${tables}&hold=${hold}${since === null ? '' : `&since=${since}`}`)
    : as(c, `/api/live/v1/changes?tables=${tables}&hold=${hold}${since === null ? '' : `&since=${since}`}`)).then(r => r.json());
  const all = 'jobs,applications,notifications,direct_messages,companies,profiles,employer_subscriptions,driver_profiles';
  let now = (await ask(drv, null, all)).last;
  const began = Date.now();
  const waiting = { drv: ask(drv, now, all), emp: ask(emp, now, all), drv2: ask(drv2, now, all), visitor: ask(visitor, now, all), adm: ask(adm, now, all) };
  await new Promise(r => setTimeout(r, 300));
  await emp.from('direct_messages').insert({ sender_id: emp.id, receiver_id: drv.id, text: 'hello' });
  const heard = await waiting.drv;
  check('live: the receiver hears of a message within a second', heard.tables.includes('direct_messages') && Date.now() - began < 1300, { heard, ms: Date.now() - began });
  check('live: so do the sender and the admin', (await waiting.emp).tables.includes('direct_messages') && (await waiting.adm).tables.includes('direct_messages'));
  check('live: nobody else is told', (await waiting.drv2).tables.length === 0 && (await waiting.visitor).tables.length === 0);
  now = (await ask(drv, null, all)).last;
  await adm.from('jobs').update({ vacancies: 9 }).eq('status', 'active').eq('employer_id', emp.id);
  check('live: visitors hear of public job changes', (await ask(visitor, now, 'jobs', 0)).tables.includes('jobs'));
  check('live: only the tables asked for', (await ask(visitor, now, 'companies', 0)).tables.length === 0);
  now = (await ask(drv, null, all)).last;
  await Promise.all(Array.from({ length: 20 }, (_, i) => drv.from('driver_profiles').update({ bio: `b${i}` }).eq('user_id', drv.id)));
  const seen = (await sql('SELECT id FROM change_log WHERE id > ? ORDER BY id', [now])).map(r => Number(r.id));
  check('live: 20 changes at once are numbered without gaps', seen.length === 20 && seen.every((id, i) => id === now + 1 + i), seen);
  check('live: after a long absence everything is refreshed', (await ask(drv, now + 100000, all, 0)).tables.length === all.split(',').length);
  await refused('live: (a refused change)', emp.from('jobs').update({ credit_consumed: true }).eq('employer_id', emp.id));
  check('live: a refused change is not announced', (await ask(adm, now + 20, 'jobs', 0)).tables.length === 0);
  // written by another server process
  now = (await ask(drv, null, all)).last;
  const slow = ask(drv, now, all);
  await sql('UPDATE change_counter SET value = value + 1'); await sql("INSERT INTO change_log VALUES (?, 'jobs', '*', UTC_TIMESTAMP(6))", [now + 1]);
  check('live: changes from a second server process arrive too', (await slow).tables.includes('jobs'));
}

// ================= the website itself
{
  const get = (p, h = {}) => raw(p, { redirect: 'manual', headers: h });
  let r = await get('/');
  check('site: home page', r.status === 200 && (await r.text()).includes('<div id="root"') && r.headers.get('cache-control') === 'no-cache');
  const html = await (await get('/')).text(), js = /\/assets\/[^"]+\.js/.exec(html)[0];
  r = await get(js, { 'accept-encoding': 'gzip' });
  check('site: scripts are kept for a year', r.status === 200 && r.headers.get('cache-control').includes('immutable') && r.headers.get('content-type').startsWith('text/javascript'));
  check('site: page addresses open directly', (await get('/employer/jobs/123/edit')).status === 200 && (await get('/jobs/')).status === 200);
  r = await get('/jobs?category=HMV');
  check('site: folder address keeps its search', r.status === 301 && r.headers.get('location') === '/jobs/?category=HMV');
  check('site: a missing script is "not found", not a page', (await get('/assets/old-12345678.js')).status === 404);
  check('site: install file for phones', (await get('/manifest.webmanifest')).headers.get('content-type') === 'application/manifest+json');
  check('site: blog posts have their own title', (await (await get('/blogs/install-driver-hub-app-on-your-phone/')).text()).includes('data-page-meta'));
  for (const p of ['/..%2f..%2fpackage.json', '/%2e%2e/server/index.js', '/.htaccess', '/..%5c..%5cpackage.json', '/%00']) {
    check(`site: ${p} gives nothing away`, !/"dependencies"|createApp|RewriteEngine/.test(await (await get(p)).text()));
  }
  check('site: //evil.example is not a way out', !(await get('//evil.example/%2e%2e')).headers.get('location')?.startsWith('//'));
  check('api: unknown address', (await get('/api/rest/v1/nothing')).status === 404 && (await get('/api/none')).status === 404);
  check('api: broken text', (await as(emp, '/api/rest/v1/jobs', { method: 'POST', body: '{bad' })).status === 400);
  check('api: too much text', (await as(emp, '/api/rest/v1/jobs', { method: 'POST', body: `"${'x'.repeat(3.2e6)}"` }).catch(() => ({ status: 413 }))).status === 413);
}

// ================= found by the review of 24 Dec 2026
{
  const post = (path, body) => raw(path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
  const evil = `x@${'.'.repeat(2500000)}@`;
  const began = Date.now();
  const answers = await Promise.all([post('/api/auth/v1/signup', { email: evil, password: 'test-pass-1' }), post('/api/auth/v1/recover', { email: evil }),
    post('/api/auth/v1/token?grant_type=password', { email: evil, password: 'x' }), post('/api/auth/v1/verify', { email: evil, token: '1', type: 'recovery' })]);
  check('review: giant emails are refused at once', answers.every(r => r.status === 400 || r.status === 403) && Date.now() - began < 2000, { s: answers.map(r => r.status), ms: Date.now() - began });
  check('review: and are not remembered', [...t.app.auth.failures.seen.keys()].every(k => k.length < 400));
  for (const bad of ['a@b', 'a@.com', 'a@b.', '@b.com', 'a b@c.com', 'a@@b.com']) check(`review: ${bad} is not an email`, (await post('/api/auth/v1/recover', { email: bad })).status === 400);

  const victim = await t.join('victim@test.local', { role: 'driver', full_name: 'V' });
  const tries = await Promise.all(Array.from({ length: 40 }, (_, i) => post('/api/auth/v1/token?grant_type=password', { email: 'victim@test.local', password: `wrong-${i}` })));
  check('review: 40 guesses at the same moment: only 10 are looked at', tries.filter(r => r.status === 400).length === 10 && tries.filter(r => r.status === 429).length === 30, tries.map(r => r.status).join());
  t.app.auth.failures.clear([...t.app.auth.failures.seen.keys()].find(k => k.endsWith('victim@test.local')));
  for (let i = 0; i < 12; i += 1) await t.client().auth.signInWithPassword({ email: 'victim@test.local', password: 'test-pass-1' });
  check('review: right passwords are never counted as guesses', !(await t.client().auth.signInWithPassword({ email: 'victim@test.local', password: 'test-pass-1' })).error);

  await Promise.all([victim.auth.updateUser({ password: 'test-pass-7' }), as(victim, '/api/auth/v1/user', { method: 'PUT', body: '{"data":{"note":"x"}}' })]);
  const saved = await one('SELECT * FROM users WHERE id = ?', [victim.id]);
  check('review: a password change is never undone by another change', !(await t.client().auth.signInWithPassword({ email: 'victim@test.local', password: 'test-pass-7' })).error && JSON.parse(saved.user_metadata).note === 'x');

  await sql('UPDATE users SET banned_until = UTC_TIMESTAMP(6) + INTERVAL 1 DAY WHERE id = ?', [victim.id]);
  await sql('INSERT INTO recovery_codes VALUES (?, ?, 0, UTC_TIMESTAMP(6), UTC_TIMESTAMP(6) + INTERVAL 5 MINUTE)', [victim.id, t.app.auth.codeHash(victim.id, '123456')]);
  check('review: a banned account cannot come back with a code', Boolean((await t.client().auth.verifyOtp({ email: 'victim@test.local', token: '123456', type: 'recovery' })).error) && (await victim.auth.getUser()).error?.status === 403);

  await sql("UPDATE companies SET verified = 1, status = 'active' WHERE user_id = ?", [emp.id]);
  const search = p_keyword => emp.rpc('search_driverhub_candidates', { p_keyword });
  const from = Date.now();
  const slow = await search(`${'%a'.repeat(200)}~`);
  check('review: hostile search text stays quick', !slow.error && slow.data.length === 0 && Date.now() - from < 1000, slow.error?.message ?? Date.now() - from);
  check('review: normal search still works', (await search('dRv')).data?.length >= 2 && (await search('d_v')).data?.length >= 2 && (await search('zzz')).data?.length === 0);
  for (const [text, pattern, yes] of [['abc', '%b%', 1], ['abc', 'a%c', 1], ['abc', 'a_c', 1], ['abc', 'a_', 0], ['', '%', 1], ['', '_', 0], ['aXbXc', '%x%c', 1], ['aab', '%ab', 1], ['ab', 'ab%%', 1], ['a.c', 'a.c', 1], ['abc', 'a.c', 0], ['ಕನ್ನಡ', '%ನ್ನ%', 1]]) {
    check(`review: "${text}" like "${pattern}"`, ilike(pattern)(text) === Boolean(yes));
  }
  t.app.ready = false;
  const starting = await as(emp, '/api/auth/v1/user').catch(() => null) ?? await raw('/api/auth/v1/user');
  check('review: while starting, people are told to wait, not signed out', starting.status === 503 && (await raw('/')).status === 200);
  t.app.ready = true;
}

await t.stop();
finish();
