// The project's business checks (supabase/tests/business_flows.sql), one for
// one, sent through the website's client library to the MySQL server.
import { completePayment } from '../src/functions.js';
import { check, finish, ok, refused, rows, start } from './harness.js';

const t = await start({ database: 'driverhub_test_flows' });
const { sql, one } = t;
const day = n => new Date(Date.now() + n * 86400000).toISOString();
const in29 = ts => new Date(`${ts.replace(' ', 'T').slice(0, 23)}Z`).getTime() > Date.now() + 29 * 86400000;
const told = async (user, where, ...args) => Boolean(await one(`SELECT 1 FROM notifications WHERE user_id = ? AND ${where} LIMIT 1`, [user, ...args]));
const sub = id => one('SELECT * FROM employer_subscriptions WHERE employer_id = ?', [id]);
const J = n => `${n}0000000-0000-4000-8000-00000000000${n}`;
const [J1, J2, J3, J4] = [1, 2, 3, 4].map(J);
const F = [0, 1, 2, 3, 4, 5].map(n => `f${n}000000-0000-4000-8000-00000000000${n}`);
const A1 = 'a1000000-0000-4000-8000-000000000001', A2 = 'a2000000-0000-4000-8000-000000000002', DOC = 'dd100000-0000-4000-8000-000000000001';

// ---- setup
const adm = await t.joinAdmin();
const e1 = await t.join('emp1@test.local', { role: 'employer', full_name: 'Emp One', company_name: 'One Logistics', phone: '9000000001', city: 'Bengaluru', state: 'Karnataka' });
const e2 = await t.join('emp2@test.local', { role: 'employer', full_name: 'Emp Two', company_name: 'Two Transport', phone: '9000000002' });
const d1 = await t.join('drv1@test.local', { role: 'driver', full_name: 'Driver One', phone: '9100000001', driver_category: 'HMV', experience_years: '5', city: 'Bengaluru', state: 'Karnataka', district: 'Bengaluru Urban', pincode: '560058', location: 'Peenya, Bengaluru Urban, Karnataka - 560058' });
const d2 = await t.join('drv2@test.local', { role: 'driver', full_name: 'Driver Two', phone: '9100000002', driver_category: 'LMV', experience_years: '1', city: 'Mysuru', state: 'Karnataka' });
const d3 = await t.join('drv3@test.local', { role: 'driver', full_name: 'Driver Three', phone: '9100000003', driver_category: 'HMV', experience_years: '8', city: 'Chennai', state: 'Tamil Nadu' });
const e3 = await t.join('emp3@test.local', { role: 'employer', full_name: 'Emp Three', company_name: 'Three Fleet' });
const e4 = await t.join('emp4@test.local', { role: ' EMPLOYER ', full_name: 'Emp Four', company_name: 'Four Fleet' });
const o1 = await t.join('other-app@test.local', { full_name: 'Other App User' });
const visitor = t.client();

for (const [name, e] of [['signup: employer keeps the employer role', e3], ['signup: employer role is read whatever its case', e4]]) {
  check(name, (await one('SELECT role FROM profiles WHERE id = ?', [e.id])).role === 'employer' && !await one('SELECT 1 FROM driver_profiles WHERE user_id = ?', [e.id]));
}
let clean = true;
for (const e of [e1, e2, e3, e4]) {
  const s = await sub(e.id), c = await one('SELECT * FROM companies WHERE user_id = ?', [e.id]);
  clean &&= s.job_credits === 0 && s.db_unlock_credits === 0 && s.active_job_slots === 0 && s.status === 'expired' && s.gstin === null && !s.gstin_verified && !c.verified && c.status === 'pending';
}
check('signup: no free plan, sample GSTIN or auto-verification for new employers', clean);
check('signup: an account without a DriverHub role gets no profile', !await one('SELECT 1 FROM profiles WHERE id = ?', [o1.id]));
await sql('DELETE FROM users WHERE id IN (?, ?, ?)', [e3.id, e4.id, o1.id]);
check('signup: deleting an account removes its rows', !await one('SELECT 1 FROM companies WHERE user_id = ?', [e3.id]));
check('signup: employer starts unverified + pending', (await one('SELECT verified, status FROM companies WHERE user_id = ?', [e1.id])).status === 'pending');
check('signup: employer starts with no active plan', (await sub(e1.id)).status === 'expired');
const p1 = await one('SELECT * FROM profiles WHERE id = ?', [d1.id]), dp1 = await one('SELECT * FROM driver_profiles WHERE user_id = ?', [d1.id]);
check('signup: district/PIN/location from the signup form are stored', p1.district === 'Bengaluru Urban' && p1.pincode === '560058' && p1.location.startsWith('Peenya') && dp1.district === 'Bengaluru Urban' && dp1.pincode === '560058');
check('signup: driver profile row created with metadata', dp1.driver_category === 'HMV' && dp1.years_experience === 5);

