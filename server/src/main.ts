/**
 * Point d'entrée : lit la configuration dans les variables d'environnement.
 */
import { startServer } from './server.ts';

const env = process.env;
const num = (v: string | undefined, d: number) => (v && Number.isFinite(Number(v)) ? Number(v) : d);

const server = await startServer({
  port: num(env.PORT, 3000),
  // 127.0.0.1 : seul Caddy (sur la même machine) peut joindre Node. Rien n'est exposé directement.
  host: env.HOST ?? '127.0.0.1',
  webDir: env.WEB_DIR ?? 'dist/web',
  mediaDir: env.MEDIA_DIR ?? 'media',
  trustProxy: env.TRUST_PROXY === '1',
  waitTimeoutMs: num(env.WAIT_TIMEOUT_MS, 30_000),
  graceMs: num(env.GRACE_MS, 15_000),
  emptyTtlMs: num(env.EMPTY_TTL_MS, 10 * 60_000),
  maxRooms: num(env.MAX_ROOMS, 500),
  // Rooms one IP may create in a row (then one every 30 s). The e2e tests create many from localhost.
  createBurst: num(env.CREATE_BURST, 10),
  resolveTitles: env.RESOLVE_TITLES !== '0',
});

console.log(`Mellon écoute sur http://${env.HOST ?? '127.0.0.1'}:${server.port}`);

// systemd envoie SIGTERM à l'arrêt : on ferme proprement.
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, async () => {
    console.log(`${sig} reçu, arrêt…`);
    await server.close();
    process.exit(0);
  });
}
