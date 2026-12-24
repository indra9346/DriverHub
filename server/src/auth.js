// Accounts and sign-in: the same requests and answers the website already uses.
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { ApiError } from './errors.js';
import { isUuid } from './tables.js';
import { addSeconds, toDate, toIso } from './time.js';

const ACCESS_SECONDS = 3600;
const REUSE_SECONDS = 10;
const CODE_SECONDS = 15 * 60;
const CODE_ATTEMPTS = 5;
// Length first: no check below ever works on a very long text.
const MAX_EMAIL = 255;
function isEmail(address) {
  if (address.length > MAX_EMAIL || !/^[^\s@<>(),;:"\\[\]]+@[^\s@<>(),;:"\\[\]]+$/.test(address)) return false;
  const host = address.slice(address.indexOf('@') + 1), dot = host.lastIndexOf('.');
  return dot > 0 && dot < host.length - 1;
}

const authError = (status, code, message, extra) => Object.assign(new ApiError(status, code, message), { extra });
const sha = text => crypto.createHash('sha256').update(text).digest('hex');
const b64 = value => Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)).toString('base64url');
const cleanEmail = value => String(value ?? '').trim().toLowerCase();
const trimmed = v => (v === null || v === undefined ? '' : String(v).trim());

/** Counts events per key in a sliding window; used to slow down guessing. */
export class Limiter {
  constructor(max, seconds) { this.max = max; this.ms = seconds * 1000; this.seen = new Map(); this.cleaned = 0; }
  recent(key) { return (this.seen.get(key) || []).filter(t => t > Date.now() - this.ms); }
  blocked(key) { return this.recent(key).length >= this.max; }
  add(key) {
    if (this.seen.size > 1000 && Date.now() - this.cleaned > 60000) {
      this.cleaned = Date.now();
      for (const k of this.seen.keys()) if (!this.recent(k).length) this.seen.delete(k);
    }
    this.seen.set(key, [...this.recent(key), Date.now()]);
  }
  clear(key) { this.seen.delete(key); }
  /** Takes back the newest event. */
  undo(key) {
    const left = this.recent(key).slice(0, -1);
    if (left.length) this.seen.set(key, left); else this.seen.delete(key);
  }
}

export class Auth {
  constructor({ db, secret, mailer }) {
    Object.assign(this, { db, secret, mailer });
    this.failures = new Limiter(10, 300);
    this.accountFailures = new Limiter(50, 300);
    this.signups = new Limiter(60, 300);
    this.resetPerEmail = new Limiter(1, 60);
    this.resetPerIp = new Limiter(30, 3600);
    this.wrongCodes = new Limiter(50, 3600);
    // Compared when an email is unknown, so timing does not reveal who has an account.
    this.dummyHash = bcrypt.hashSync(crypto.randomUUID(), 10);
  }

