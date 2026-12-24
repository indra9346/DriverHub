// Every DriverHub table: columns, types and defaults as they are in the live
// database (read on 24 Dec 2026). The MySQL schema is generated from this file
// and the API converts values with it, so the two can never disagree.
import crypto from 'node:crypto';
import { ApiError } from './errors.js';
import { parseDate, parseTs, toIso } from './time.js';

export const ENUMS = {
  user_role: ['driver', 'employer', 'admin'],
  user_status: ['active', 'pending', 'blocked', 'suspended'],
  application_status: ['applied', 'under_review', 'shortlisted', 'interview', 'selected', 'rejected', 'withdrawn', 'viewed', 'contacted', 'hired'],
  job_status: ['draft', 'pending', 'active', 'closed', 'rejected'],
  document_type: ['resume', 'driving_license', 'aadhar', 'pan', 'experience_cert', 'police_verification', 'other'],
  verification_status: ['pending', 'verified', 'rejected']
};

const NOW = Symbol('now');
const TODAY = Symbol('today');
const UUID = Symbol('uuid');
const col = (type, opts = {}) => ({ type, ...opts });
const id = { ...col('uuid', { notNull: true, def: UUID }) };
const uuid = { ...col('uuid') };
const ref = { ...col('uuid', { notNull: true }) };
const text = def => col('text', { def });
const need = def => col('text', { notNull: true, def });
const int = def => col('int', { def });
const needInt = def => col('int', { notNull: true, def });
const bool = def => col('bool', { def });
const needBool = def => col('bool', { notNull: true, def });
const list = (def = []) => col('list', { def });
const ts = def => col('ts', { def });
const now = col('ts', { def: NOW });
const needNow = col('ts', { notNull: true, def: NOW });
const date = def => col('date', { def });
const real = def => col('real', { def });
const en = (name, def, notNull = false) => col('enum', { enum: ENUMS[name], def, notNull });
const key = (size, opts = {}) => col('key', { size, ...opts });

