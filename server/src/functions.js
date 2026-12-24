// The database functions the website calls by name (rpc), and plan activation.
import { ApiError, denied, raise } from './errors.js';
import { defaultFreePosts } from './rules.js';
import { decode, isUuid, TABLES } from './tables.js';
import { addDays, toIso } from './time.js';

const uuidOrNull = v => {
  if (v === null || v === undefined) return null;
  if (!isUuid(v)) throw new ApiError(400, '22P02', `invalid input syntax for type uuid: "${String(v).slice(0, 80)}"`);
  return v.toLowerCase();
};
const intOrNull = v => {
  if (v === null || v === undefined) return null;
  if (!Number.isInteger(Number(v)) || v === '') throw new ApiError(400, '22P02', `invalid input syntax for type integer: "${String(v).slice(0, 80)}"`);
  return Number(v);
};
const realOrNull = v => {
  if (v === null || v === undefined) return null;
  if (!Number.isFinite(Number(v)) || v === '') throw new ApiError(400, '22P02', `invalid input syntax for type double precision: "${String(v).slice(0, 80)}"`);
  return Number(v);
};
const textOrNull = v => (v === null || v === undefined ? null : String(v));
const chars = s => [...s].length;
const needAdmin = async c => { if (!await c.isAdmin()) raise('Administrator access is required'); };

async function getFreePosts(c, { p_employer_id }) {
  const platform = await defaultFreePosts(c);
  const wanted = uuidOrNull(p_employer_id);
  const admin = await c.isAdmin();
  const only = admin ? wanted : c.uid;
  const rows = await c.rows(
    `SELECT p.id, f.free_posts_limit AS custom, COALESCE(f.free_posts_used, 0) AS used
       FROM profiles p LEFT JOIN driverhub_free_job_posts f ON f.employer_id = p.id
      WHERE p.role = 'employer'${only ? ' AND p.id = ?' : ''} ORDER BY p.created_at IS NULL, p.created_at DESC`, only ? [only] : []);
  return rows.map(r => ({
    employer_id: r.id, default_limit: platform, custom_limit: r.custom, free_limit: r.custom ?? platform, used: Number(r.used),
    remaining: Math.max((r.custom ?? platform) - Number(r.used), 0)
  }));
}

const checkLimit = limit => { if (limit < 0 || limit > 1000) raise('Free job posts must be a number from 0 to 1000'); };

async function setFreePosts(c, { p_employer_id, p_limit }) {
  await needAdmin(c);
  const limit = intOrNull(p_limit);
  if (limit !== null) checkLimit(limit);
  const employer = uuidOrNull(p_employer_id);
  if (!employer || !await c.exists("SELECT 1 FROM profiles WHERE id = ? AND role = 'employer'", [employer])) raise('This employer account was not found');
  await c.rows('INSERT IGNORE INTO driverhub_free_job_posts (employer_id, free_posts_used, updated_at) VALUES (?, 0, ?)', [employer, c.now]);
  const old = await c.find('driverhub_free_job_posts', 'employer_id = ?', [employer], { lock: true });
  await c.updateRow('driverhub_free_job_posts', old, { ...old, free_posts_limit: limit, updated_at: c.now, updated_by: c.uid });
  const applies = limit ?? await defaultFreePosts(c);
  const left = Math.max(applies - old.free_posts_used, 0);
  await c.insertRow('admin_actions', {
    admin_id: c.uid, target_type: 'employer', target_id: employer, action: 'set_free_job_posts',
    reason: limit === null ? `Free job posts: platform number (${applies})` : `Free job posts: ${limit}`
  });
  await c.notify(employer, 'Free job posts updated',
    `DriverHub set your free job posts to ${applies}. ${left === 0 ? 'None are left now.' : left === 1 ? '1 is left to use.' : `${left} are left to use.`}`,
    'system', '/employer/post-job');
  return left;
}