// ---- plans arrive only through the trusted payment completion function
const pay = (order, payment) => t.app.db.tx(null, c => completePayment(c, order, payment));
const order = (id, employer, provider, code, name, amount, jobs, dbs, slots, days) => t.app.db.tx(null, c => c.insertRow('driverhub_payment_orders', {
  id, employer_id: employer, provider_order_id: provider, plan_code: code, plan_name: name, amount_paise: amount, job_credits: jobs, database_credits: dbs, active_job_slots: slots, validity_days: days }));
const O1 = '0e100000-0000-4000-8000-000000000001', O2 = '0e100000-0000-4000-8000-000000000002', O3 = '0e200000-0000-4000-8000-000000000001';
await order(O1, e1.id, 'order_e1_jobs', 'jobs-3', '3 Job credits', 229982, 3, 0, 0, 30);
await order(O2, e1.id, 'order_e1_unl', 'unlimited-quarterly', 'DriverHub Unlimited', 707882, 0, 2, 1, 90);
await order(O3, e2.id, 'order_e2_jobs', 'jobs-3', '3 Job credits', 229982, 3, 0, 0, 30);
await t.app.db.tx(null, c => c.insertRow('billing_transactions', { id: O1, employer_id: e1.id, plan_details: '3 Job credits', amount: 2300, status: 'Pending' }));
await pay(O1, 'pay_1'); await pay(O2, 'pay_2'); await pay(O3, 'pay_3');
let s1 = await sub(e1.id);
check('payment: credits stack across two paid orders', s1.job_credits === 3 && s1.db_unlock_credits === 2 && s1.active_job_slots === 1 && s1.status === 'active');
check('payment: replay of the same payment is idempotent', await pay(O1, 'pay_1') && (await sub(e1.id)).job_credits === 3);
const bill = await one('SELECT * FROM billing_transactions WHERE id = ?', [O1]);
check('payment: pending billing row marked Success with invoice', bill.status === 'Success' && bill.invoice_id.startsWith('DH-'));
check('payment: second different payment id for a paid order is refused', await pay(O1, 'pay_other').then(() => false, e => e.message.includes('already completed')));

// ---- visitor
await ok('anon: can query public jobs', visitor.from('jobs').select('*'));
await ok('anon: can query company directory', visitor.from('companies').select('*'));
await ok('anon: can call public stats RPC', visitor.rpc('get_driverhub_public_stats'));
await rows('anon: cannot read any profile rows', visitor.from('profiles').select('*'), 0);
await refused('anon: cannot read payment orders', visitor.from('driverhub_payment_orders').select('*'));
await refused('anon: cannot search candidates', visitor.rpc('search_driverhub_candidates', {}));

// ---- admin verifies E1
await rows('admin: verify company E1', adm.from('companies').update({ verified: true }).eq('user_id', e1.id).select(), 1);
await rows('admin: can read every profile', adm.from('profiles').select('*'), (await sql('SELECT id FROM profiles')).length);
const c1 = await one('SELECT * FROM companies WHERE user_id = ?', [e1.id]);
check('admin verify: company becomes active so it is listed/searchable', c1.verified === 1 && c1.status === 'active');
check('admin verify: employer is notified', await told(e1.id, "LOWER(title) LIKE '%verified%'"));
await rows('anon: verified company E1 is in the public directory', visitor.from('companies').select('*').eq('user_id', e1.id).eq('verified', true).eq('status', 'active'), 1);
await rows('anon: unverified company E2 hidden from directory', visitor.from('companies').select('*').eq('user_id', e2.id), 0);

