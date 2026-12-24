// DriverHub's business rules, carried over one to one from the database
// functions and triggers that were live on 24 Dec 2026. The old function name is
// noted above each rule; messages are word for word the same.
import { raise } from './errors.js';
import { addDays } from './time.js';

const changed = (a, b) => JSON.stringify(a ?? null) !== JSON.stringify(b ?? null);
const anyChanged = (row, old, names) => names.some(n => changed(row[n], old[n]));
const words = value => String(value).replace(/_/g, ' ');

// driverhub_default_free_job_posts
export async function defaultFreePosts(c) {
  const row = await c.one("SELECT value FROM driverhub_settings WHERE `key` = 'free_job_posts_per_employer'");
  return row && /^[0-9]{1,4}$/.test(row.value) ? Math.min(Number(row.value), 1000) : 2;
}

// ------------------------------------------------------------------ jobs
// enforce_driverhub_job_entitlement
async function jobEntitlement(c, job, old) {
  if (await c.isAdmin()) {
    if (old && old.status === 'pending' && job.status === 'active') {
      job.expires_at = addDays(c.now, 30);
      job.closed_at = null;
    } else if (old && old.status === 'active' && job.status !== 'active') {
      job.closed_at = c.now;
    }
    return;
  }
  const me = await c.me();
  if (c.uid !== job.employer_id || me?.role !== 'employer' || me.status !== 'active') {
    raise('Only the active employer who owns this listing may publish it');
  }

  if (old) {
    if (anyChanged(job, old, ['employer_id', 'id', 'credit_consumed', 'slot_consumed', 'free_post_consumed', 'expires_at', 'entitlement_consumed_at'])) {
      raise('Job owner, expiry and entitlement fields cannot be changed by the client');
    }
    const allowed = { draft: ['pending', 'active', 'closed'], pending: ['closed'], active: ['closed'], closed: ['pending', 'active'] };
    if (changed(job.status, old.status) && !allowed[old.status]?.includes(job.status)) {
      if (old.status === 'pending' && job.status === 'active') raise('This job is waiting for DriverHub review and goes live after approval');
      raise(`Employers cannot move a job from ${old.status} to ${job.status}`);
    }
    if (old.status === 'active' && job.status === 'closed') job.closed_at = c.now;
    if (job.status === old.status || !['active', 'pending'].includes(job.status)) return;
  } else {
    if (job.status === 'draft') {
      Object.assign(job, { credit_consumed: false, slot_consumed: false, free_post_consumed: false, expires_at: null, entitlement_consumed_at: null });
      return;
    }
    if (!['active', 'pending'].includes(job.status)) raise('A job must be saved as a draft or submitted with an entitlement');
  }

  // Publishing (new, draft -> live, or re-opening a closed job) spends one entitlement.
  const company = await c.one('SELECT verified, status FROM companies WHERE user_id = ?', [job.employer_id]);
  job.status = company?.verified && company.status === 'active' ? 'active' : 'pending';

  const plan = await c.find('employer_subscriptions', "employer_id = ? AND status = 'active' AND expires_at > ?", [job.employer_id, c.now], { lock: true });
  const spend = kind => Object.assign(job, {
    credit_consumed: kind === 'credit', slot_consumed: kind === 'slot', free_post_consumed: kind === 'free'
  });

  if (plan && plan.job_credits > 0) {
    await c.updateRow('employer_subscriptions', plan, { ...plan, job_credits: plan.job_credits - 1, updated_at: c.now });
    spend('credit');
  } else {
    let openJobs = 0;
    if (plan) {
      openJobs = Number((await c.one(
        "SELECT COUNT(*) AS n FROM jobs WHERE employer_id = ? AND status IN ('active', 'pending') AND id <> ? AND (expires_at IS NULL OR expires_at > ?)",
        [job.employer_id, job.id, c.now])).n);
    }
    if (plan && plan.active_job_slots > openJobs) {
      spend('slot');
    } else {
      // One row per employer, locked, so two quick submits cannot both use the last free post.
      await c.rows('INSERT IGNORE INTO driverhub_free_job_posts (employer_id, free_posts_used, updated_at) VALUES (?, 0, ?)', [job.employer_id, c.now]);
      const free = await c.find('driverhub_free_job_posts', 'employer_id = ?', [job.employer_id], { lock: true });
      const limit = free.free_posts_limit ?? await defaultFreePosts(c);
      if (free.free_posts_used >= limit) {
        if (plan) raise('No job credits, open hiring slots or free job posts are left. Recharge your plan to post more jobs.');
        raise('No free job posts are left on your account. Buy a hiring plan or contact DriverHub to post more jobs.');
      }
      await c.updateRow('driverhub_free_job_posts', free, { ...free, free_posts_used: free.free_posts_used + 1, updated_at: c.now });
      spend('free');
    }
  }
  job.expires_at = addDays(c.now, 30);
  job.closed_at = null;
  job.entitlement_consumed_at = c.now;
}

