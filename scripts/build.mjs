/**
 * Build avec esbuild.
 *   node scripts/build.mjs           → build de production (minifié)
 *   node scripts/build.mjs --dev     → build lisible + sourcemaps, puis surveille les fichiers
 *                                      et relance le serveur à chaque modification
 *   node scripts/build.mjs --test    → compile aussi les tests
 *
 * L'extension est construite en deux variantes (Chrome/Edge et Firefox), copiées dans
 * dist/extension/<cible>/ (pour « charger l'extension non empaquetée ») et zippées dans
 * dist/web/downloads/ (téléchargées depuis la page /extension du site).
 * MELLON_SERVER=https://… choisit le serveur par défaut de l'extension.
 *
 * The React site (web/index.html) is built by Vite (web/vite.config.ts) into dist/web; in
 * --dev mode, the Vite dev server (hot reload, http://localhost:5173) runs next to Node and
 * forwards the API, the WebSocket and the legacy pages to it.
 *
 * Pourquoi esbuild et pas `tsc` : esbuild retire les types et regroupe les imports en
 * un seul fichier, en quelques millisecondes. `tsc` sert uniquement à *vérifier* les types
 * (npm run typecheck) — les deux outils se complètent.
 */
import * as esbuild from 'esbuild';
import * as vite from 'vite'; // dependency of the web/ workspace, hoisted to the root node_modules
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, watch, writeFileSync } from 'node:fs';
import path from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';

const dev = process.argv.includes('--dev');
const withTests = process.argv.includes('--test');

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/web', { recursive: true });

const copyPublic = () => cpSync('web/public', 'dist/web', { recursive: true });
copyPublic();

const common = { bundle: true, sourcemap: dev ? 'inline' : 'linked', logLevel: 'info', charset: 'utf8' };

const viteConfig = { configFile: 'web/vite.config.ts', logLevel: dev ? 'info' : 'warn' };

const SERVER = (process.env.MELLON_SERVER ?? 'https://mellon.grpbingo.win').replace(/\/+$/, '');
const TARGETS = ['chrome', 'firefox'];

/** @type {esbuild.BuildOptions[]} */
const configs = [
  {
    ...common,
    entryPoints: ['server/src/main.ts'],
    outdir: 'dist/server',
    platform: 'node',
    format: 'esm',
    target: 'node22',
    packages: 'external', // `ws` reste dans node_modules
  },
  {
    ...common,
    entryPoints: ['web/src/home.ts', 'web/src/room.ts', 'web/src/extension-page.ts'],
    outdir: 'dist/web/js',
    platform: 'browser',
    format: 'esm',
    target: ['chrome100', 'firefox100', 'safari15'],
    minify: !dev,
  },
];

// Extension : mêmes fichiers JS pour les deux navigateurs, construits une fois.
configs.push({
  ...common,
  sourcemap: dev ? 'inline' : false, // pas de .map dans le zip distribué
  entryPoints: {
    background: 'extension/src/background.ts',
    content: 'extension/src/content.ts',
    bridge: 'extension/src/bridge.ts',
    'netflix-main': 'extension/src/main-world/netflix.ts',
    'prime-main': 'extension/src/main-world/prime.ts',
    'popup/popup': 'extension/src/popup.ts',
  },
  outdir: 'dist/extension/_js',
  platform: 'browser',
  format: 'iife', // scripts de contenu et page d'arrière-plan Firefox : pas de modules ES
  target: ['chrome111', 'firefox128'],
  minify: false, // code lisible : les boutiques (et toi) peuvent le relire
  loader: { '.css': 'text' },
  define: { 'process.env.MELLON_SERVER': JSON.stringify(SERVER) },
});

if (withTests) {
  configs.push({
    ...common,
    sourcemap: 'inline',
    entryPoints: readdirSync('test').filter((f) => f.endsWith('.test.ts')).map((f) => `test/${f}`),
    outdir: 'dist/test',
    platform: 'node',
    format: 'esm',
    target: 'node22',
    packages: 'external',
  });
}

