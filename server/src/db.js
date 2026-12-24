import mysql from 'mysql2/promise';
import { decode, encode, TABLES, validate, withDefaults } from './tables.js';
import { schemaStatements } from './schema.js';

const q = name => `\`${name}\``;

export function createPool(config) {
  const pool = mysql.createPool({
    host: config.host, port: config.port, user: config.user, password: config.password, database: config.database,
    connectionLimit: config.connectionLimit ?? 20, charset: 'utf8mb4', timezone: 'Z', dateStrings: true,
    supportBigNumbers: true, multipleStatements: false, enableKeepAlive: true
  });
  // The old database ran read-committed in UTC; the rules rely on both.
  pool.pool.on('connection', connection => {
    connection.query("SET time_zone = '+00:00', sql_mode = 'STRICT_TRANS_TABLES,NO_ZERO_DATE,NO_ZERO_IN_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION'");
    connection.query('SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED');
    // Hostinger closes connections that are quiet for 5 minutes; ours are kept and reused.
    connection.query('SET SESSION wait_timeout = 28800');
  });
  return pool;
}

export async function migrate(pool) {
  for (const statement of schemaStatements()) await pool.query(statement);
}

/** Who is asking, and small helpers bound to one connection. */
export class Ctx {
  constructor(conn, { uid = null, now }) {
    this.conn = conn;
    this.uid = uid;
    this.now = now;
    this.changes = new Map();
  }

  get today() { return this.now.slice(0, 10); }

  async rows(sql, args = []) { return (await this.conn.query(sql, args))[0]; }
  async one(sql, args = []) { return (await this.rows(sql, args))[0] ?? null; }
  async exists(sql, args = []) { return (await this.rows(`${sql} LIMIT 1`, args)).length > 0; }

  /** The caller's profile, read once per request. */
  async me() {
    if (this._me === undefined) {
      this._me = this.uid ? await this.one('SELECT id, role, status, full_name FROM profiles WHERE id = ?', [this.uid]) : null;
    }
    return this._me;
  }
  async isAdmin() { const me = await this.me(); return me?.role === 'admin' && me.status === 'active'; }

  async find(name, where, args, { lock = false } = {}) {
    return decode(TABLES[name], await this.one(`SELECT * FROM ${name} WHERE ${where} LIMIT 1${lock ? ' FOR UPDATE' : ''}`, args));
  }

  /** Plain insert (no rules): used by the rules themselves and by the API after they ran. */
  async insertRow(name, given) {
    const table = TABLES[name];
    const row = withDefaults(table, given, this.now);
    validate(table, row);
    const names = Object.keys(row);
    await this.conn.query(
      `INSERT INTO ${name} (${names.map(q).join(', ')}) VALUES (${names.map(() => '?').join(', ')})`,
      names.map(n => encode(table.columns[n], row[n])));
    await this.touch(name, row);
    return row;
  }

  /** Plain update of one row to `next`; writes only what changed. */
  async updateRow(name, old, next) {
    const table = TABLES[name];
    validate(table, next);
    const names = Object.keys(table.columns).filter(n => next[n] !== undefined && JSON.stringify(next[n]) !== JSON.stringify(old[n]));
    if (names.length) {
      await this.conn.query(
        `UPDATE ${name} SET ${names.map(n => `${q(n)} = ?`).join(', ')} WHERE ${q(table.primary)} = ?`,
        [...names.map(n => encode(table.columns[n], next[n])), old[table.primary]]);
      await this.touch(name, next, old);
    }
    return next;
  }

  notify(userId, title, message, type, link) {
    return this.insertRow('notifications', { user_id: userId, title, message, type, link });
  }

  /** Remember that a table changed, and who may know about it (administrators always may). */
  async touch(name, row, old = null) {
    let audience;
    switch (name) {
      case 'jobs': audience = row.status === 'active' || old?.status === 'active' ? '*' : [row.employer_id]; break;
      case 'companies': audience = row.verified || old?.verified ? '*' : [row.user_id]; break;
      case 'applications': {
        const job = await this.one('SELECT employer_id FROM jobs WHERE id = ?', [row.job_id]);
        audience = [row.driver_id, job?.employer_id]; break;
      }
      case 'candidate_unlocks': audience = [row.employer_id, row.driver_id]; break;
      case 'direct_messages': audience = [row.sender_id, row.receiver_id]; break;
      case 'notifications': audience = [row.user_id]; break;
      case 'profiles': audience = await this.driverAudience(row.id); break;
      case 'driver_profiles': audience = await this.driverAudience(row.user_id); break;
      case 'driver_documents':
      case 'driver_experiences': audience = await this.driverAudience(row.driver_id); break;
      case 'favorite_jobs': audience = [row.driver_id]; break;
      case 'saved_searches':
      case 'employer_subscriptions':
      case 'billing_transactions':
      case 'driverhub_free_job_posts': audience = [row.employer_id]; break;
      case 'driverhub_callback_requests': audience = []; break;
      default: return;
    }
    const known = this.changes.get(name);
    if (audience === '*' || known === '*') this.changes.set(name, '*');
    else this.changes.set(name, new Set([...(known || []), ...audience.filter(Boolean)]));
  }

  async driverAudience(driverId) {
    const rows = await this.rows(
      `SELECT j.employer_id AS id FROM applications a JOIN jobs j ON j.id = a.job_id WHERE a.driver_id = ?
       UNION SELECT employer_id FROM candidate_unlocks WHERE driver_id = ?`, [driverId, driverId]);
    return [driverId, ...rows.map(r => r.id)];
  }
}

const nowFrom = async conn => (await conn.query('SELECT UTC_TIMESTAMP(6) AS n'))[0][0].n;

export function createDb(pool, onChange = () => {}) {
  return {
    pool,
    /** Read-only work. */
    async read(uid, work) {
      const conn = await pool.getConnection();
      try {
        return await work(new Ctx(conn, { uid, now: await nowFrom(conn) }));
      } finally {
        conn.release();
      }
    },
    /** All or nothing. A deadlock (or a unique clash, when asked) is tried again. */
    async tx(uid, work, { retryDuplicates = false } = {}) {
      for (let attempt = 1; ; attempt += 1) {
        const conn = await pool.getConnection();
        try {
          await conn.beginTransaction();
          const ctx = new Ctx(conn, { uid, now: await nowFrom(conn) });
          const result = await work(ctx);
          let last = 0;
          // The counter row stays locked until commit, so readers can never see
          // change 8 before change 7 and miss one.
          for (const [table, audience] of ctx.changes) {
            const [done] = await conn.query('UPDATE change_counter SET value = LAST_INSERT_ID(value + 1) WHERE id = 1');
            last = Number(done.insertId);
            await conn.query('INSERT INTO change_log (id, table_name, audience, created_at) VALUES (?, ?, ?, ?)',
              [last, table, audience === '*' ? '*' : JSON.stringify([...audience]), ctx.now]);
          }
          await conn.commit();
          if (last) onChange(last);
          return result;
        } catch (error) {
          await conn.rollback().catch(() => {});
          const again = error.code === 'ER_LOCK_DEADLOCK' || error.code === 'ER_LOCK_WAIT_TIMEOUT'
            || (retryDuplicates && error.code === 'ER_DUP_ENTRY');
          if (!again || attempt >= 4) throw error;
        } finally {
          conn.release();
        }
        await new Promise(resolve => setTimeout(resolve, 20 * attempt + Math.random() * 30));
      }
    }
  };
}