// refund_rejected_driverhub_job_credit
async function refundRejected(c, job, old) {
  if (job.status !== 'rejected' || old.status === 'rejected' || !await c.isAdmin()) return;
  if (old.credit_consumed) {
    const plan = await c.find('employer_subscriptions', 'employer_id = ?', [old.employer_id], { lock: true });
    if (plan) await c.updateRow('employer_subscriptions', plan, { ...plan, job_credits: plan.job_credits + 1, updated_at: c.now });
    job.credit_consumed = false;
  }
  if (old.free_post_consumed) {
    const free = await c.find('driverhub_free_job_posts', 'employer_id = ?', [old.employer_id], { lock: true });
    if (free) await c.updateRow('driverhub_free_job_posts', free, { ...free, free_posts_used: Math.max(free.free_posts_used - 1, 0), updated_at: c.now });
    job.free_post_consumed = false;
  }
}

// record_driverhub_job_entitlement
async function recordEntitlement(c, job, old) {
  if (!job.entitlement_consumed_at || (old && !changed(job.entitlement_consumed_at, old.entitlement_consumed_at))) return;
  await c.insertRow('job_entitlement_events', {
    employer_id: job.employer_id, job_id: job.id,
    entitlement_type: job.credit_consumed ? 'credit' : job.free_post_consumed ? 'free' : 'slot'
  });
}

// notify_driverhub_job_moderation
async function notifyModeration(c, job, old) {
  if (job.status === old.status || !await c.isAdmin() || c.uid === job.employer_id) return;
  const titles = { active: 'Job approved', rejected: 'Job not approved', closed: 'Job closed by DriverHub' };
  const texts = { active: 'is approved and live. Drivers can apply now', rejected: 'was not approved', closed: 'was closed by DriverHub' };
  const ending = job.status === 'rejected' && old.credit_consumed ? '. Your job credit was returned.'
    : job.status === 'rejected' && old.free_post_consumed ? '. Your free job post was returned.' : '.';
  await c.notify(job.employer_id, titles[job.status] || 'Job status updated',
    `"${job.title ?? 'Your job'}" ${texts[job.status] || `is now ${words(job.status)}`}${ending}`, 'system', '/employer/jobs');
}

// ------------------------------------------------------------------ companies
// protect_driverhub_company_verification
async function protectCompany(c, company, old) {
  const admin = await c.isAdmin();
  if (!old) {
    if (!admin) Object.assign(company, { verified: false, status: 'pending' });
    return;
  }
  if (!admin) {
    if (anyChanged(company, old, ['verified', 'status'])) raise('Only DriverHub administration can verify or suspend a company');
    return;
  }
  // The admin page changes only "verified": keep the listing status in step.
  if (company.verified && !old.verified && company.status === 'pending') company.status = 'active';
  else if (!company.verified && old.verified && company.status === 'active') company.status = 'pending';
}

// notify_driverhub_company_verification
async function notifyCompany(c, company, old) {
  if (!changed(company.verified, old.verified)) return;
  const name = company.company_name ?? 'Your company';
  await c.notify(company.user_id,
    company.verified ? 'Company verified' : 'Company verification removed',
    company.verified
      ? `${name} is verified. Your jobs can go live and you can search the driver database.`
      : `${name} is no longer verified. New jobs will wait for review.`,
    'system', '/employer/company');
}

// ------------------------------------------------------------------ profiles
// protect_profile_role (any admin, whatever their status, as in the old rule)
async function protectRole(c, profile, old) {
  if ((await c.me())?.role !== 'admin') Object.assign(profile, { role: old.role, status: old.status });
}

// guard_driverhub_verified_driver_fields
async function guardDriverFields(c, driver, old) {
  if (!await c.isAdmin()) Object.assign(driver, { police_verified: old.police_verified, unlock_count: old.unlock_count });
}