// ---- employer E1
await ok('employer: edit own company profile after verification', e1.from('companies').update({ company_name: 'One Logistics Pvt Ltd', description: 'Fleet', website: 'https://one.example' }).eq('user_id', e1.id));
await refused('employer: cannot unverify/suspend own company', e1.from('companies').update({ status: 'pending' }).eq('user_id', e1.id), 'administration');
await rows('employer: cannot edit another company', e1.from('companies').update({ description: 'x' }).eq('user_id', e2.id).select(), 0);
const job = (id, owner, title, extra = {}) => ({ id, employer_id: owner, company_name: 'One Logistics', title, category: 'HMV', location: 'Bengaluru, Karnataka', city: 'Bengaluru', state: 'Karnataka', description: 'x', ...extra });
await ok('employer: save a draft job without spending a credit', e1.from('jobs').insert(job(J4, e1.id, 'Draft driver', { status: 'draft', experience_min_years: 0, salary_min: 15000, salary_max: 18000 })));
await ok('employer: publish a job (verified company goes live)', e1.from('jobs').insert(job(J1, e1.id, 'HMV Truck Driver', { status: 'active', experience_min_years: 0, salary_min: 22000, salary_max: 30000 })));
await ok('employer: publish a second job', e1.from('jobs').insert(job(J3, e1.id, 'Expired deadline job', { category: 'LMV', status: 'active', experience_min_years: 1, application_deadline: day(-1) })));
const j1 = await one('SELECT * FROM jobs WHERE id = ?', [J1]);
check('employer publish: job live and keeps 0-year (fresher) requirement', j1.status === 'active' && j1.credit_consumed && j1.experience_min_years === 0 && in29(j1.expires_at));
check('employer publish: two credits consumed, draft free', (await sub(e1.id)).job_credits === 1);
check('employer publish: entitlement event recorded', (await sql('SELECT 1 FROM job_entitlement_events WHERE employer_id = ?', [e1.id])).length === 2);
await refused('employer: cannot extend job expiry for free', e1.from('jobs').update({ expires_at: day(1800) }).eq('id', J1), 'entitlement');
await refused('employer: cannot flip entitlement flags', e1.from('jobs').update({ credit_consumed: false }).eq('id', J1), 'entitlement');
await refused('employer: cannot self-reject a live job to get a credit back', e1.from('jobs').update({ status: 'rejected' }).eq('id', J3), 'cannot move');
await ok('employer: edit live job details', e1.from('jobs').update({ salary_max: 32000, description: 'Long-haul, updated' }).eq('id', J1));
await ok('employer: save a search with radius and "any time" activity', e1.from('saved_searches').insert({ employer_id: e1.id, title: 'Kolar 25km', category: '', city: '', district: 'Kolar', pincode: '563101', radius_km: 25, active_in_days: null, min_exp: 0 }));
await ok('employer: billing profile RPC', e1.rpc('update_driverhub_billing_profile', { p_gstin: '29ABCDE1234F1Z5', p_billing_company_name: 'One Logistics Pvt Ltd', p_billing_address: 'Peenya, Bengaluru' }));
await rows('employer: can read own hiring plan', e1.from('employer_subscriptions').select('*').eq('employer_id', e1.id), 1);
await rows('employer: can read own billing history', e1.from('billing_transactions').select('*').eq('employer_id', e1.id), 1);
await rows('employer: cannot top up own credits directly', e1.from('employer_subscriptions').update({ job_credits: 999 }).eq('employer_id', e1.id).select(), 0);
await refused('employer: cannot fake a billing transaction', e1.from('billing_transactions').insert({ employer_id: e1.id, plan_details: 'free', amount: 0, status: 'Success' }), 'only be changed by the server');
s1 = await sub(e1.id);
check('employer: credits unchanged by self-service tampering', s1.job_credits === 1 && s1.db_unlock_credits === 2);

// ---- employer E2 (unverified, paid)
await ok('unverified employer: submit job (goes to review)', e2.from('jobs').insert(job(J2, e2.id, 'Cab Driver', { category: 'LMV', status: 'active' })));
const j2 = () => one('SELECT * FROM jobs WHERE id = ?', [J2]);
check('unverified employer: job held as pending review', (await j2()).status === 'pending' && (await j2()).credit_consumed === 1);
await refused('unverified employer: cannot self-approve a pending job', e2.from('jobs').update({ status: 'active' }).eq('id', J2), 'waiting for DriverHub review');
await refused('unverified employer: cannot search the driver database', e2.rpc('search_driverhub_candidates', {}), 'verified');
await refused('unverified employer: cannot unlock a driver', e2.from('candidate_unlocks').insert({ employer_id: e2.id, driver_id: d1.id }));
await e2.from('jobs').update({ title: 'hijack' }).eq('id', J1);
check('employer: cannot edit a job they do not own', (await one('SELECT title FROM jobs WHERE id = ?', [J1])).title !== 'hijack');
check('unverified employer: job still pending after bypass attempt', (await j2()).status === 'pending');