/** Assemble dist/extension/<cible>/ et les zips téléchargeables. */
function packageExtension() {
  const origin = new URL(SERVER);
  // Les motifs de correspondance n'acceptent pas de port : http://localhost/* couvre localhost:3000.
  const originPattern = `${origin.protocol}//${origin.hostname}`;
  const base = JSON.parse(readFileSync('extension/manifest.json', 'utf8').replaceAll('__MELLON_ORIGIN__', originPattern));
  mkdirSync('dist/web/downloads', { recursive: true });
  for (const target of TARGETS) {
    const dir = `dist/extension/${target}`;
    rmSync(dir, { recursive: true, force: true });
    cpSync('dist/extension/_js', dir, { recursive: true });
    cpSync('extension/popup', `${dir}/popup`, { recursive: true, filter: (f) => !f.endsWith('.ts') });
    cpSync('extension/icons', `${dir}/icons`, { recursive: true });
    const manifest = structuredClone(base);
    if (target === 'firefox') {
      // Firefox : pas de service worker pour les extensions, mais une page d'arrière-plan
      // « événementielle » ; et un identifiant obligatoire.
      manifest.background = { scripts: ['background.js'] };
      manifest.browser_specific_settings = {
        gecko: {
          id: 'mellon@grpbingo.win',
          strict_min_version: '128.0',
          data_collection_permissions: { required: ['websiteActivity', 'personalCommunications'] },
        },
      };
    }
    writeFileSync(`${dir}/manifest.json`, JSON.stringify(manifest, null, 2) + '\n');
    writeFileSync(`dist/web/downloads/mellon-${target}.zip`, zipDir(dir));
  }
  // Dernière version, annoncée par GET /api/extension (proposer la mise à jour).
  writeFileSync('dist/web/downloads/version.json', JSON.stringify({ version: base.version }) + '\n');
}

/**
 * Mini-créateur de zip (format « deflate » standard), pour ne dépendre d'aucun outil
 * externe. Un zip = pour chaque fichier un en-tête + les données compressées, puis un
 * répertoire central qui liste tout.
 */
function zipDir(dir) {
  const files = [];
  const walk = (d) => {
    for (const name of readdirSync(d).sort()) {
      const full = path.join(d, name);
      if (statSync(full).isDirectory()) walk(full);
      else files.push(full);
    }
  };
  walk(dir);
  const chunks = [];
  const central = [];
  let offset = 0;
  // Date fixe (1/1/2025) : le zip ne change que si le contenu change.
  const dosTime = 0, dosDate = ((2025 - 1980) << 9) | (1 << 5) | 1;
  for (const full of files) {
    const name = Buffer.from(path.relative(dir, full).split(path.sep).join('/'));
    const data = readFileSync(full);
    const comp = deflateRawSync(data, { level: 9 });
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8); local.writeUInt16LE(dosTime, 10); local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26); local.writeUInt16LE(0, 28);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8);
    cen.writeUInt16LE(8, 10); cen.writeUInt16LE(dosTime, 12); cen.writeUInt16LE(dosDate, 14);
    cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(comp.length, 20); cen.writeUInt32LE(data.length, 24);
    cen.writeUInt16LE(name.length, 28); cen.writeUInt32LE(offset, 42);
    chunks.push(local, name, comp);
    central.push(cen, name);
    offset += local.length + name.length + comp.length;
  }
  const cenBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cenBuf.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...chunks, cenBuf, end]);
}

if (!dev) {
  await vite.build(viteConfig);
  await Promise.all(configs.map((c) => esbuild.build(c)));
  packageExtension();
} else {
  const contexts = await Promise.all(configs.map((c) => esbuild.context(c)));
  await Promise.all(contexts.map((c) => c.rebuild()));
  packageExtension();
  await Promise.all(contexts.map((c) => c.watch()));
  watch('web/public', { recursive: true }, () => copyPublic());
  // Extension : on réassemble les dossiers/zips quand ses fichiers changent.
  let timer;
  watch('dist/extension/_js', { recursive: true }, () => { clearTimeout(timer); timer = setTimeout(() => { try { packageExtension(); } catch {} }, 200); });
  // node --watch relance le serveur quand dist/server/main.js change.
  const backendPort = process.env.PORT ?? '3000';
  spawn(process.execPath, ['--enable-source-maps', '--watch', 'dist/server/main.js'], {
    stdio: 'inherit',
    env: { ...process.env, HOST: process.env.HOST ?? '0.0.0.0', PORT: backendPort },
  });
  // Vite dev server: React pages with hot reload; the rest is proxied to Node.
  process.env.BACKEND_PORT = backendPort;
  const devServer = await vite.createServer(viteConfig);
  await devServer.listen();
  devServer.printUrls();
}