// guard_driverhub_document_verification
async function guardDocument(c, doc, old) {
  if (await c.isAdmin()) return;
  if (!old) {
    if (c.uid !== doc.driver_id) raise('Drivers may only upload their own documents');
    doc.verification_status = 'pending';
    return;
  }
  if (anyChanged(doc, old, ['id', 'driver_id', 'file_url', 'verification_status'])) {
    raise('Only an administrator may change document verification or identity');
  }
}

// ------------------------------------------------------------------ applications
// guard_driverhub_application_insert
async function guardApplication(c, app) {
  if (await c.isAdmin()) return;
  const me = await c.me();
  if (c.uid !== app.driver_id || me?.role !== 'driver' || me.status !== 'active') raise('Only an active driver account can apply to jobs');
  const job = await c.find('jobs', 'id = ?', [app.job_id]);
  if (!job || job.status !== 'active' || (job.expires_at && job.expires_at <= c.now)) raise('This job is no longer accepting applications');
  if (job.application_deadline && job.application_deadline < c.today) raise('The application deadline for this job has passed');
  Object.assign(app, {
    status: 'applied', employer_notes: null, interview_date: null, interview_mode: null, interview_location: null,
    applied_date: c.today, updated_date: c.today
  });
}

const EMPLOYER_MOVES = {
  applied: ['viewed', 'under_review', 'shortlisted', 'rejected'],
  viewed: ['under_review', 'shortlisted', 'contacted', 'interview', 'rejected'],
  under_review: ['shortlisted', 'contacted', 'interview', 'rejected'],
  shortlisted: ['contacted', 'interview', 'selected', 'hired', 'rejected'],
  contacted: ['interview', 'selected', 'hired', 'rejected'],
  interview: ['selected', 'hired', 'rejected'],
  selected: ['hired', 'rejected']
};

// enforce_driverhub_application_update
async function updateApplication(c, app, old) {
  if (anyChanged(app, old, ['id', 'job_id', 'driver_id'])) raise('Application owner and job cannot be changed');
  const admin = await c.isAdmin();
  if (c.uid === old.driver_id && !admin) {
    if (app.status !== old.status && (app.status !== 'withdrawn' || ['hired', 'rejected', 'withdrawn'].includes(old.status))) {
      raise('Drivers may only withdraw their own active application');
    }
    if (anyChanged(app, old, ['employer_notes', 'interview_date', 'interview_mode', 'interview_location'])) {
      raise('Drivers cannot edit employer review fields');
    }
  }
  if (!admin && (await c.me())?.role === 'employer') {
    if (!await c.exists('SELECT 1 FROM jobs WHERE id = ? AND employer_id = ?', [old.job_id, c.uid])) {
      raise('Employers may only update applications for their own jobs');
    }
    if (anyChanged(app, old, ['cover_message', 'resume_url', 'applied_date'])) raise('Employers cannot modify driver-submitted application content');
    if (app.status !== old.status && !EMPLOYER_MOVES[old.status]?.includes(app.status)) raise('Invalid application status transition');
  }
  app.updated_date = c.today;
}

const STATUS_TEXT = {
  viewed: 'was viewed by the employer', under_review: 'is under review', shortlisted: 'has been shortlisted',
  contacted: 'is moving ahead: the employer will contact you',
  interview: 'has an interview scheduled. See the date and place in My Applications',
  selected: 'was selected', hired: 'was successful: you are hired', rejected: 'was not selected this time', withdrawn: 'was withdrawn'
};

// notify_driverhub_marketplace_event (applications)
async function notifyApplication(c, app, old) {
  if (old && app.status === old.status) return;
  const job = await c.one('SELECT employer_id, title FROM jobs WHERE id = ?', [app.job_id]);
  if (!old) {
    await c.notify(job.employer_id, 'New driver application', `A driver applied for ${job.title ?? 'your job'}.`, 'new_application', '/employer/applications');
  } else if (app.status === 'withdrawn' && c.uid === app.driver_id) {
    await c.notify(job.employer_id, 'Application withdrawn', `A driver withdrew their application for ${job.title ?? 'your job'}.`, 'new_application', '/employer/applications');
  } else {
    await c.notify(app.driver_id, 'Application status updated',
      `Your application for ${job.title ?? 'a driver job'} ${STATUS_TEXT[app.status] || `is now ${words(app.status)}`}.`,
      'application_status', '/driver/applications');
  }
}