// ---- drivers
await rows('driver: sees live jobs only (not pending/draft)', d1.from('jobs').select('*').neq('status', 'active'), 0);
const apply = (who, jobId, driver, extra = {}) => who.from('applications').insert({ job_id: jobId, driver_id: driver, status: 'applied', ...extra });
await ok('driver: apply to a live job', apply(d1, J1, d1.id, { id: A1, cover_message: 'Hi' }));
const dup = await refused('driver: duplicate application refused', apply(d1, J1, d1.id));
check('driver: duplicate application has the code the page looks for', dup.error?.code === '23505');
await refused('driver: cannot apply to a job under review', apply(d1, J2, d1.id));
await refused('driver: cannot apply after the application deadline', apply(d1, J3, d1.id), 'deadline');
await refused('driver: cannot apply on behalf of another driver', apply(d1, J1, d2.id));
await ok('driver: save a job', d1.from('favorite_jobs').insert({ driver_id: d1.id, job_id: J1 }));
await rows('driver: unsave a job', d1.from('favorite_jobs').delete().eq('driver_id', d1.id).eq('job_id', J1).select(), 1);
await ok('driver: update own driver profile', d1.from('driver_profiles').update({ expected_salary: 28000, skills: ['Night driving'], police_verified: true }).eq('user_id', d1.id));
await sql('UPDATE driver_profiles SET police_verified = 0 WHERE user_id = ?', [d1.id]);
await d1.from('driver_profiles').update({ police_verified: true }).eq('user_id', d1.id);
await rows('driver: cannot read other drivers profiles', d1.from('profiles').select('*').neq('id', d1.id), 0);
await d1.from('profiles').update({ role: 'admin' }).eq('id', d1.id);
check('driver: cannot change own role', (await one('SELECT role FROM profiles WHERE id = ?', [d1.id])).role === 'driver');
await ok('driver: upload document row', d1.from('driver_documents').insert({ id: DOC, driver_id: d1.id, name: 'dl.pdf', type: 'driving_license', file_url: `${d1.id}/dl.pdf`, verification_status: 'verified' }));
await refused('driver: cannot self-verify a document', d1.from('driver_documents').update({ verification_status: 'verified' }).eq('id', DOC), 'administrator');
await refused('driver: cannot search the candidate database', d1.rpc('search_driverhub_candidates', {}));
await rows('driver: cannot read any employer hiring plan', d1.from('employer_subscriptions').select('*'), 0);
const message = (who, from, to, extra = {}) => who.from('direct_messages').insert({ sender_id: from, sender_name: 'spoofed', sender_role: 'employer', receiver_id: to, receiver_name: 'y', text: 'hello', ...extra });
await refused('driver: cannot message an employer they never applied to', message(d1, d1.id, e2.id), 'Apply to an employer job');
await ok('driver: message the employer of a job they applied to', message(d1, d1.id, e1.id, { job_id: J1, text: 'When can I join?' }));
const dpNow = await one('SELECT * FROM driver_profiles WHERE user_id = ?', [d1.id]);
check('driver profile: police_verified not self-settable', !dpNow.police_verified && dpNow.expected_salary === 28000);
check('driver document: forced to pending review', (await one('SELECT * FROM driver_documents WHERE id = ?', [DOC])).verification_status === 'pending');
check('application: employer notified of new application', await told(e1.id, "type = 'new_application'"));
const m = await one('SELECT * FROM direct_messages WHERE sender_id = ?', [d1.id]);
check('message: sender role/name taken from the server, not the client', m.sender_role === 'driver' && m.sender_name === 'Driver One');
check('message: employer notified', await told(e1.id, "link = '/employer/messages'"));
await ok('driver2: apply (client sends status)', apply(d2, J1, d2.id, { id: A2, status: 'hired', employer_notes: 'self-written note' }));
const a2 = await one('SELECT * FROM applications WHERE id = ?', [A2]);
check('driver2: new application always starts as applied, no employer fields', a2.status === 'applied' && a2.employer_notes === null);

