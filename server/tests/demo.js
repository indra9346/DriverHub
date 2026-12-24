// A local copy of the whole site with made-up people, to click through:
//   node server/tests/demo.js   then open http://localhost:3100
// Accounts: admin@test.local, emp@test.local, drv@test.local (password: test-pass-1)
import { completePayment } from '../src/functions.js';
import { start } from './harness.js';

const t = await start({ database: 'driverhub_test_demo', port: 3100, options: { liveHoldSeconds: 20 } });
const must = async request => { const r = await request; if (r.error) throw r.error; return r.data; };
const adm = await t.joinAdmin();
const place = { city: 'Kolar', district: 'Kolar', state: 'Karnataka', pincode: '563101', location: 'Kolar, Karnataka - 563101' };
const emp = await t.join('emp@test.local', { role: 'employer', full_name: 'Test Employer', company_name: 'Kolar Movers', phone: '9000000001', ...place });
const drv = await t.join('drv@test.local', { role: 'driver', full_name: 'Test Driver', phone: '9100000001', driver_category: 'HMV', experience_years: 6, ...place });
const drv2 = await t.join('drv2@test.local', { role: 'driver', full_name: 'Second Driver', phone: '9100000002', driver_category: 'LMV', experience_years: 2, ...place });
await t.join('new@test.local', { role: 'employer', full_name: 'New Employer', company_name: 'Waiting Transport', phone: '9000000002', ...place });
await must(adm.from('companies').update({ verified: true }).eq('user_id', emp.id));
const order = '0e100000-0000-4000-8000-000000000001';
await t.app.db.tx(null, async c => {
  await c.insertRow('driverhub_payment_orders', { id: order, employer_id: emp.id, provider_order_id: 'order_demo', plan_code: 'jobs-3', plan_name: '3 Job credits', amount_paise: 230000, job_credits: 3, database_credits: 5, active_job_slots: 0, validity_days: 30 });
  await c.insertRow('billing_transactions', { id: order, employer_id: emp.id, plan_details: '3 Job credits', amount: 2300, status: 'Pending' });
});
await t.app.db.tx(null, c => completePayment(c, order, 'pay_demo'));
const job = await must(emp.from('jobs').insert({ employer_id: emp.id, company_name: 'Kolar Movers', title: 'Heavy Truck Driver', category: 'HMV', description: 'Drive between Kolar and Chennai.', status: 'active', vacancies: 2, perks: ['Food'], required_skills: ['Night driving'], ...place }).select().single());
const app = await must(drv.from('applications').insert({ job_id: job.id, driver_id: drv.id, cover_message: 'I can start next month.' }).select().single());
await must(emp.from('applications').update({ status: 'shortlisted' }).eq('id', app.id));
await must(emp.from('direct_messages').insert({ sender_id: emp.id, receiver_id: drv.id, job_id: job.id, text: 'Can you come for a trial drive?' }));
await must(emp.from('candidate_unlocks').insert({ employer_id: emp.id, driver_id: drv2.id }));
await must(emp.from('saved_searches').insert({ employer_id: emp.id, title: 'Kolar HMV', category: 'HMV', city: 'Kolar' }));
const path = `${drv.id}/licence.pdf`;
await must(drv.storage.from('driver-documents').upload(path, new Blob(['%PDF-1.4 sample'], { type: 'application/pdf' })));
await must(drv.from('driver_documents').insert({ driver_id: drv.id, name: 'licence.pdf', type: 'driving_license', file_url: path, file_size: '0.1 MB' }));
await must(drv.from('favorite_jobs').insert({ driver_id: drv.id, job_id: job.id }));
await must(adm.from('driverhub_blogs').insert({ slug: 'test-post', name: 'Test post', title: 'A test post', summary: 'Short text', content_html: '<h2>Hello</h2><p>Body</p>', published_at: '2026-12-01T00:00:00Z' }));
await must(t.client().rpc('request_driverhub_callback', { p_name: 'Visitor', p_phone: '9876543210', p_message: 'Call me', p_page: '/' }));
console.log(`Ready: http://localhost:3100  job=${job.id} employer=${emp.id}`);
