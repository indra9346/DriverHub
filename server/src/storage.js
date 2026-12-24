// Files (driver documents, blog photos, logos) kept in the database, so one
// backup holds everything and a new upload of the site never loses a file.
import crypto from 'node:crypto';
import { hasActivePlan } from './access.js';
import { ApiError } from './errors.js';
import { isUuid } from './tables.js';

const MB = 1024 * 1024;
const PART = 512 * 1024;
const IMAGES = ['image/jpeg', 'image/png', 'image/webp'];
const isImageOrPdf = type => type === 'application/pdf' || IMAGES.includes(type);

const storageError = (status, error, message) =>
  Object.assign(new ApiError(status === 413 ? 413 : 400, String(status), message), { body: { statusCode: String(status), error, message } });
const notFound = () => storageError(404, 'not_found', 'Object not found');
const refused = () => storageError(403, 'Unauthorized', 'new row violates row-level security policy');

const folderOf = path => path.split('/')[0].toLowerCase();
const ownFolder = async (c, path) => Boolean(c.uid) && folderOf(path) === c.uid;
const ownOrAdmin = async (c, path) => Boolean(c.uid) && (await ownFolder(c, path) || await c.isAdmin());

/** An employer with this driver's application, or who unlocked this driver. */
async function knowsDriver(c, path) {
  const driver = folderOf(path);
  if (!c.uid || !isUuid(driver)) return false;
  return await c.exists('SELECT 1 FROM applications a JOIN jobs j ON j.id = a.job_id WHERE a.driver_id = ? AND j.employer_id = ?', [driver, c.uid])
    || c.exists('SELECT 1 FROM candidate_unlocks WHERE driver_id = ? AND employer_id = ?', [driver, c.uid]);
}

export const BUCKETS = {
  'driver-documents': {
    limit: 5 * MB, write: ownFolder, remove: ownOrAdmin,
    read: async (c, path) => await ownOrAdmin(c, path) || (await knowsDriver(c, path) && hasActivePlan(c))
  },
  resumes: { limit: 5 * MB, write: ownFolder, remove: ownOrAdmin, read: async (c, path) => await ownOrAdmin(c, path) || knowsDriver(c, path) },
  'company-logos': {
    public: true, limit: 5 * MB, types: IMAGES, remove: ownOrAdmin, read: async () => true,
    write: async (c, path) => await ownFolder(c, path) && c.exists('SELECT 1 FROM companies WHERE user_id = ?', [c.uid])
  },
  'driverhub-blog-images': {
    public: true, limit: 6 * MB, types: IMAGES, write: c => c.isAdmin(), remove: c => c.isAdmin(), read: async () => true
  }
};

function bucketOf(name) {
  if (!Object.hasOwn(BUCKETS, name)) throw storageError(404, 'Bucket not found', 'Bucket not found');
  return BUCKETS[name];
}
function checkPath(path) {
  // eslint-disable-next-line no-control-regex
  if (!path || path.length > 500 || /[\u0000-\u001f\\]/.test(path) || path.split('/').some(p => p === '' || p === '.' || p === '..')) {
    throw storageError(400, 'InvalidKey', 'Invalid key');
  }
  return path;
}
const pathHash = (bucket, path) => crypto.createHash('sha256').update(`${bucket}/${path}`).digest('hex');
const fileRow = (c, bucket, path, lock = '') => c.one(`SELECT * FROM stored_files WHERE path_hash = ?${lock}`, [pathHash(bucket, path)]);

