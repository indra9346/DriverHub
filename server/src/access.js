// Who may see and change which rows: the live row-level security policies.
// `read`, `update` and `remove` return an SQL condition; null means "no rows".
// `insert` and `keep` check a finished row (keep = the row after an update).
const NONE = null;
const ALL = { sql: '1 = 1', args: [] };
const own = column => async c => (await c.isAdmin() ? ALL : { sql: `t.\`${column}\` = ?`, args: [c.uid] });
const mine = column => async c => ({ sql: `t.\`${column}\` = ?`, args: [c.uid] });
const adminOnly = async c => (await c.isAdmin() ? ALL : NONE);
const keepOwn = column => async (c, row) => row[column] === c.uid || c.isAdmin();
const keepMine = column => async (c, row) => row[column] === c.uid;
const keepAdmin = c => c.isAdmin();
const never = async () => false;
const isEmployer = async c => (await c.me())?.role === 'employer';

const APPLIED = column =>
  `EXISTS (SELECT 1 FROM applications a JOIN jobs j ON j.id = a.job_id WHERE a.driver_id = t.\`${column}\` AND j.employer_id = ?)`;
const UNLOCKED = column => `EXISTS (SELECT 1 FROM candidate_unlocks u WHERE u.driver_id = t.\`${column}\` AND u.employer_id = ?)`;

/** driverhub_employer_has_active_plan */
export const hasActivePlan = c => c.exists(
  `SELECT 1 FROM employer_subscriptions s JOIN profiles p ON p.id = s.employer_id
    WHERE s.employer_id = ? AND s.status = 'active' AND s.expires_at > ? AND p.role = 'employer' AND p.status = 'active'`, [c.uid, c.now]);

const participants = async c => (await c.isAdmin() ? ALL : {
  sql: '(t.driver_id = ? OR EXISTS (SELECT 1 FROM jobs j WHERE j.id = t.job_id AND j.employer_id = ?))', args: [c.uid, c.uid]
});

export const ACCESS = {
  profiles: {
    read: async c => (await c.isAdmin() ? ALL : { sql: `(t.id = ? OR ${APPLIED('id')})`, args: [c.uid, c.uid] }),
    insert: async (c, row) => row.id === c.uid && ['driver', 'employer'].includes(row.role),
    update: own('id'), keep: keepOwn('id')
  },
  driver_profiles: {
    read: async c => (await c.isAdmin() ? ALL
      : { sql: `(t.user_id = ? OR ${APPLIED('user_id')} OR ${UNLOCKED('user_id')})`, args: [c.uid, c.uid, c.uid] }),
    insert: keepOwn('user_id'), update: own('user_id'), keep: keepOwn('user_id'), remove: own('user_id')
  },
  driver_experiences: {
    read: async c => (await c.isAdmin() ? ALL
      : { sql: `(t.driver_id = ? OR ${UNLOCKED('driver_id')} OR ${APPLIED('driver_id')})`, args: [c.uid, c.uid, c.uid] }),
    insert: keepMine('driver_id'), update: mine('driver_id'), keep: keepMine('driver_id'), remove: mine('driver_id')
  },
  driver_documents: {
    read: async c => {
      if (await c.isAdmin()) return ALL;
      if (!await hasActivePlan(c)) return { sql: 't.driver_id = ?', args: [c.uid] };
      return { sql: `(t.driver_id = ? OR ${APPLIED('driver_id')} OR ${UNLOCKED('driver_id')})`, args: [c.uid, c.uid, c.uid] };
    },
    insert: keepOwn('driver_id'), update: own('driver_id'), keep: keepOwn('driver_id'), remove: own('driver_id')
  },
  companies: {
    visitors: true,
    read: async c => (await c.isAdmin() ? ALL
      : c.uid ? { sql: '(t.verified = 1 OR t.user_id = ?)', args: [c.uid] } : { sql: 't.verified = 1', args: [] }),
    insert: async (c, row) => row.user_id === c.uid && isEmployer(c), update: own('user_id'), keep: keepOwn('user_id')
  },
  jobs: {
    visitors: true,
    read: async c => {
      if (await c.isAdmin()) return ALL;
      const live = "(t.status = 'active' AND (t.expires_at IS NULL OR t.expires_at > ?))";
      if (!c.uid) return { sql: live, args: [c.now] };
      return {
        sql: `(${live} OR t.employer_id = ? OR EXISTS (SELECT 1 FROM applications a WHERE a.job_id = t.id AND a.driver_id = ?))`,
        args: [c.now, c.uid, c.uid]
      };
    },
    insert: async (c, row) => row.employer_id === c.uid && isEmployer(c),
    update: own('employer_id'), keep: keepOwn('employer_id'), remove: own('employer_id')
  },
  applications: {
    read: participants, update: participants,
    keep: async (c, row) => row.driver_id === c.uid || await c.isAdmin()
      || c.exists('SELECT 1 FROM jobs WHERE id = ? AND employer_id = ?', [row.job_id, c.uid]),
    insert: async (c, row) => row.driver_id === c.uid
      && c.exists("SELECT 1 FROM jobs WHERE id = ? AND status = 'active' AND (expires_at IS NULL OR expires_at > ?)", [row.job_id, c.now])
  },
  favorite_jobs: {
    read: mine('driver_id'), insert: keepMine('driver_id'), update: mine('driver_id'), keep: keepMine('driver_id'), remove: mine('driver_id')
  },
  saved_searches: {
    read: own('employer_id'), insert: keepOwn('employer_id'), update: own('employer_id'), keep: keepOwn('employer_id'), remove: own('employer_id')
  },
  candidate_unlocks: {
    read: async c => (await c.isAdmin() ? ALL : { sql: '(t.employer_id = ? OR t.driver_id = ?)', args: [c.uid, c.uid] }),
    insert: async (c, row) => row.employer_id === c.uid && isEmployer(c), update: own('employer_id'), keep: keepOwn('employer_id')
  },
  direct_messages: {
    read: async c => (await c.isAdmin() ? ALL : { sql: '(t.sender_id = ? OR t.receiver_id = ?)', args: [c.uid, c.uid] }),
    insert: keepMine('sender_id'), update: mine('receiver_id'), keep: keepMine('receiver_id')
  },
  notifications: { read: own('user_id'), insert: never, update: own('user_id'), keep: keepOwn('user_id'), remove: own('user_id') },
  employer_subscriptions: { read: own('employer_id'), insert: never },
  billing_transactions: { read: own('employer_id'), insert: never },
  job_entitlement_events: { read: own('employer_id'), insert: never },
  driverhub_free_job_posts: { read: own('employer_id'), readOnly: true },
  admin_actions: { read: adminOnly, insert: async (c, row) => row.admin_id === c.uid && c.isAdmin() },
  driverhub_blogs: {
    visitors: true,
    read: async c => (await c.isAdmin() ? ALL : { sql: "(t.status = 'active' AND t.published_at <= ?)", args: [c.now] }),
    insert: keepAdmin, update: adminOnly, keep: keepAdmin, remove: adminOnly
  },
  driverhub_callback_requests: {
    read: adminOnly, update: adminOnly, keep: keepAdmin, noInsert: true, noDelete: true,
    updateColumns: ['status', 'contacted_at', 'contacted_by']
  }
  // driverhub_settings and driverhub_payment_orders are server-only: not listed, so never served.
};