// ------------------------------------------------------------------ messages
// guard_driverhub_message_participants
async function guardMessage(c, msg) {
  if (!c.uid || c.uid !== msg.sender_id || msg.sender_id === msg.receiver_id) {
    raise('Messages must be sent by the signed-in account to another user');
  }
  const text = msg.text ?? '';
  if (!text.trim() || [...text].length > 3000) raise('Messages must contain 1 to 3000 characters');

  const person = userId => c.one("SELECT role, full_name FROM profiles WHERE id = ? AND status = 'active'", [userId]);
  const sender = await person(msg.sender_id);
  const receiver = await person(msg.receiver_id);
  const pair = `${sender?.role}>${receiver?.role}`;
  if (pair !== 'employer>driver' && pair !== 'driver>employer') raise('Messages are only supported between active drivers and employers');
  const fromEmployer = sender.role === 'employer';
  const applied = (driver, employer) => c.exists(
    'SELECT 1 FROM applications a JOIN jobs j ON j.id = a.job_id WHERE a.driver_id = ? AND j.employer_id = ?', [driver, employer]);

  let senderName = sender.full_name;
  if (fromEmployer) {
    const company = await c.one("SELECT company_name FROM companies WHERE user_id = ? AND verified = 1 AND status = 'active'", [msg.sender_id]);
    const known = company && (
      await c.exists('SELECT 1 FROM candidate_unlocks WHERE employer_id = ? AND driver_id = ?', [msg.sender_id, msg.receiver_id])
      || await applied(msg.receiver_id, msg.sender_id));
    if (!known) raise('Unlock the driver or review their application before messaging');
    senderName = company.company_name;
  } else if (!await applied(msg.sender_id, msg.receiver_id)
    && !await c.exists('SELECT 1 FROM direct_messages WHERE sender_id = ? AND receiver_id = ?', [msg.receiver_id, msg.sender_id])) {
    raise('Apply to an employer job or reply to an existing hiring conversation');
  }

  if (msg.job_id && !await c.exists('SELECT 1 FROM jobs WHERE id = ? AND employer_id = ?', [msg.job_id, fromEmployer ? msg.sender_id : msg.receiver_id])) {
    raise('The message job does not belong to this employer');
  }
  const companyName = async userId => (await c.one('SELECT company_name FROM companies WHERE user_id = ?', [userId]))?.company_name;
  if (!fromEmployer) senderName = await companyName(msg.sender_id) ?? senderName;
  Object.assign(msg, {
    sender_role: sender.role, sender_name: senderName ?? 'DriverHub user',
    receiver_name: await companyName(msg.receiver_id) ?? receiver.full_name ?? 'DriverHub user',
    text: text.trim(), read: false
  });
}

// guard_driverhub_message_update
async function guardMessageUpdate(c, msg, old) {
  const fixed = ['id', 'sender_id', 'sender_name', 'sender_role', 'receiver_id', 'receiver_name', 'job_id', 'job_title', 'text', 'created_at'];
  if (anyChanged(msg, old, fixed) || (old.read && !msg.read)) raise('Messages are immutable; recipients may only mark them read');
  if (!await c.isAdmin() && c.uid !== old.receiver_id) raise('Only the message recipient may mark it read');
}

// notify_driverhub_marketplace_event (direct_messages)
async function notifyMessage(c, msg) {
  const receiver = await c.one('SELECT role FROM profiles WHERE id = ?', [msg.receiver_id]);
  await c.notify(msg.receiver_id, `New message from ${msg.sender_name ?? 'DriverHub user'}`, [...msg.text].slice(0, 120).join(''), 'system',
    receiver?.role === 'employer' ? '/employer/messages' : '/driver/messages');
}

// guard_driverhub_notification_update
async function guardNotification(c, note, old) {
  if (await c.isAdmin()) return;
  if (anyChanged(note, old, ['id', 'user_id', 'title', 'message', 'type', 'link', 'created_at']) || (old.read && !note.read)) {
    raise('Users may only mark their own notifications as read');
  }
}