// ---- employer pipeline + database
await rows('employer: sees applications for own job', e1.from('applications').select('*').eq('job_id', J1), 2);
await rows('employer: can read applicant profile', e1.from('profiles').select('*').eq('id', d1.id), 1);
await rows('employer: cannot read a non-applicant profile directly', e1.from('profiles').select('*').eq('id', d3.id), 0);
const move = (who, id, values) => who.from('applications').update(values).eq('id', id);
await refused('employer: invalid jump applied -> hired refused', move(e1, A1, { status: 'hired' }), 'transition');
await ok('employer: shortlist applicant', move(e1, A1, { status: 'shortlisted', employer_notes: 'Good' }));
await ok('employer: schedule interview', move(e1, A1, { status: 'interview', interview_date: day(2), interview_mode: 'In-person', interview_location: 'Depot' }));
const search = args => e1.rpc('search_driverhub_candidates', args);
await ok('employer: search driver database', search({}));
let found = (await search({ p_user_id: d3.id })).data[0];
check('employer search: contacts hidden before unlock', found.phone === null && found.email === null && found.license_number === null);
found = (await search({ p_lat: 12.97, p_lng: 77.59, p_radius_km: 50 })).data;
check('employer search: radius filter (Bengaluru 50 km excludes Chennai)', !found.some(r => r.user_id === d3.id));
const unlock = (driver, extra = {}) => ({ employer_id: e1.id, driver_id: driver, ...extra });
await ok('employer: unlock driver 3', e1.from('candidate_unlocks').insert(unlock(d3.id)));
check('employer search: contacts revealed after unlock', (await search({ p_user_id: d3.id })).data[0].phone === '9100000003');
await ok('employer: re-unlock same driver via upsert is free', e1.from('candidate_unlocks').upsert(unlock(d3.id, { downloaded_excel: true }), { onConflict: 'employer_id,driver_id' }));
await ok('employer: unlock driver 2 (last credit)', e1.from('candidate_unlocks').insert(unlock(d2.id)));
await ok('employer: message an unlocked driver', message(e1, e1.id, d3.id, { text: 'Interested?' }));
check('unlock: exactly one credit per new driver', (await sub(e1.id)).db_unlock_credits === 0);
check('unlock: driver notified', await told(d3.id, "link = '/driver/profile'"));
check('application: driver notified of status change', await told(d1.id, "type = 'application_status'"));
await refused('employer: no credits left -> unlock refused', e1.from('candidate_unlocks').insert(unlock(d1.id)), 'credits');
await rows('employer2: cannot see E1 applications', e2.from('applications').select('*'), 0);
await rows('employer2: cannot move E1 applications', move(e2, A2, { status: 'rejected' }).select(), 0);

// ---- driver side of the pipeline
await refused('driver: cannot edit employer review fields', move(d1, A1, { interview_location: 'Home' }), 'employer review fields');
await rows('driver: mark own notification read', d1.from('notifications').update({ read: true }).eq('user_id', d1.id).select(), 2);
await refused('driver: cannot rewrite notification text', d1.from('notifications').update({ title: 'x' }).eq('user_id', d1.id));
await ok('driver: withdraw application', move(d1, A1, { status: 'withdrawn' }));
await refused('driver: cannot reopen a withdrawn application', move(d1, A1, { status: 'applied' }), 'withdraw');
check('withdrawal: employer is told the driver withdrew', await told(e1.id, "title = 'Application withdrawn'"));
check('withdrawal: driver is not notified about their own action', !await told(d1.id, "LOWER(message) LIKE '%withdrawn%'"));
check('notifications: interview status is written as a sentence', await told(d1.id, "message LIKE '%has an interview scheduled%'") && !await one("SELECT 1 FROM notifications WHERE message LIKE '% is now interview%'"));

