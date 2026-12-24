// Serves the built website (dist/) with the same behaviour as public/.htaccess.
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';

const gzip = promisify(zlib.gzip);
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.xml': 'application/xml',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.pdf': 'application/pdf', '.mp4': 'video/mp4', '.webm': 'video/webm', '.apk': 'application/vnd.android.package-archive'
};
const TEXT = /\.(html|js|css|json|webmanifest|svg|txt|xml)$/;
const ALWAYS_CHECK = /(^|\/)(index\.html|sw\.js|manifest\.webmanifest|offline\.html)$/;
const HASHED = /-[A-Za-z0-9_-]{8}\.(js|css)$/;

export function createSite(root) {
  const packed = new Map();
  const stat = file => fs.stat(file).catch(() => null);

  async function send(req, res, file, info, status = 200) {
    const etag = `W/"${info.size.toString(16)}-${Math.floor(info.mtimeMs).toString(16)}"`;
    const headers = { 'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream', ETag: etag, 'Last-Modified': info.mtime.toUTCString() };
    const name = file.replaceAll('\\', '/');
    if (ALWAYS_CHECK.test(name)) headers['Cache-Control'] = 'no-cache';
    else if (HASHED.test(name)) headers['Cache-Control'] = 'public, max-age=31536000, immutable';
    if (status === 200 && req.headers['if-none-match'] === etag) { res.writeHead(304, headers).end(); return; }
    let bytes;
    if (TEXT.test(name)) {
      headers.Vary = 'Accept-Encoding';
      if (/\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
        const key = `${file} ${etag}`;
        if (!packed.has(key)) {
          if (packed.size > 300) packed.clear();
          packed.set(key, await gzip(await fs.readFile(file)));
        }
        bytes = packed.get(key);
        headers['Content-Encoding'] = 'gzip';
      }
    }
    bytes ??= await fs.readFile(file);
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
    if (range && status === 200 && !headers['Content-Encoding'] && Number(range[1]) < bytes.length) {
      const from = Number(range[1]), to = Math.min(range[2] ? Number(range[2]) : bytes.length - 1, bytes.length - 1);
      if (to >= from) {
        headers['Content-Range'] = `bytes ${from}-${to}/${bytes.length}`;
        bytes = bytes.subarray(from, to + 1);
        status = 206;
      }
    }
    headers['Content-Length'] = bytes.length;
    res.writeHead(status, headers).end(req.method === 'HEAD' ? undefined : bytes);
  }

  return async function site(req, res, pathname, search) {
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return; }
    let clean;
    try { clean = decodeURIComponent(pathname); } catch { clean = '\0'; }
    const file = path.join(root, clean);
    const safe = !clean.includes('\0') && (file === root || file.startsWith(root + path.sep)) && !clean.split(/[\\/]/).some(p => p.startsWith('.') && p !== '.well-known');
    if (safe) {
      const info = await stat(file);
      if (info?.isFile()) return send(req, res, file, info);
      if (info?.isDirectory()) {
        const index = path.join(file, 'index.html');
        const page = await stat(index);
        if (page) {
          if (!pathname.endsWith('/')) { res.writeHead(301, { Location: `${pathname.replace(/^\/+/, '/')}/${search}` }).end(); return; }
          return send(req, res, index, page);
        }
      }
    }
    const index = path.join(root, 'index.html');
    const home = await stat(index);
    if (!home || clean.startsWith('/assets/')) { res.writeHead(404, { 'Content-Type': 'text/plain' }).end(home ? 'Not found' : 'The website has not been built yet.'); return; }
    return send(req, res, index, home);
  };
}
