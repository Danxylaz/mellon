/**
 * Partie HTTP : pages du site, petite API JSON, et vidéos hébergées.
 *
 * Pas de framework (Express…) : il n'y a qu'une poignée de routes, et le module
 * `node:http` suffit. Ça permet aussi de voir ce qui se passe vraiment.
 */
import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile, readdir, stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { CSP_NONCE_PLACEHOLDER, isAppRoute } from '../../shared/app-routes.ts';
import { ROOM_CODE_RE, type ControlMode } from '../../shared/protocol.ts';
import { VERSION_RE, type ExtensionInfo } from '../../shared/version.ts';
import { TokenBucket } from './limits.ts';
import type { RoomManager } from './rooms.ts';

export interface HttpOptions {
  webDir: string;
  mediaDir: string;
  /** Faire confiance à X-Forwarded-For (vrai derrière Caddy). */
  trustProxy: boolean;
  /** Salons créables d'affilée par IP (puis 1 toutes les 30 s). */
  createBurst: number;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.json': 'application/json',
  '.map': 'application/json',
  '.zip': 'application/zip',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};
const VIDEO_TYPES: Record<string, string> = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.ogv': 'video/ogg', '.mov': 'video/quicktime',
};

/**
 * Content-Security-Policy : liste blanche de ce que la page a le droit de charger.
 * Si un jour un message de chat arrivait à injecter du HTML, le navigateur refuserait
 * quand même d'exécuter un script venu d'ailleurs.
 */
const csp = (nonce?: string) => [
  "default-src 'self'",
  "script-src 'self' https://www.youtube.com https://s.ytimg.com",
  "frame-src https://www.youtube.com https://www.youtube-nocookie.com",
  // React pages: <style> tags must carry this response's nonce (see serveApp).
  `style-src 'self'${nonce ? ` 'nonce-${nonce}'` : ''} https://fonts.googleapis.com`,
  "font-src 'self' https://fonts.gstatic.com", // 'self': fonts bundled by Vite (@fontsource)
  "img-src 'self' data: https://i.ytimg.com",
  "media-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');
const CSP = csp();

export function createHttpHandler(rooms: RoomManager, opts: HttpOptions) {
  const createBuckets = new Map<string, TokenBucket>();
  setInterval(() => createBuckets.clear(), 3_600_000).unref();

  const clientIp = (req: IncomingMessage): string => {
    const fwd = req.headers['x-forwarded-for'];
    if (opts.trustProxy && typeof fwd === 'string') return fwd.split(',')[0]!.trim();
    return req.socket.remoteAddress ?? '?';
  };

  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const url = new URL(req.url ?? '/', 'http://x');
      const p = url.pathname;
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

      // ---- API
      if (p === '/api/rooms' && req.method === 'POST') {
        const ip = clientIp(req);
        let bucket = createBuckets.get(ip);
        if (!bucket) createBuckets.set(ip, (bucket = new TokenBucket(opts.createBurst, 1 / 30)));
        if (!bucket.take()) return json(res, 429, { error: 'Trop de salons créés, réessaie dans un moment.' });
        const body = await readJson(req);
        const mode: ControlMode = body?.mode === 'all' ? 'all' : 'host';
        const room = rooms.create(mode);
        if (!room) return json(res, 503, { error: 'Le serveur est plein pour le moment.' });
        return json(res, 201, { code: room.code, hostToken: room.hostToken });
      }

      let m = p.match(/^\/api\/rooms\/([A-Za-z0-9]{6})$/);
      if (m && req.method === 'GET') {
        const room = rooms.get(m[1]!);
        return room ? json(res, 200, room.publicInfo()) : json(res, 404, { error: 'Salon introuvable.' });
      }

      m = p.match(/^\/api\/rooms\/([A-Za-z0-9]{6})\/media$/);
      if (m && req.method === 'GET') {
        if (!rooms.get(m[1]!)) return json(res, 404, { error: 'Salon introuvable.' });
        return json(res, 200, { files: await listMedia(opts.mediaDir) });
      }

      // Dernière version de l'extension : l'extension et le site proposent la mise à jour.
      if (p === '/api/extension' && req.method === 'GET') {
        const info = await extensionInfo(opts.webDir);
        if (!info) return json(res, 503, { error: 'Version de l’extension inconnue (build incomplet ?).' });
        res.setHeader('Access-Control-Allow-Origin', '*'); // information publique
        return json(res, 200, info);
      }

      if (p === '/healthz') return json(res, 200, { ok: true, rooms: rooms.size });

      // ---- Vidéos hébergées : réservées aux salons existants (?room=CODE)
      if (p.startsWith('/media/')) {
        const code = url.searchParams.get('room') ?? '';
        if (!ROOM_CODE_RE.test(code.toUpperCase()) || !rooms.get(code)) return text(res, 403, 'Accès réservé aux salons.');
        return serveMedia(req, res, opts.mediaDir, decodeURIComponent(p.slice('/media/'.length)));
      }

      // ---- Pages
      if (req.method !== 'GET' && req.method !== 'HEAD') return text(res, 405, 'Méthode non autorisée');
      // React app (web/index.html): pages listed in shared/app-routes.ts. The others are
      // still the legacy pages until their migration.
      if (isAppRoute(p)) return serveApp(res, opts.webDir);
      if (p === '/') return serveStatic(res, opts.webDir, 'home.html');
      if (/^\/r\/[A-Za-z0-9]{6}\/?$/.test(p)) return serveStatic(res, opts.webDir, 'room.html');
      if (p === '/extension') return serveStatic(res, opts.webDir, 'extension.html');
      return serveStatic(res, opts.webDir, p.slice(1));
    } catch (err) {
      console.error('[http]', err);
      if (!res.headersSent) text(res, 500, 'Erreur interne');
      else res.destroy();
    }
  };
}