// ---- admin moderation
const setJob = (who, id, status) => who.from('jobs').update({ status }).eq('id', id);
await ok('admin: approve pending job', setJob(adm, J2, 'active'));
await ok('admin: reject a paid job', setJob(adm, J3, 'rejected'));
await ok('admin: review document', adm.rpc('review_driverhub_document', { p_document_id: DOC, p_status: 'verified' }));
await rows('admin: block driver 3', adm.from('profiles').update({ status: 'blocked' }).eq('id', d3.id).select(), 1);
check('admin approve: employer notified', await told(e2.id, "link LIKE '/employer/jobs%'"));
check('admin reject: job credit refunded', (await sub(e1.id)).job_credits === 2);
check('admin review: document verified + driver notified', (await one('SELECT * FROM driver_documents WHERE id = ?', [DOC])).verification_status === 'verified' && await told(d1.id, "link = '/driver/documents'"));
await refused('driver: cannot call the admin document review', d2.rpc('review_driverhub_document', { p_document_id: DOC, p_status: 'rejected' }), 'Administrator');
await refused('blocked driver: cannot apply to jobs', apply(d3, J2, d3.id), 'active driver');
check('blocked driver: hidden from candidate search', !(await search({})).data.some(r => r.user_id === d3.id));

// ---- public stats
const stats = (await visitor.rpc('get_driverhub_public_stats')).data;
check('stats: verified employers = 1', stats.verifiedEmployers === 1);
check('stats: open vacancies only count live, in-deadline jobs (J1 + J2)', stats.activeVacancies === 2, stats);
check('stats: blocked driver excluded from driver count', stats.verifiedDrivers === 2, stats);
check('stats: self-written "hired" status does not count as a hire', stats.hires === 0);

