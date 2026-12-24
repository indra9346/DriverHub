// Everything that differs between computers comes from environment variables
// (set in hPanel on the live server). Nothing secret is written in the code.
const env = process.env;
const num = (value, fallback) => (value !== undefined && value !== '' && Number.isFinite(Number(value)) ? Number(value) : fallback);

/** DB_* settings, or the DATABASE_URL that Hostinger adds by itself. */
function database() {
  const url = env.DATABASE_URL && !env.DB_NAME ? new URL(env.DATABASE_URL) : null;
  const part = value => decodeURIComponent(value || '');
  return {
    // "localhost" can mean an IPv6 address that the database does not answer on.
    host: (url ? url.hostname : env.DB_HOST || '').replace(/^localhost$/, '') || '127.0.0.1', port: num(url ? url.port : env.DB_PORT, 3306),
    user: url ? part(url.username) : env.DB_USER || '', password: url ? part(url.password) : env.DB_PASSWORD || '',
    database: url ? part(url.pathname.slice(1)) : env.DB_NAME || '', connectionLimit: num(env.DB_POOL_SIZE, 20)
  };
}

export function loadConfig() {
  return {
    port: env.PORT && !/^\d+$/.test(env.PORT) ? env.PORT : num(env.PORT, 3000), // some hosts pass a socket path
    db: database(),
    // Signs login tokens. When empty, one is made on first start and kept in the database.
    authSecret: env.AUTH_SECRET || '',
    smtp: {
      host: env.SMTP_HOST || '', port: num(env.SMTP_PORT, 465), user: env.SMTP_USER || '', password: env.SMTP_PASSWORD || '',
      from: env.SMTP_FROM || env.SMTP_USER || '', name: env.SMTP_NAME || 'Driver Hub Portal'
    },
    razorpay: {
      keyId: env.RAZORPAY_KEY_ID || '', keySecret: env.RAZORPAY_KEY_SECRET || '', webhookSecret: env.RAZORPAY_WEBHOOK_SECRET || '',
      api: 'https://api.razorpay.com/v1'
    },
    // How long a "tell me when something changes" request may stay open (0 = answer at once).
    liveHoldSeconds: num(env.LIVE_HOLD_SECONDS, 20)
  };
}
