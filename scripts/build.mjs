/**
 * Build avec esbuild.
 *   node scripts/build.mjs           → build de production (minifié)
 *   node scripts/build.mjs --dev     → build lisible + sourcemaps, puis surveille les fichiers
 *                                      et relance le serveur à chaque modification
 *   node scripts/build.mjs --test    → compile aussi les tests
 *
 * Pourquoi esbuild et pas `tsc` : esbuild retire les types et regroupe les imports en
 * un seul fichier, en quelques millisecondes. `tsc` sert uniquement à *vérifier* les types
 * (npm run typecheck) — les deux outils se complètent.
 */
import * as esbuild from 'esbuild';
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, rmSync, watch } from 'node:fs';
import { readdirSync } from 'node:fs';

const dev = process.argv.includes('--dev');
const withTests = process.argv.includes('--test');

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist/web', { recursive: true });

const copyPublic = () => cpSync('web/public', 'dist/web', { recursive: true });
copyPublic();

const common = { bundle: true, sourcemap: dev ? 'inline' : 'linked', logLevel: 'info', charset: 'utf8' };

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
    entryPoints: ['web/src/home.ts', 'web/src/room.ts'],
    outdir: 'dist/web/js',
    platform: 'browser',
    format: 'esm',
    target: ['chrome100', 'firefox100', 'safari15'],
    minify: !dev,
  },
];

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

if (!dev) {
  await Promise.all(configs.map((c) => esbuild.build(c)));
} else {
  const contexts = await Promise.all(configs.map((c) => esbuild.context(c)));
  await Promise.all(contexts.map((c) => c.rebuild()));
  await Promise.all(contexts.map((c) => c.watch()));
  watch('web/public', { recursive: true }, () => copyPublic());
  // node --watch relance le serveur quand dist/server/main.js change.
  spawn(process.execPath, ['--enable-source-maps', '--watch', 'dist/server/main.js'], {
    stdio: 'inherit',
    env: { ...process.env, HOST: process.env.HOST ?? '0.0.0.0' },
  });
}