  sign(payload) {
    const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}`;
    return `${body}.${crypto.createHmac('sha256', this.secret).update(body).digest('base64url')}`;
  }

  /** The payload of a valid token of the given kind, or null. */
  open(token, kind) {
    const parts = String(token ?? '').split('.');
    if (parts.length !== 3) return null;
    const expected = crypto.createHmac('sha256', this.secret).update(`${parts[0]}.${parts[1]}`).digest();
    const given = Buffer.from(parts[2], 'base64url');
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
    try {
      const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
      return payload.kind === kind && payload.exp > Date.now() / 1000 ? payload : null;
    } catch {
      return null;
    }
  }

  /** Who sent this data request. No token, or the public key, means a visitor. */
  identify(token, publicKey) {
    if (!token || token === publicKey) return null;
    const payload = this.open(token, 'access');
    if (!payload || !isUuid(payload.sub)) throw new ApiError(401, 'PGRST303', 'JWT expired');
    return payload;
  }

  userJson(user) {
    const meta = JSON.parse(user.user_metadata || '{}');
    const iso = v => (v ? toIso(v) : null);
    return {
      id: user.id, aud: 'authenticated', role: 'authenticated', email: user.email, email_confirmed_at: iso(user.email_confirmed_at),
      phone: '', confirmed_at: iso(user.email_confirmed_at), last_sign_in_at: iso(user.last_sign_in_at),
      app_metadata: { provider: 'email', providers: ['email'] }, user_metadata: meta,
      identities: [{
        identity_id: user.id, id: user.id, user_id: user.id, provider: 'email', email: user.email,
        identity_data: { sub: user.id, email: user.email, email_verified: true, phone_verified: false },
        last_sign_in_at: iso(user.last_sign_in_at), created_at: iso(user.created_at), updated_at: iso(user.updated_at)
      }],
      created_at: iso(user.created_at), updated_at: iso(user.updated_at), is_anonymous: false
    };
  }

  async sessionJson(c, user, sessionId, method, parent = null) {
    const refresh = crypto.randomBytes(32).toString('base64url');
    await c.rows('INSERT INTO refresh_tokens (token_hash, session_id, parent_hash, created_at) VALUES (?, ?, ?, ?)', [sha(refresh), sessionId, parent, c.now]);
    const issued = Math.floor(toDate(c.now).getTime() / 1000);
    const access = this.sign({
      kind: 'access', sub: user.id, aud: 'authenticated', role: 'authenticated', email: user.email, session_id: sessionId,
      iat: issued, exp: issued + ACCESS_SECONDS, amr: [{ method, timestamp: issued }]
    });
    return {
      access_token: access, token_type: 'bearer', expires_in: ACCESS_SECONDS, expires_at: issued + ACCESS_SECONDS,
      refresh_token: refresh, user: this.userJson(user)
    };
  }

  async startSession(c, user, method) {
    const id = crypto.randomUUID();
    await c.rows('INSERT INTO user_sessions (id, user_id, method, created_at, refreshed_at) VALUES (?, ?, ?, ?, ?)', [id, user.id, method, c.now, c.now]);
    await c.rows('UPDATE users SET last_sign_in_at = ? WHERE id = ?', [c.now, user.id]);
    user.last_sign_in_at = c.now;
    return this.sessionJson(c, user, id, method);
  }

  checkPassword(password) {
    if (typeof password !== 'string' || password.length < 6) {
      throw authError(422, 'weak_password', 'Password should be at least 6 characters.', {
        weak_password: { reasons: ['length'], message: 'Password should be at least 6 characters.' }
      });
    }
    if (Buffer.byteLength(password) > 72) throw authError(422, 'validation_failed', 'Password cannot be longer than 72 characters');
  }

  async signUp({ email, password, data }, ip) {
    const address = cleanEmail(email);
    if (!isEmail(address)) throw authError(400, 'validation_failed', 'Unable to validate email address: invalid format');
    this.checkPassword(password);
    if (this.signups.blocked(ip)) throw authError(429, 'over_request_rate_limit', 'Request rate limit reached');
    this.signups.add(ip);
    const meta = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    if (JSON.stringify(meta).length > 20000) throw authError(400, 'validation_failed', 'Account details are too long');
    const hash = await bcrypt.hash(password, 10);
    try {
      return await this.db.tx(null, async c => {
        if (await c.exists('SELECT 1 FROM users WHERE email = ?', [address])) throw authError(422, 'user_already_exists', 'User already registered');
        const user = {
          id: crypto.randomUUID(), email: address, encrypted_password: hash, user_metadata: JSON.stringify(meta),
          email_confirmed_at: c.now, last_sign_in_at: null, created_at: c.now, updated_at: c.now
        };
        await c.rows(
          'INSERT INTO users (id, email, encrypted_password, user_metadata, email_confirmed_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          [user.id, user.email, hash, user.user_metadata, c.now, c.now, c.now]);
        await createAccountRows(c, user.id, address, meta);
        return this.startSession(c, user, 'password');
      });
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') throw authError(422, 'user_already_exists', 'User already registered');
      throw error;
    }
  }

  async signIn({ email, password }, ip) {
    const address = cleanEmail(email), key = `${ip} ${address}`;
    if (address.length > MAX_EMAIL) throw authError(400, 'invalid_credentials', 'Invalid login credentials');
    if (this.failures.blocked(key) || this.accountFailures.blocked(address)) {
      throw authError(429, 'over_request_rate_limit', 'Request rate limit reached');
    }
    // Counted before the check, so many tries sent at the same moment are all seen.
    this.failures.add(key);
    this.accountFailures.add(address);
    let user;
    try {
      user = await this.db.read(null, c => c.one('SELECT * FROM users WHERE email = ?', [address]));
    } catch (error) {
      this.failures.undo(key);
      this.accountFailures.undo(address);
      throw error;
    }
    const ok = await bcrypt.compare(String(password ?? ''), user?.encrypted_password || this.dummyHash);
    if (!user || !ok) throw authError(400, 'invalid_credentials', 'Invalid login credentials');
    this.failures.clear(key);
    this.accountFailures.undo(address);
    return this.db.tx(user.id, async c => {
      if (user.banned_until && user.banned_until > c.now) throw authError(400, 'user_banned', 'User is banned');
      return this.startSession(c, user, 'password');
    });
  }

  async refresh({ refresh_token: token }) {
    const hash = sha(String(token ?? ''));
    const outcome = await this.db.tx(null, async c => {
      const row = await c.one('SELECT * FROM refresh_tokens WHERE token_hash = ? FOR UPDATE', [hash]);
      if (!row) return null;
      const session = await c.one('SELECT * FROM user_sessions WHERE id = ? FOR UPDATE', [row.session_id]);
      const user = session && await c.one('SELECT * FROM users WHERE id = ?', [session.user_id]);
      if (!user || (user.banned_until && user.banned_until > c.now)) return null;
      if (row.used_at && row.used_at < addSeconds(c.now, -REUSE_SECONDS)) {
        // A lost answer may be asked for again, until the token that followed it was used.
        // After that, an old token coming back means it was copied: end the session.
        if (await c.exists('SELECT 1 FROM refresh_tokens WHERE parent_hash = ? AND used_at IS NOT NULL', [hash])) {
          await c.rows('DELETE FROM user_sessions WHERE id = ?', [session.id]);
          return 'reused';
        }
      }
      if (!row.used_at) await c.rows('UPDATE refresh_tokens SET used_at = ? WHERE token_hash = ?', [c.now, hash]);
      await c.rows('DELETE FROM refresh_tokens WHERE session_id = ? AND used_at < ?', [session.id, addSeconds(c.now, -7 * 86400)]);
      await c.rows('UPDATE user_sessions SET refreshed_at = ? WHERE id = ?', [c.now, session.id]);
      return this.sessionJson(c, user, session.id, session.method, hash);
    });
    if (outcome === 'reused') throw authError(400, 'refresh_token_already_used', 'Invalid Refresh Token: Already Used');
    if (!outcome) throw authError(400, 'refresh_token_not_found', 'Invalid Refresh Token: Refresh Token Not Found');
    return outcome;
  }

  /** The signed-in user behind a token whose session is still open. */
  async current(token) {
    const payload = this.open(token, 'access');
    if (!payload) throw authError(token ? 403 : 401, token ? 'bad_jwt' : 'no_authorization', token ? 'invalid JWT: token is expired or malformed' : 'This endpoint requires a Bearer token');
    const user = await this.db.read(payload.sub, c => c.one(
      'SELECT u.* FROM users u JOIN user_sessions s ON s.user_id = u.id WHERE u.id = ? AND s.id = ?', [payload.sub, payload.session_id]));
    if (!user) throw authError(403, 'session_not_found', 'Session from session_id claim in JWT does not exist');
    if (this.isBanned(user)) throw authError(403, 'user_banned', 'User is banned');
    return { user, sessionId: payload.session_id };
  }

  isBanned(user) { return Boolean(user.banned_until && toDate(user.banned_until) > new Date()); }

  async getUser(token) { return this.userJson((await this.current(token)).user); }

  async updateUser(token, { password, data, email, phone }) {
    const { user, sessionId } = await this.current(token);
    if ((email && cleanEmail(email) !== user.email) || phone) throw authError(400, 'validation_failed', 'Email and phone cannot be changed here');
    let hash = null;
    if (password !== undefined) {
      this.checkPassword(password);
      if (await bcrypt.compare(password, user.encrypted_password)) {
        throw authError(422, 'same_password', 'New password should be different from the old password.');
      }
      hash = await bcrypt.hash(password, 10);
    }
    return this.db.tx(user.id, async c => {
      // Read again under a lock: a change saved a moment ago must not be undone.
      const row = await c.one('SELECT * FROM users WHERE id = ? FOR UPDATE', [user.id]);
      if (!row) throw authError(403, 'session_not_found', 'Session from session_id claim in JWT does not exist');
      if (hash) {
        row.encrypted_password = hash;
        await c.rows('DELETE FROM user_sessions WHERE user_id = ? AND id <> ?', [user.id, sessionId]);
        await c.rows('DELETE FROM recovery_codes WHERE user_id = ?', [user.id]);
      }
      if (data && typeof data === 'object' && !Array.isArray(data)) {
        const merged = JSON.stringify({ ...JSON.parse(row.user_metadata), ...data });
        if (merged.length > 20000) throw authError(400, 'validation_failed', 'Account details are too long');
        row.user_metadata = merged;
      }
      row.updated_at = c.now;
      await c.rows('UPDATE users SET encrypted_password = ?, user_metadata = ?, updated_at = ? WHERE id = ?',
        [row.encrypted_password, row.user_metadata, c.now, user.id]);
      return this.userJson(row);
    });
  }

  async signOut(token, scope) {
    const { user, sessionId } = await this.current(token);
    const where = { local: ' AND id = ?', others: ' AND id <> ?' }[scope] || '';
    await this.db.tx(user.id, c => c.rows(`DELETE FROM user_sessions WHERE user_id = ?${where}`, where ? [user.id, sessionId] : [user.id]));
  }

  async recover({ email }, ip) {
    const address = cleanEmail(email);
    if (!isEmail(address)) throw authError(400, 'validation_failed', 'Unable to validate email address: invalid format');
    if (!this.mailer) throw authError(503, 'email_provider_disabled', 'Password reset email is not set up yet. Please contact DriverHub support.');
    if (this.resetPerEmail.blocked(address)) {
      throw authError(429, 'over_email_send_rate_limit', 'For security purposes, you can only request this once every 60 seconds.');
    }
    if (this.resetPerIp.blocked(ip)) throw authError(429, 'over_email_send_rate_limit', 'email rate limit exceeded');
    this.resetPerEmail.add(address);
    this.resetPerIp.add(ip);
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    const known = await this.db.tx(null, async c => {
      const user = await c.one('SELECT id FROM users WHERE email = ?', [address]);
      if (!user) return false;
      await c.rows(
        'INSERT INTO recovery_codes (user_id, code_hash, attempts, created_at, expires_at) VALUES (?, ?, 0, ?, ?) ' +
        'ON DUPLICATE KEY UPDATE code_hash = VALUES(code_hash), attempts = 0, created_at = VALUES(created_at), expires_at = VALUES(expires_at)',
        [user.id, this.codeHash(user.id, code), c.now, addSeconds(c.now, CODE_SECONDS)]);
      return true;
    });
    if (!known) return;
    try {
      await this.mailer(address, 'Reset Your Password',
        `<h2>Reset Password - Driver Hub</h2>\n<p>Your 6-digit verification code is:</p>\n` +
        `<h1 style="font-size: 32px; letter-spacing: 4px; color: #0A2540;">${code}</h1>\n<p>This code expires in 15 minutes.</p>`);
    } catch (error) {
      console.error('Recovery email failed:', error.code || error.message);
      this.resetPerEmail.clear(address);
      throw authError(500, 'unexpected_failure', 'Error sending recovery email');
    }
  }

  codeHash(userId, code) { return crypto.createHmac('sha256', this.secret).update(`${userId} ${code}`).digest('hex'); }

  async verify({ email, token, type }, ip) {
    const wrong = authError(403, 'otp_expired', 'Token has expired or is invalid');
    if (type !== 'recovery' || cleanEmail(email).length > MAX_EMAIL) throw wrong;
    if (this.wrongCodes.blocked(ip)) throw authError(429, 'over_request_rate_limit', 'Request rate limit reached');
    this.wrongCodes.add(ip);
    const session = await this.db.tx(null, async c => {
      const user = await c.one('SELECT * FROM users WHERE email = ?', [cleanEmail(email)]);
      const row = user && await c.one('SELECT * FROM recovery_codes WHERE user_id = ? FOR UPDATE', [user.id]);
      if (!row || row.expires_at <= c.now || row.attempts >= CODE_ATTEMPTS || this.isBanned(user)) return null;
      if (row.code_hash !== this.codeHash(user.id, String(token ?? ''))) {
        await c.rows('UPDATE recovery_codes SET attempts = attempts + 1 WHERE user_id = ?', [user.id]);
        return null;
      }
      await c.rows('DELETE FROM recovery_codes WHERE user_id = ?', [user.id]);
      return this.startSession(c, user, 'otp');
    });
    if (!session) throw wrong;
    this.wrongCodes.undo(ip);
    return session;
  }
}

/**
 * The rows every new DriverHub account starts with: handle_new_driverhub_user,
 * revoke_driverhub_free_employer_entitlements, apply_driverhub_signup_location
 * and enforce_driverhub_signup_role, taken together.
 */
async function createAccountRows(c, id, email, meta) {
  const role = trimmed(meta.role).toLowerCase();
  if (role !== 'driver' && role !== 'employer') return;
  const orNull = key => trimmed(meta[key]) || null;
  const name = orNull('full_name') ?? email.split('@')[0];
  const phone = orNull('phone'), city = trimmed(meta.city), state = trimmed(meta.state);
  const district = orNull('district'), pincode = orNull('pincode'), location = orNull('location');
  await c.insertRow('profiles', { id, role, full_name: name, email, phone, city, state, status: 'active', district, pincode, location });
  if (role === 'driver') {
    const years = trimmed(meta.experience_years);
    const text = v => (v === null || v === undefined || v === '' ? null : String(v));
    await c.insertRow('driver_profiles', {
      id, user_id: id, driver_category: text(meta.driver_category), years_experience: /^[0-9]{1,2}$/.test(years) ? Number(years) : 0,
      ...(text(meta.license_type) ? { license_type: text(meta.license_type) } : {}),
      skills: ['Safe Driving', 'Route Navigation'], availability: 'Immediate', district, pincode, preferred_location: location
    });
    return;
  }
  await c.insertRow('companies', {
    id, user_id: id, company_name: orNull('company_name') ?? `${name} Fleet`, contact_person: name, email, phone,
    industry: orNull('industry') ?? 'Logistics & Transport', city, state, location: location ?? ([city, state].filter(Boolean).join(', ') || null),
    verified: false, status: 'pending', district, pincode
  });
  await c.insertRow('employer_subscriptions', { employer_id: id, plan_name: 'No active hiring plan', status: 'expired', gstin: null });
}