export const TABLES = {
  profiles: {
    columns: {
      id: ref, role: en('user_role', 'driver', true), full_name: text(), email: key(255), phone: text(), avatar_url: text(),
      location: text(), city: text('Bengaluru'), state: text('Karnataka'), status: en('user_status', 'active'),
      created_at: now, updated_at: now, district: text(), pincode: text(), latitude: real(), longitude: real()
    },
    unique: [['email']], index: [['role', 'status']],
    foreign: [['id', 'users', 'CASCADE']]
  },
  driver_profiles: {
    columns: {
      id, user_id: ref, driver_category: text('HMV'), years_experience: int(0), license_number: text(),
      license_type: text('Commercial Transport'), license_expiry: date(), skills: list(), preferred_location: text(),
      expected_salary: int(25000), availability: text('Immediate'), bio: text(), resume_url: text(), created_at: now, updated_at: now,
      experience_months: int(0), languages: list(['Kannada', 'Hindi', 'English']), vehicle_types: list(), current_role: text(),
      current_job_role: text(), previous_role: text(), education: text('10th/12th Pass + RTO Badge'), police_verified: bool(true),
      cv_attached: bool(true), unlock_count: int(15), latitude: real(), longitude: real(), district: text(), pincode: text(),
      months_experience: needInt(0), night_shift_willing: bool(), outstation_willing: bool()
    },
    unique: [['user_id']], foreign: [['user_id', 'profiles', 'CASCADE']]
  },
  driver_experiences: {
    columns: {
      id, driver_id: ref, company_name: need(), role_title: need(), vehicle_type: text(), duration_years: real(1), start_date: date(),
      end_date: date(), description: text(), created_at: now
    },
    foreign: [['driver_id', 'profiles', 'CASCADE']]
  },
  driver_documents: {
    columns: {
      id, driver_id: ref, name: need(), type: en('document_type', 'driving_license'), file_url: need(), file_size: text(),
      verification_status: en('verification_status', 'verified'), created_at: now, upload_date: now
    },
    index: [['verification_status', 'upload_date']], foreign: [['driver_id', 'driver_profiles', 'CASCADE']]
  },
  companies: {
    columns: {
      id, user_id: ref, company_name: need(), contact_person: text(), email: text(), phone: text(),
      industry: text('Logistics & Interstate Freight'), location: text(), city: text('Bengaluru'), state: text('Karnataka'),
      address: text(), website: text(), logo_url: text(), description: text(), verified: bool(false),
      status: en('user_status', 'active'), created_at: now, updated_at: now, district: text(), pincode: text(), gstin: text()
    },
    unique: [['user_id']], index: [['verified', 'status']], foreign: [['user_id', 'profiles', 'CASCADE']]
  },
  employer_subscriptions: {
    columns: {
      id, employer_id: ref, plan_name: need('No active hiring plan'), job_credits: needInt(0), db_unlock_credits: needInt(0),
      total_job_credits: needInt(0), total_db_unlock_credits: needInt(0), gstin: text(), gstin_verified: bool(false),
      billing_company_name: text(), billing_address: text(), status: text('expired'), expires_at: now, created_at: now,
      updated_at: now, active_job_slots: needInt(0)
    },
    unique: [['employer_id']], foreign: [['employer_id', 'profiles', 'CASCADE']]
  },
  billing_transactions: {
    columns: {
      id, employer_id: ref, plan_details: need(), applies_until: text(), amount: needInt(1651), status: need('Success'),
      invoice_id: text(), job_credits_added: int(0), db_credits_added: int(0), created_at: now
    },
    foreign: [['employer_id', 'profiles', 'CASCADE']]
  },
  saved_searches: {
    columns: {
      id, employer_id: ref, title: need(), category: text('HMV'), city: text('Bengaluru'), min_exp: int(2), must_have_skills: list(),
      match_count: int(0), created_at: now, state: text(), keyword: text(), vehicle_type: text(), active_in_days: int(15),
      district: text(), pincode: text(), radius_km: real()
    },
    foreign: [['employer_id', 'profiles', 'CASCADE']]
  },
  candidate_unlocks: {
    columns: { id, employer_id: ref, driver_id: ref, downloaded_excel: bool(false), unlocked_at: now },
    unique: [['employer_id', 'driver_id']],
    foreign: [['employer_id', 'profiles', 'CASCADE'], ['driver_id', 'profiles', 'CASCADE']]
  },
  jobs: {
    columns: {
      id, employer_id: ref, company_id: uuid, title: need(), category: need('HMV'), location: need(), city: text('Bengaluru'),
      state: text('Karnataka'), experience_required: text('2-5 Years'), experience_min_years: int(2), salary_min: int(20000),
      salary_max: int(30000), salary_type: text('monthly'), working_hours: text('Full-time, Day shift'),
      employment_type: text('Full-time'), description: need(), required_skills: list(), required_docs: list(), vacancies: int(1),
      status: en('job_status', 'pending'), posted_date: date(TODAY), created_at: now, updated_at: now, pay_type: text('Fixed + Incentive'),
      perks: list(), night_shift: bool(false), vehicle_type: text(), work_location_type: text('Work From Depot / Office'),
      joining_fee_required: bool(false), screening_questions: list(), expires_at: ts(), closed_at: ts(), credit_consumed: needBool(false),
      slot_consumed: needBool(false), entitlement_consumed_at: ts(), application_deadline: date(), district: text(), pincode: text(),
      company_name: text(''), company_logo: text(), posted_by: text(), route_type: text(), free_post_consumed: needBool(false)
    },
    index: [['status', 'expires_at']],
    foreign: [['employer_id', 'profiles', 'CASCADE'], ['company_id', 'companies', 'SET NULL']]
  },
  applications: {
    columns: {
      id, job_id: ref, driver_id: ref, cover_message: text(), resume_url: text(), status: en('application_status', 'applied'),
      applied_date: date(TODAY), updated_date: date(TODAY), employer_notes: text(), interview_date: text(), created_at: now,
      updated_at: now, interview_mode: text(), interview_location: text()
    },
    unique: [['job_id', 'driver_id']], index: [['status']],
    foreign: [['job_id', 'jobs', 'CASCADE'], ['driver_id', 'profiles', 'CASCADE']]
  },
  favorite_jobs: {
    columns: { id, driver_id: ref, job_id: ref, created_at: now },
    unique: [['driver_id', 'job_id']],
    foreign: [['driver_id', 'profiles', 'CASCADE'], ['job_id', 'jobs', 'CASCADE']]
  },
  direct_messages: {
    columns: {
      id, sender_id: ref, receiver_id: ref, job_id: uuid, text: need(), read: bool(false), created_at: now, sender_name: text(),
      sender_role: en('user_role'), receiver_name: text(), job_title: text()
    },
    index: [['sender_id', 'created_at'], ['receiver_id', 'created_at']],
    foreign: [['sender_id', 'profiles', 'CASCADE'], ['receiver_id', 'profiles', 'CASCADE'], ['job_id', 'jobs', 'SET NULL']]
  },
  notifications: {
    columns: { id, user_id: ref, title: need(), message: need(), type: text('system'), read: bool(false), link: text(), created_at: now },
    index: [['user_id', 'created_at']], foreign: [['user_id', 'profiles', 'CASCADE']]
  },
  admin_actions: {
    columns: { id, admin_id: ref, target_type: need(), target_id: ref, action: need(), reason: text(), created_at: now },
    foreign: [['admin_id', 'profiles', 'CASCADE']]
  },
  job_entitlement_events: {
    columns: { id, employer_id: ref, job_id: ref, entitlement_type: need(), created_at: needNow },
    checks: { entitlement_type: v => ['credit', 'slot', 'free'].includes(v) },
    foreign: [['employer_id', 'profiles', 'CASCADE'], ['job_id', 'jobs', 'CASCADE']]
  },
  driverhub_payment_orders: {
    columns: {
      id, employer_id: ref, provider_order_id: key(191, { notNull: true }), provider_payment_id: key(191), plan_code: need(),
      plan_name: need(), amount_paise: needInt(), job_credits: needInt(0), database_credits: needInt(0), active_job_slots: needInt(0),
      validity_days: needInt(), status: need('pending'), created_at: needNow, paid_at: ts()
    },
    checks: {
      plan_code: v => ['jobs-3', 'jobs-6', 'jobs-13', 'unlimited-quarterly'].includes(v),
      amount_paise: v => v > 0, job_credits: v => v >= 0, database_credits: v => v >= 0, active_job_slots: v => v >= 0,
      validity_days: v => v > 0, status: v => ['pending', 'paid', 'failed'].includes(v)
    },
    unique: [['provider_order_id'], ['provider_payment_id']], foreign: [['employer_id', 'profiles', 'CASCADE']]
  },
  driverhub_settings: {
    primary: 'key',
    columns: { key: key(100, { notNull: true }), value: need(), updated_at: needNow, updated_by: uuid },
    foreign: [['updated_by', 'profiles', 'SET NULL']]
  },
  driverhub_free_job_posts: {
    primary: 'employer_id',
    columns: { employer_id: ref, free_posts_limit: int(), free_posts_used: needInt(0), updated_at: needNow, updated_by: uuid },
    checks: { free_posts_limit: v => v === null || (v >= 0 && v <= 1000), free_posts_used: v => v >= 0 },
    foreign: [['employer_id', 'profiles', 'CASCADE'], ['updated_by', 'profiles', 'SET NULL']]
  },
  driverhub_blogs: {
    columns: {
      id, slug: key(120, { notNull: true }), name: need(), title: need(), category: need(''), summary: need(''), content_html: need(''),
      cover_url: need(''), cover_path: need(''), cover_alt: need(''), meta_title: need(''), meta_description: need(''),
      meta_keywords: need(''), status: need('active'), published_at: needNow, created_by: uuid, updated_by: uuid,
      created_at: needNow, updated_at: needNow
    },
    checks: {
      slug: v => /^[a-z0-9]+(-[a-z0-9]+)*$/.test(v) && v.length >= 3 && v.length <= 120 && ![
        'find-and-apply-for-driver-jobs', 'upload-driving-licence-and-documents', 'post-a-driver-job-as-an-employer',
        'install-driver-hub-app-on-your-phone'].includes(v),
      name: v => len(v.trim()) >= 1 && len(v.trim()) <= 160, title: v => len(v.trim()) >= 1 && len(v.trim()) <= 200,
      category: v => len(v) <= 60, summary: v => len(v) <= 320, content_html: v => len(v) <= 300000,
      cover_url: v => v === '' || /^https:\/\//.test(v) || /^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(v),
      cover_path: v => len(v) <= 300, cover_alt: v => len(v) <= 200, meta_title: v => len(v) <= 200,
      meta_description: v => len(v) <= 320, meta_keywords: v => len(v) <= 300, status: v => ['active', 'inactive'].includes(v)
    },
    unique: [['slug']], index: [['published_at']], foreign: [['created_by', 'users', 'SET NULL'], ['updated_by', 'users', 'SET NULL']]
  },
  driverhub_callback_requests: {
    columns: {
      id, name: need(), phone: key(20, { notNull: true }), message: need(''), page: need(''), user_id: uuid, status: need('new'),
      contacted_at: ts(), contacted_by: uuid, created_at: needNow
    },
    checks: {
      name: v => len(v) >= 1 && len(v) <= 80, phone: v => /^\+91[6-9]\d{9}$/.test(v), message: v => len(v) <= 500,
      page: v => len(v) <= 200, status: v => ['new', 'contacted'].includes(v)
    },
    index: [['phone', 'created_at'], ['created_at']], foreign: [['user_id', 'users', 'SET NULL'], ['contacted_by', 'users', 'SET NULL']]
  }
};