async function setDefaultFreePosts(c, { p_limit }) {
  await needAdmin(c);
  const limit = intOrNull(p_limit);
  if (limit === null) raise('Free job posts must be a number from 0 to 1000');
  checkLimit(limit);
  await c.rows(
    "INSERT INTO driverhub_settings (`key`, `value`, updated_at, updated_by) VALUES ('free_job_posts_per_employer', ?, ?, ?) " +
    'ON DUPLICATE KEY UPDATE `value` = VALUES(`value`), updated_at = VALUES(updated_at), updated_by = VALUES(updated_by)', [String(limit), c.now, c.uid]);
  await c.insertRow('admin_actions', {
    admin_id: c.uid, target_type: 'settings', target_id: c.uid, action: 'set_default_free_job_posts', reason: `Free job posts per employer: ${limit}`
  });
  return limit;
}

async function publicStats(c) {
  const n = async (sql, args) => Number((await c.one(sql, args)).n);
  const openings = await c.rows(
    `SELECT LOWER(TRIM(category)) AS category, SUM(GREATEST(COALESCE(vacancies, 1), 1)) AS n FROM jobs
      WHERE status = 'active' AND (expires_at IS NULL OR expires_at > ?) AND (application_deadline IS NULL OR application_deadline >= ?)
      GROUP BY LOWER(TRIM(category))`, [c.now, c.today]);
  return {
    verifiedDrivers: await n("SELECT COUNT(*) AS n FROM profiles p JOIN driver_profiles d ON d.user_id = p.id WHERE p.role = 'driver' AND p.status = 'active'"),
    verifiedEmployers: await n("SELECT COUNT(*) AS n FROM companies c JOIN profiles p ON p.id = c.user_id WHERE c.verified = 1 AND c.status = 'active' AND p.status = 'active'"),
    activeVacancies: openings.reduce((sum, r) => sum + Number(r.n), 0),
    hires: await n("SELECT COUNT(*) AS n FROM applications WHERE status = 'hired'"),
    vacanciesByCategory: Object.fromEntries(openings.filter(r => r.category).map(r => [r.category, Number(r.n)]))
  };
}

async function reviewDocument(c, { p_document_id, p_status }) {
  await needAdmin(c);
  if (!['verified', 'rejected'].includes(p_status)) raise('Invalid document review status');
  const doc = await c.find('driver_documents', 'id = ?', [uuidOrNull(p_document_id)], { lock: true });
  if (!doc) raise('Driver document was not found');
  if (doc.verification_status === p_status) return true;
  await c.updateRow('driver_documents', doc, { ...doc, verification_status: p_status });
  if (doc.type === 'police_verification') {
    const driver = await c.find('driver_profiles', 'user_id = ?', [doc.driver_id], { lock: true });
    if (driver) await c.updateRow('driver_profiles', driver, { ...driver, police_verified: p_status === 'verified', updated_at: c.now });
  }
  await c.notify(doc.driver_id, 'Document review complete',
    `Your ${doc.type.replace(/_/g, ' ')} document was ${p_status}.`, 'system', '/driver/documents');
  return true;
}

async function updateBilling(c, args) {
  if ((await c.me())?.role !== 'employer') raise('Only the signed-in employer may update billing details');
  const gstin = (textOrNull(args.p_gstin) ?? '').trim();
  const name = (textOrNull(args.p_billing_company_name) ?? '').trim();
  const address = (textOrNull(args.p_billing_address) ?? '').trim();
  if (chars(gstin) > 20 || chars(name) < 1 || chars(name) > 200 || chars(address) > 1000) raise('Billing profile details are invalid');
  const next = { gstin: gstin.toUpperCase(), billing_company_name: name, billing_address: address };
  await c.rows('SELECT id FROM profiles WHERE id = ? FOR UPDATE', [c.uid]);
  const old = await c.find('employer_subscriptions', 'employer_id = ?', [c.uid], { lock: true });
  if (!old) await c.insertRow('employer_subscriptions', { id: c.uid, employer_id: c.uid, ...next });
  else {
    await c.updateRow('employer_subscriptions', old, {
      ...old, ...next, gstin_verified: old.gstin === next.gstin ? old.gstin_verified : false, updated_at: c.now
    });
  }
  return true;
}