// ---- free job posts
const e5 = await t.join('emp5@test.local', { role: 'employer', full_name: 'Emp Five', company_name: 'Five Movers', phone: '9000000005' });
const mine = async (who = e5, args = {}) => (await who.rpc('get_driverhub_free_job_posts', args)).data;
const setLimit = (who, limit, id = e5.id) => who.rpc('set_driverhub_free_job_posts', { p_employer_id: id, p_limit: limit });
check('free posts: platform number starts at 2', (await visitor.rpc('driverhub_default_free_job_posts')).data === 2);
await ok('free posts: visitors can read the platform number', visitor.rpc('driverhub_default_free_job_posts'));
await refused('free posts: visitors cannot read employer numbers', visitor.rpc('get_driverhub_free_job_posts', {}));
await refused('free posts: visitors cannot read the free posts table', visitor.from('driverhub_free_job_posts').select('*'));
let n = (await mine())[0];
check('free posts: new employer without a plan has 2 of 2 left', n.free_limit === 2 && n.used === 0 && n.remaining === 2 && n.custom_limit === null && n.default_limit === 2);
n = await mine(e5, { p_employer_id: e1.id });
check('free posts: asking for another employer returns only your own numbers', n.length === 1 && n[0].employer_id === e5.id);
await refused('free posts: employer cannot change own free posts', setLimit(e5, 50), 'Administrator');
await refused('free posts: employer cannot change the platform number', e5.rpc('set_driverhub_default_free_job_posts', { p_limit: 50 }), 'Administrator');
await refused('free posts: employer cannot write the free posts table', e5.from('driverhub_free_job_posts').insert({ employer_id: e5.id, free_posts_limit: 99 }));
await ok('free posts: employer without a plan submits a job', e5.from('jobs').insert(job(F[1], e5.id, 'Tempo Driver', { status: 'active' })));
await ok('free posts: saving a draft uses nothing', e5.from('jobs').insert(job(F[2], e5.id, 'Bus Driver', { status: 'draft' })));
n = (await mine())[0];
check('free posts: one used after one submitted job and one draft', n.used === 1 && n.remaining === 1);
await rows('free posts: employer cannot reset own used count', e5.from('driverhub_free_job_posts').update({ free_posts_used: 0 }).eq('employer_id', e5.id).select(), 0);
await refused('free posts: employer cannot mark a draft as already paid', e5.from('jobs').update({ free_post_consumed: true }).eq('id', F[2]), 'entitlement');
await ok('free posts: publishing the draft uses the second free post', setJob(e5, F[2], 'pending'));
n = (await mine())[0];
check('free posts: none left after two', n.used === 2 && n.remaining === 0);
await refused('free posts: a third job is refused with a plan message', e5.from('jobs').insert(job(F[3], e5.id, 'Cab Driver', { status: 'active' })), 'No free job posts are left');
await ok('free posts: a draft can still be saved when none are left', e5.from('jobs').insert(job(F[3], e5.id, 'Cab Driver', { status: 'draft' })));
const waiting = await sql('SELECT * FROM jobs WHERE id IN (?, ?)', [F[1], F[2]]);
check('free posts: unverified company jobs wait for review and record the free post', waiting.length === 2 && waiting.every(j => j.status === 'pending' && j.free_post_consumed && !j.credit_consumed && !j.slot_consumed && in29(j.expires_at)));
check('free posts: entitlement history records free posts', (await sql("SELECT 1 FROM job_entitlement_events WHERE employer_id = ? AND entitlement_type = 'free'", [e5.id])).length === 2);
await rows('free posts: a driver gets no free post numbers', d1.rpc('get_driverhub_free_job_posts', {}), 0);
await rows('free posts: admin sees every employer', adm.rpc('get_driverhub_free_job_posts', {}), 3);
n = await mine(adm, { p_employer_id: e5.id });
check('free posts: admin can look up one employer', n.length === 1 && n[0].used === 2);
await ok('free posts: admin rejects a job that used a free post', setJob(adm, F[1], 'rejected'));
const freeRow = () => one('SELECT * FROM driverhub_free_job_posts WHERE employer_id = ?', [e5.id]);
check('free posts: rejection gives the free post back', (await freeRow()).free_posts_used === 1 && !(await one('SELECT * FROM jobs WHERE id = ?', [F[1]])).free_post_consumed);
check('free posts: employer told the free post came back', await told(e5.id, "message LIKE '%Your free job post was returned.'"));
await ok('free posts: the returned free post can be used again', setJob(e5, F[3], 'pending'));
await refused('free posts: then none are left again', e5.from('jobs').insert(job(F[4], e5.id, 'Truck Driver', { status: 'active' })), 'free job posts');
check('free posts: admin gives this employer 5 (3 left)', (await setLimit(adm, 5)).data === 3);
await refused('free posts: a negative number is refused', setLimit(adm, -1), '0 to 1000');
await refused('free posts: more than 1000 is refused', adm.rpc('set_driverhub_default_free_job_posts', { p_limit: 1001 }), '0 to 1000');
await refused('free posts: only employer accounts get free posts', setLimit(adm, 3, d1.id), 'not found');
check('free posts: admin changes the platform number to 3', (await adm.rpc('set_driverhub_default_free_job_posts', { p_limit: 3 })).data === 3);
check('free posts: employer notified of the new number', await told(e5.id, "title = 'Free job posts updated' AND message = 'DriverHub set your free job posts to 5. 3 are left to use.'"));
check('free posts: admin changes are in the moderation log', (await sql("SELECT 1 FROM admin_actions WHERE action IN ('set_free_job_posts', 'set_default_free_job_posts')")).length === 2);
n = (await mine())[0];
check('free posts: own number wins over the platform number', n.custom_limit === 5 && n.default_limit === 3 && n.free_limit === 5 && n.used === 2 && n.remaining === 3);
await ok('free posts: posting works again after the admin raised the number', e5.from('jobs').insert(job(F[4], e5.id, 'Truck Driver', { status: 'active' })));
await ok('free posts: employer closes a job', setJob(e5, F[4], 'closed'));
await ok('free posts: re-opening a closed job uses another free post', setJob(e5, F[4], 'pending'));
n = (await mine())[0];
check('free posts: 4 of 5 used after re-opening', n.used === 4 && n.remaining === 1);
check('free posts: back to the platform number (3, none left)', (await setLimit(adm, null)).data === 0);
n = (await mine())[0];
check('free posts: platform number used again when the own number is removed', n.custom_limit === null && n.free_limit === 3 && n.remaining === 0);
await rows('free posts: admin verifies company E5', adm.from('companies').update({ verified: true }).eq('user_id', e5.id).select(), 1);
check('free posts: admin sets 5 again (1 left)', (await setLimit(adm, 5)).data === 1);
await ok('free posts: verified company posts a new job', e5.from('jobs').insert(job(F[5], e5.id, 'Personal Driver', { status: 'active' })));
const f5 = await one('SELECT * FROM jobs WHERE id = ?', [F[5]]);
check('free posts: verified company job is live at once', f5.status === 'active' && f5.free_post_consumed && in29(f5.expires_at));
check('free posts: all 5 used', (await freeRow()).free_posts_used === 5);

await t.stop();
finish();