/** Length in characters, not UTF-16 units, as the database counts it. */
function len(value) { return [...value].length; }

for (const [name, table] of Object.entries(TABLES)) {
  table.name = name;
  table.primary ??= 'id';
}

const UUID_RE = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
export const isUuid = v => typeof v === 'string' && UUID_RE.test(v);
const invalid = (kind, value) =>
  new ApiError(400, '22P02', `invalid input syntax for type ${kind}: "${String(value).slice(0, 80)}"`);

/** A value from the API (JSON or URL text) to the form used on the server. */
export function coerce(column, value) {
  if (value === null || value === undefined) return null;
  switch (column.type) {
    case 'uuid': {
      if (!isUuid(value)) throw invalid('uuid', value);
      const hex = value.replace(/-/g, '').toLowerCase();
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
    }
    case 'int': {
      const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
      if (typeof n !== 'number' || !Number.isInteger(n)) throw invalid('integer', value);
      if (Math.abs(n) > 2147483647) throw new ApiError(400, '22003', 'integer out of range');
      return n;
    }
    case 'real': {
      const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
      if (typeof n !== 'number' || !Number.isFinite(n)) throw invalid('double precision', value);
      return n;
    }
    case 'bool':
      if (value === true || value === 1 || /^(t|true|yes|on|1)$/i.test(value)) return true;
      if (value === false || value === 0 || /^(f|false|no|off|0)$/i.test(value)) return false;
      throw invalid('boolean', value);
    case 'date': {
      const d = parseDate(value);
      if (!d) throw invalid('date', value);
      return d;
    }
    case 'ts': {
      const t = parseTs(value);
      if (!t) throw invalid('timestamp with time zone', value);
      return t;
    }
    case 'list':
      if (!Array.isArray(value)) throw new ApiError(400, '22P02', 'malformed array literal');
      return value.map(v => (v === null ? null : String(v)));
    case 'enum':
      if (!column.enum.includes(value)) throw invalid('enum', value);
      return value;
    default: {
      const s = typeof value === 'object' ? JSON.stringify(value) : String(value);
      if (s.includes('\u0000')) throw new ApiError(400, '22P05', 'unsupported Unicode escape sequence');
      return s;
    }
  }
}