export async function saveFile(c, bucket, path, { type, bytes, cacheSeconds = 3600, owner = null, createdAt = c.now }) {
  const id = crypto.randomUUID();
  await c.rows(
    'INSERT INTO stored_files (id, bucket, path, path_hash, content_type, size, sha256, cache_seconds, owner, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    [id, bucket, path, pathHash(bucket, path), type, bytes.length, crypto.createHash('sha256').update(bytes).digest('hex'), cacheSeconds, owner, createdAt]);
  for (let part = 0; part * PART < bytes.length; part += 1) {
    await c.rows('INSERT INTO stored_file_parts (file_id, part, bytes) VALUES (?, ?, ?)', [id, part, bytes.subarray(part * PART, (part + 1) * PART)]);
  }
  return id;
}

export class Storage {
  constructor({ db, auth }) { Object.assign(this, { db, auth }); }

  async upload(uid, bucketName, rawPath, file, { upsert, cacheSeconds }) {
    const bucket = bucketOf(bucketName), path = checkPath(rawPath);
    const type = String(file.type || 'application/octet-stream').split(';')[0].trim().toLowerCase().slice(0, 150);
    if (file.bytes.length > bucket.limit) throw storageError(413, 'Payload too large', 'The object exceeded the maximum allowed size');
    if (bucket.types && !bucket.types.includes(type)) throw storageError(415, 'invalid_mime_type', `mime type ${type} is not supported`);
    const id = await this.db.tx(uid, async c => {
      if (!await bucket.write(c, path)) throw refused();
      const old = await fileRow(c, bucketName, path, ' FOR UPDATE');
      if (old) {
        if (!upsert) throw storageError(409, 'Duplicate', 'The resource already exists');
        await c.rows('DELETE FROM stored_files WHERE id = ?', [old.id]);
      }
      return saveFile(c, bucketName, path, { type, bytes: file.bytes, cacheSeconds, owner: uid });
    }).catch(error => {
      if (error.code === 'ER_DUP_ENTRY') throw storageError(409, 'Duplicate', 'The resource already exists');
      throw error;
    });
    return { Id: id, Key: `${bucketName}/${path}` };
  }

  remove(uid, bucketName, paths) {
    const bucket = bucketOf(bucketName);
    if (!Array.isArray(paths) || paths.length > 1000) throw storageError(400, 'InvalidRequest', 'prefixes is required');
    return this.db.tx(uid, async c => {
      const gone = [];
      for (const path of paths.map(String)) {
        const row = await fileRow(c, bucketName, path);
        if (!row || !await bucket.remove(c, path)) continue;
        await c.rows('DELETE FROM stored_files WHERE id = ?', [row.id]);
        gone.push({ name: path, bucket_id: bucketName, id: row.id });
      }
      return gone;
    });
  }

  async signUrl(uid, bucketName, path, seconds) {
    const bucket = bucketOf(bucketName);
    const life = Math.min(Math.max(Math.floor(Number(seconds)) || 60, 1), 7 * 86400);
    const ok = await this.db.read(uid, async c => await fileRow(c, bucketName, path) && bucket.read(c, path));
    if (!ok) throw notFound();
    const now = Math.floor(Date.now() / 1000);
    const token = this.auth.sign({ kind: 'file', url: `${bucketName}/${path}`, iat: now, exp: now + life });
    // The client library encodes the address itself.
    return `/object/sign/${bucketName}/${path}?token=${token}`;
  }

  async bySignature(bucketName, path, token) {
    if (this.auth.open(token, 'file')?.url !== `${bucketName}/${path}`) throw storageError(400, 'InvalidJWT', 'The link has expired');
    return this.load(bucketName, path);
  }

  byPublicUrl(bucketName, path) {
    if (!bucketOf(bucketName).public) throw notFound();
    return this.load(bucketName, path);
  }

  load(bucketName, path) {
    return this.db.read(null, async c => {
      const row = await fileRow(c, bucketName, path);
      if (!row) throw notFound();
      const parts = () => c.rows('SELECT bytes FROM stored_file_parts WHERE file_id = ? ORDER BY part', [row.id]);
      // Files share the website's own address now, so anything that is not a photo
      // or PDF is only ever downloaded, never opened as a page.
      const inline = isImageOrPdf(row.content_type);
      return {
        etag: `"${row.sha256}"`, cacheSeconds: row.cache_seconds, type: inline ? row.content_type : 'application/octet-stream', inline,
        bytes: Buffer.concat((await parts()).map(p => p.bytes))
      };
    });
  }
}