/** ILIKE '%text%', including % and _ as wildcards. */
const MAX_SEARCH = 500;
export const ilike = pattern => {
  const p = [...pattern.toLowerCase()];
  if (p.length > MAX_SEARCH) return () => false;
  return value => {
    if (value === null || value === undefined) return false;
    // Goes back only to the latest %, so even a hostile pattern stays quick.
    const text = [...String(value).toLowerCase()];
    let i = 0, j = 0, star = -1, mark = 0;
    while (i < text.length) {
      if (p[j] === '%') { star = j; mark = i; j += 1; }
      else if (j < p.length && (p[j] === '_' || p[j] === text[i])) { i += 1; j += 1; }
      else if (star >= 0) { mark += 1; i = mark; j = star + 1; }
      else return false;
    }
    while (p[j] === '%') j += 1;
    return j === p.length;
  };
};
const contains = text => ilike(`%${text}%`);
const first = (...values) => values.map(v => (v ?? '').trim()).find(Boolean) ?? '';
const rad = d => d * Math.PI / 180;

async function searchCandidates(c, args) {
  const me = await c.me();
  if (me?.role !== 'employer' || me.status !== 'active') raise('Only active employer accounts can search the candidate database');
  if (!await c.exists("SELECT 1 FROM employer_subscriptions WHERE employer_id = ? AND status = 'active' AND expires_at > ?", [c.uid, c.now])) {
    raise('An active employer hiring plan is required to search candidate profiles');
  }
  if (!await c.exists("SELECT 1 FROM companies WHERE user_id = ? AND verified = 1 AND status = 'active'", [c.uid])) {
    raise('Your company must be verified before searching driver contacts');
  }
  const t = Object.fromEntries(['keyword', 'category', 'city', 'district', 'state', 'pincode', 'skill', 'vehicle_type'].map(k => [k, textOrNull(args[`p_${k}`])]));
  const lat = realOrNull(args.p_lat), lng = realOrNull(args.p_lng), radius = realOrNull(args.p_radius_km);
  const days = intOrNull(args.p_active_in_days), userId = uuidOrNull(args.p_user_id);
  const located = lat !== null && lng !== null;

  const where = ["p.role = 'driver'", "p.status = 'active'", 'COALESCE(d.years_experience, 0) >= ?'];
  const params = [c.uid, Math.max(intOrNull(args.p_min_years) ?? 0, 0)];
  if (userId) { where.push('p.id = ?'); params.push(userId); }
  if (days !== null) { where.push('d.updated_at >= ?'); params.push(addDays(c.now, -Math.max(days, 1))); }
  const rows = await c.rows(
    `SELECT d.*, p.id AS p_id, p.full_name, p.phone, p.email, p.city AS p_city, p.district AS p_district, p.state AS p_state,
            p.pincode AS p_pincode, p.latitude AS p_lat, p.longitude AS p_lng, p.location AS p_location, u.id AS unlock_id
       FROM profiles p JOIN driver_profiles d ON d.user_id = p.id
       LEFT JOIN candidate_unlocks u ON u.driver_id = p.id AND u.employer_id = ?
      WHERE ${where.join(' AND ')}`, params);

  const like = Object.fromEntries(Object.entries(t).filter(([, v]) => v !== null).map(([k, v]) => [k, contains(v)]));
  const sameCategory = t.category !== null ? ilike(t.category) : null;
  const has = (value, ...parts) => parts.some(part => (value ?? '').toLowerCase().includes(part));

  const found = [];
  for (const raw of rows) {
    const d = decode(TABLES.driver_profiles, raw);
    const skills = d.skills ?? [], vehicles = d.vehicle_types ?? [];
    const district = first(raw.p_district, d.district), pincode = first(raw.p_pincode, d.pincode);
    const joined = [raw.full_name, d.driver_category, d.current_role, d.license_type, d.preferred_location, skills.join(' '), vehicles.join(' ')]
      .filter(v => v !== null && v !== undefined).join(' ');
    if (like.keyword && !like.keyword(joined)) continue;
    if (sameCategory && !(sameCategory(d.driver_category)
      || (t.category === 'HMV' && has(d.driver_category, 'truck', 'trailer', 'hmv'))
      || (t.category === 'LMV' && has(d.driver_category, 'cab', 'personal', 'tempo', 'lmv')))) continue;
    if (like.city && !like.city(raw.p_city ?? '')) continue;
    if (like.district && !like.district(district)) continue;
    if (like.state && !like.state(raw.p_state ?? '')) continue;
    if (t.pincode !== null && pincode !== t.pincode) continue;
    if (like.skill && !like.skill(skills.join(' '))) continue;
    if (like.vehicle_type && ![vehicles.join(' '), d.license_type ?? '', d.driver_category ?? ''].some(like.vehicle_type)) continue;

    const dLat = raw.p_lat ?? d.latitude, dLng = raw.p_lng ?? d.longitude;
    let distance = null;
    if (located && dLat !== null && dLng !== null) {
      const a = Math.sin(rad(dLat - lat) / 2) ** 2 + Math.cos(rad(lat)) * Math.cos(rad(dLat)) * Math.sin(rad(dLng - lng) / 2) ** 2;
      distance = Math.round(6371 * 2 * Math.asin(Math.sqrt(a)) * 10) / 10;
    }
    if (radius !== null && radius > 0 && (distance === null || distance > radius)) continue;
    const open = Boolean(raw.unlock_id);
    found.push({
      user_id: raw.p_id, full_name: raw.full_name, phone: open ? raw.phone : null, email: open ? raw.email : null, city: raw.p_city ?? '',
      district, state: raw.p_state ?? '', pincode, latitude: dLat, longitude: dLng, distance_km: distance, driver_category: d.driver_category,
      years_experience: d.years_experience ?? 0, months_experience: d.months_experience ?? 0,
      license_number: open ? d.license_number : null, license_type: d.license_type, license_expiry: open ? d.license_expiry : null,
      skills, languages: d.languages ?? [], vehicle_types: vehicles, current_role: d.current_role, education: d.education,
      preferred_location: first(raw.p_location) || d.preferred_location, expected_salary: d.expected_salary, availability: d.availability,
      cv_attached: d.cv_attached ?? false, police_verified: d.police_verified ?? false, last_active: d.updated_at, bio: d.bio,
      resume_url: open ? d.resume_url : null
    });
  }
  const near = r => (located && r.distance_km !== null ? r.distance_km : 999999);
  found.sort((a, b) => near(a) - near(b) || (b.last_active ?? '').localeCompare(a.last_active ?? ''));
  const limit = Math.min(Math.max(intOrNull(args.p_limit) ?? 100, 1), 250), offset = Math.max(intOrNull(args.p_offset) ?? 0, 0);
  return found.slice(offset, offset + limit).map(r => ({ ...r, last_active: r.last_active && toIso(r.last_active) }));
}