/** Server form to a MySQL parameter. */
export const encode = (column, value) =>
  value === null || value === undefined ? null
    : column.type === 'list' ? JSON.stringify(value)
      : column.type === 'bool' ? (value ? 1 : 0) : value;

/** A MySQL row to the server form. */
export function decode(table, row) {
  if (!row) return row;
  const out = {};
  for (const [name, value] of Object.entries(row)) {
    const column = table.columns[name];
    out[name] = value === null || !column ? value
      : column.type === 'bool' ? Boolean(value)
        : column.type === 'list' ? (typeof value === 'string' ? JSON.parse(value) : value)
          : column.type === 'real' ? Number(value) : value;
  }
  return out;
}

/** Server form to the JSON the website receives. */
export function present(table, row) {
  const out = {};
  for (const [name, value] of Object.entries(row)) {
    out[name] = value !== null && table.columns[name]?.type === 'ts' ? toIso(value) : value;
  }
  return out;
}

export function withDefaults(table, given, at) {
  const row = {};
  for (const [name, column] of Object.entries(table.columns)) {
    if (given[name] !== undefined) row[name] = given[name];
    else if (column.def === NOW) row[name] = at;
    else if (column.def === TODAY) row[name] = at.slice(0, 10);
    else if (column.def === UUID) row[name] = crypto.randomUUID();
    else row[name] = Array.isArray(column.def) ? [...column.def] : column.def ?? null;
  }
  return row;
}

export function validate(table, row) {
  for (const [name, column] of Object.entries(table.columns)) {
    if (column.notNull && (row[name] === null || row[name] === undefined)) {
      throw new ApiError(400, '23502', `null value in column "${name}" of relation "${table.name}" violates not-null constraint`);
    }
    const check = table.checks?.[name];
    if (check && !check(row[name])) {
      throw new ApiError(400, '23514', `new row for relation "${table.name}" violates check constraint "${table.name}_${name}_check"`);
    }
  }
}