// ---------------------------------------------------------------- helpers

/** Lu à chaque appel (fichier minuscule) : un nouveau build est pris en compte sans redémarrer. */
async function extensionInfo(webDir: string): Promise<ExtensionInfo | null> {
  try {
    const { version } = JSON.parse(await readFile(path.join(webDir, 'downloads', 'version.json'), 'utf8')) as { version?: unknown };
    if (typeof version !== 'string' || !VERSION_RE.test(version)) return null;
    return {
      version,
      page: '/extension',
      downloads: { chrome: '/downloads/mellon-chrome.zip', firefox: '/downloads/mellon-firefox.zip' },
    };
  } catch {
    return null;
  }
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function text(res: ServerResponse, status: number, body: string): void {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(body);
}

async function readJson(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > 4096) return null;
    chunks.push(chunk as Buffer);
  }
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
    return typeof v === 'object' && v ? v : null;
  } catch {
    return null;
  }
}

/** Résout `rel` dans `root` en refusant toute sortie du dossier (../../etc/passwd). */
function safeJoin(root: string, rel: string): string | null {
  if (rel.includes('\0')) return null;
  const full = path.resolve(root, '.' + path.posix.normalize('/' + rel));
  return full === root || full.startsWith(root + path.sep) ? full : null;
}

/**
 * The React app's page (web/index.html built by Vite), with a fresh CSP nonce: a random
 * value, different on every request, that an attacker cannot guess in advance. The
 * browser then accepts only the <style> tags that carry it (Radix adds one for dialogs).
 */
async function serveApp(res: ServerResponse, root: string): Promise<void> {
  const html = await readFile(path.join(root, 'index.html'), 'utf8').catch(() => null);
  if (html === null) return text(res, 404, 'Introuvable');
  const nonce = randomBytes(16).toString('base64');
  const body = html.replaceAll(CSP_NONCE_PLACEHOLDER, nonce);
  res.writeHead(200, {
    'Content-Type': TYPES['.html']!,
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-cache',
    'Content-Security-Policy': csp(nonce),
  });
  res.end(body);
}

async function serveStatic(res: ServerResponse, root: string, rel: string): Promise<void> {
  const file = safeJoin(root, rel);
  const st = file ? await stat(file).catch(() => null) : null;
  if (!file || !st?.isFile()) return text(res, 404, 'Introuvable');
  const ext = path.extname(file);
  const headers: Record<string, string | number> = {
    'Content-Type': TYPES[ext] ?? 'application/octet-stream',
    'Content-Length': st.size,
    // HTML: always revalidate. Vite assets (/assets/*) carry a content hash in their name,
    // so they never change and can be cached for good. Other files: short cache.
    'Cache-Control': ext === '.html' ? 'no-cache' : rel.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'public, max-age=300',
  };
  if (ext === '.html') headers['Content-Security-Policy'] = CSP;
  if (ext === '.zip') headers['Content-Disposition'] = `attachment; filename="${path.basename(file)}"`;
  res.writeHead(200, headers);
  createReadStream(file).pipe(res);
}

/**
 * Envoi d'une vidéo avec prise en charge de l'en-tête Range : le navigateur demande
 * « octets 1000000 à 2000000 » quand on avance dans la vidéo, au lieu de tout télécharger.
 */
async function serveMedia(req: IncomingMessage, res: ServerResponse, root: string, rel: string): Promise<void> {
  const file = safeJoin(root, rel);
  const type = file ? VIDEO_TYPES[path.extname(file).toLowerCase()] : undefined;
  const st = file && type ? await stat(file).catch(() => null) : null;
  if (!file || !type || !st?.isFile()) return text(res, 404, 'Vidéo introuvable');

  const base = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=3600' };
  const range = req.headers.range?.match(/^bytes=(\d*)-(\d*)$/);
  if (!range) {
    res.writeHead(200, { ...base, 'Content-Length': st.size });
    if (req.method === 'HEAD') return void res.end();
    createReadStream(file).pipe(res);
    return;
  }
  let start = range[1] ? Number(range[1]) : NaN;
  let end = range[2] ? Number(range[2]) : NaN;
  if (Number.isNaN(start)) { start = Math.max(0, st.size - end); end = st.size - 1; } // « les N derniers octets »
  if (Number.isNaN(end) || end >= st.size) end = st.size - 1;
  if (start > end || start >= st.size) {
    res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
    return void res.end();
  }
  res.writeHead(206, { ...base, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
  if (req.method === 'HEAD') return void res.end();
  createReadStream(file, { start, end }).pipe(res);
}

async function listMedia(root: string, rel = '', depth = 0): Promise<{ path: string; size: number }[]> {
  const out: { path: string; size: number }[] = [];
  const entries = await readdir(path.join(root, rel), { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    if (e.name.startsWith('.')) continue;
    const r = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory() && depth < 3) out.push(...(await listMedia(root, r, depth + 1)));
    else if (e.isFile() && VIDEO_TYPES[path.extname(e.name).toLowerCase()]) {
      const st = await stat(path.join(root, r));
      out.push({ path: r, size: st.size });
    }
  }
  return out.sort((a, b) => a.path.localeCompare(b.path, 'fr'));
}