async function requestCallback(c, args) {
  const name = (textOrNull(args.p_name) ?? '').replace(/\s+/g, ' ').trim();
  let phone = (textOrNull(args.p_phone) ?? '').replace(/[\s().-]/g, '');
  const message = (textOrNull(args.p_message) ?? '').trim();
  if (chars(name) < 1 || chars(name) > 80) raise('Please enter your name.', '22023');
  phone = phone.replace(/^(\+91|0091|91(?=[0-9]{10}$)|0)/, '');
  if (!/^[6-9][0-9]{9}$/.test(phone)) raise('Please enter a valid 10-digit mobile number.', '22023');
  phone = `+91${phone}`;
  if (chars(message) > 500) raise('Please keep the message under 500 characters.', '22023');
  const since = addDays(c.now, -1 / 24);
  const recent = async (extra, ...params) =>
    Number((await c.one(`SELECT COUNT(*) AS n FROM driverhub_callback_requests WHERE created_at > ?${extra}`, [since, ...params])).n);
  if (await recent(' AND phone = ?', phone) >= 3 || await recent('') >= 100) raise('We already have your request. Our team will call you soon.');
  const row = await c.insertRow('driverhub_callback_requests', {
    name, phone, message, page: [...(textOrNull(args.p_page) ?? '')].slice(0, 200).join(''), user_id: c.uid
  });
  for (const admin of await c.rows("SELECT id FROM profiles WHERE role = 'admin' AND status = 'active'")) {
    await c.notify(admin.id, 'New call-back request', `${name} asked DriverHub to call them back.`, 'system', '/admin/callbacks');
  }
  return row.id;
}