// ------------------------------------------------------------------ driver database unlocks
// consume_driverhub_database_credit, then guard_driverhub_candidate_unlock
async function unlockCandidate(c, unlock) {
  if (await c.isAdmin()) return;
  if (!c.uid || c.uid !== unlock.employer_id) raise('Only the employer may unlock driver contact details');
  // Locked before looking: two clicks at once must not both pay for one driver.
  const plan = await c.find('employer_subscriptions', 'employer_id = ?', [unlock.employer_id], { lock: true });
  if (!await c.exists('SELECT 1 FROM candidate_unlocks WHERE employer_id = ? AND driver_id = ?', [unlock.employer_id, unlock.driver_id])) {
    if (!plan || plan.status !== 'active' || !(plan.expires_at > c.now) || plan.db_unlock_credits <= 0) {
      raise('An active plan with database credits is required');
    }
    await c.updateRow('employer_subscriptions', plan, { ...plan, db_unlock_credits: plan.db_unlock_credits - 1, updated_at: c.now });
  }
  if (unlock.driver_id === unlock.employer_id) raise('Only the employer may unlock another user profile');
  if (!await c.exists("SELECT 1 FROM profiles WHERE id = ? AND role = 'driver' AND status = 'active'", [unlock.driver_id])) {
    raise('Only active driver profiles can be unlocked');
  }
  if (!await c.exists("SELECT 1 FROM companies WHERE user_id = ? AND verified = 1 AND status = 'active'", [unlock.employer_id])) {
    raise('Company verification is required to unlock driver contacts');
  }
}

async function updateUnlock(c, unlock, old) {
  if (anyChanged(unlock, old, ['id', 'employer_id', 'driver_id']) || (old.downloaded_excel && !unlock.downloaded_excel)) {
    raise('Unlock identity is immutable; only the export marker may be updated');
  }
  if (!await c.isAdmin() && c.uid !== old.employer_id) raise('Only the unlocking employer may update this record');
}

// notify_driverhub_marketplace_event (candidate_unlocks)
async function notifyUnlock(c, unlock) {
  const company = await c.one('SELECT company_name FROM companies WHERE user_id = ?', [unlock.employer_id]);
  await c.notify(unlock.driver_id, 'An employer viewed your contact',
    `${company?.company_name ?? 'An employer'} unlocked your driver profile.`, 'application_status', '/driver/profile');
}

// ------------------------------------------------------------------ blogs
// driverhub_blogs_stamp
async function stampBlog(c, blog, old) {
  blog.slug = (blog.slug ?? '').trim().toLowerCase();
  blog.updated_at = c.now;
  blog.updated_by = c.uid;
  blog.created_at = old ? old.created_at : c.now;
  blog.created_by = old ? old.created_by : c.uid;
}

const touchUpdated = async (c, row) => { row.updated_at = c.now; };
// guard_driverhub_trusted_write
const serverOnly = async () => raise('This DriverHub record can only be changed by the server');

/** Rules per table, in the order the old triggers fired. */
export const RULES = {
  jobs: {
    beforeInsert: [jobEntitlement], beforeUpdate: [jobEntitlement, refundRejected, touchUpdated],
    afterInsert: [recordEntitlement], afterUpdate: [notifyModeration, recordEntitlement]
  },
  companies: { beforeInsert: [protectCompany], beforeUpdate: [protectCompany, touchUpdated], afterUpdate: [notifyCompany] },
  profiles: { beforeUpdate: [protectRole, touchUpdated] },
  driver_profiles: { beforeUpdate: [guardDriverFields, touchUpdated] },
  driver_documents: { beforeInsert: [guardDocument], beforeUpdate: [guardDocument] },
  applications: {
    beforeInsert: [guardApplication], beforeUpdate: [updateApplication], afterInsert: [notifyApplication], afterUpdate: [notifyApplication]
  },
  direct_messages: { beforeInsert: [guardMessage], beforeUpdate: [guardMessageUpdate], afterInsert: [notifyMessage] },
  notifications: { beforeInsert: [serverOnly], beforeUpdate: [guardNotification] },
  candidate_unlocks: { beforeInsert: [unlockCandidate], beforeUpdate: [updateUnlock], afterInsert: [notifyUnlock] },
  driverhub_blogs: { beforeInsert: [stampBlog], beforeUpdate: [stampBlog] },
  employer_subscriptions: { beforeInsert: [serverOnly] },
  billing_transactions: { beforeInsert: [serverOnly] },
  job_entitlement_events: { beforeInsert: [serverOnly] }
};

export async function run(c, table, phase, row, old = null) {
  for (const rule of RULES[table]?.[phase] || []) await rule(c, row, old);
}
