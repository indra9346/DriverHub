// Start: node server/index.js   (settings: see server/README.md)
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import nodemailer from 'nodemailer';
import { createApp } from './src/app.js';
import { loadConfig } from './src/config.js';
import { createPool, migrate } from './src/db.js';
import { createSite } from './src/site.js';

const config = loadConfig();
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const pool = createPool(config.db);

function createMailer({ host, port, user, password, from, name }) {
  if (!host || !user || !password) return null;
  const transport = nodemailer.createTransport({ host, port, secure: port === 465, requireTLS: port !== 465, auth: { user, pass: password } });
  return (to, subject, html) => transport.sendMail({ from: { name, address: from }, to, subject, html });
}

async function prepareDatabase() {
  await migrate(pool);
  if (config.authSecret.length >= 32) return config.authSecret;
  if (config.authSecret) console.warn('AUTH_SECRET is shorter than 32 characters and is not used');
  await pool.query('INSERT IGNORE INTO server_secrets (name, value) VALUES (?, ?)', ['auth', crypto.randomBytes(48).toString('base64url')]);
  return (await pool.query('SELECT value FROM server_secrets WHERE name = ?', ['auth']))[0][0].value;
}

// Until the database answers, visitors still get the website; the API says "try again".
const app = createApp({
  pool, secret: '', ready: false, mailer: createMailer(config.smtp), razorpay: config.razorpay,
  liveHoldSeconds: config.liveHoldSeconds, site: createSite(root)
});
app.server.listen(config.port, () => console.log(`DriverHub is running on port ${config.port}`));

// No top-level await here: the host may load this file with require().
async function connect(wait = 2000) {
  try {
    app.auth.secret = await prepareDatabase();
    app.ready = true;
    app.live.start();
    console.log('Database is ready');
  } catch (error) {
    console.error('Database is not ready:', error.code || error.message);
    setTimeout(connect, wait, Math.min(wait * 2, 60000));
  }
}
void connect();

const stop = () => {
  app.live.stop();
  app.server.close(() => pool.end().finally(() => process.exit(0)));
  setTimeout(() => process.exit(0), 8000).unref();
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