/** name -> { run, write, visitors } */
export const FUNCTIONS = {
  driverhub_default_free_job_posts: { run: defaultFreePosts, visitors: true },
  get_driverhub_public_stats: { run: publicStats, visitors: true },
  request_driverhub_callback: { run: requestCallback, write: true, visitors: true },
  get_driverhub_free_job_posts: { run: getFreePosts },
  search_driverhub_candidates: { run: searchCandidates },
  set_driverhub_free_job_posts: { run: setFreePosts, write: true },
  set_driverhub_default_free_job_posts: { run: setDefaultFreePosts, write: true },
  review_driverhub_document: { run: reviewDocument, write: true },
  update_driverhub_billing_profile: { run: updateBilling, write: true }
};

export async function callFunction(db, uid, name, args) {
  const fn = Object.hasOwn(FUNCTIONS, name) ? FUNCTIONS[name] : null;
  if (!fn) throw new ApiError(404, 'PGRST202', `Could not find the function public.${name} in the schema cache`);
  if (!uid && !fn.visitors) throw denied({ uid }, `permission denied for function ${name}`);
  return fn.write ? db.tx(uid, c => fn.run(c, args)) : db.read(uid, c => fn.run(c, args));
}

/** complete_driverhub_payment: only the payment code calls this, never the website. */
export async function completePayment(c, orderId, paymentId) {
  const order = await c.find('driverhub_payment_orders', 'id = ?', [orderId], { lock: true });
  if (!order) raise('Payment order was not found');
  if (order.status === 'paid') {
    if (order.provider_payment_id === paymentId) return true;
    raise('Payment order is already completed');
  }
  if (order.status !== 'pending' || !String(paymentId ?? '').trim()) raise('Payment order is not payable');
  // Two orders of one employer finishing together must not overwrite each other.
  await c.rows('SELECT id FROM profiles WHERE id = ? FOR UPDATE', [order.employer_id]);
  const old = await c.find('employer_subscriptions', 'employer_id = ?', [order.employer_id], { lock: true });
  const running = Boolean(old && old.status === 'active' && old.expires_at > c.now);
  const expires = addDays(running ? old.expires_at : c.now, order.validity_days);
  const plus = (name, amount) => (running ? old[name] : 0) + amount;
  const next = {
    plan_name: order.plan_name, job_credits: plus('job_credits', order.job_credits),
    db_unlock_credits: plus('db_unlock_credits', order.database_credits), total_job_credits: plus('total_job_credits', order.job_credits),
    total_db_unlock_credits: plus('total_db_unlock_credits', order.database_credits),
    active_job_slots: Math.max(running ? old.active_job_slots : 0, order.active_job_slots), status: 'active', expires_at: expires, updated_at: c.now
  };
  if (old) await c.updateRow('employer_subscriptions', old, { ...old, ...next });
  else await c.insertRow('employer_subscriptions', { employer_id: order.employer_id, gstin: '', billing_company_name: '', billing_address: '', ...next });
  await c.updateRow('driverhub_payment_orders', order, { ...order, status: 'paid', provider_payment_id: paymentId, paid_at: c.now });
  const bill = await c.find('billing_transactions', 'id = ? AND employer_id = ?', [orderId, order.employer_id], { lock: true });
  if (bill) {
    await c.updateRow('billing_transactions', bill, {
      ...bill, status: 'Success', applies_until: toIso(expires), invoice_id: `DH-${orderId.replace(/-/g, '').slice(0, 12).toUpperCase()}`,
      job_credits_added: order.job_credits, db_credits_added: order.database_credits
    });
  }
  await c.notify(order.employer_id, 'Hiring plan activated', `${order.plan_name} is active.`, 'system', '/employer/billing');
  return true;
}
