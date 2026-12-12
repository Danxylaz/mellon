/**
 * Dialogue avec l'extension Mellon, quand elle est installée (voir extension/src/bridge.ts).
 *
 * Avec l'extension, la page du salon ne se connecte pas elle-même : elle passe par le
 * service worker, qui partage UNE connexion entre cette page et les onglets Netflix,
 * Prime… reliés au même salon. Connecté sur le site = connecté dans l'extension, et
 * c'est la même personne dans la liste des participants.
 */
import type { SocketLike } from './client.ts';

type ExtMsg = { source: 'mellon-extension'; type: string; id?: string; reqId?: string; data?: string; dead?: boolean; session?: unknown };

/** Le pont de l'extension est là et sait partager la connexion. */
export const hasExtensionHub = () => document.documentElement.dataset.mellonHub === '1';

const listen = (cb: (m: ExtMsg) => void) => {
  const fn = (e: MessageEvent) => {
    if (e.source !== window || e.origin !== location.origin) return;
    const m = e.data as ExtMsg | null;
    if (m?.source === 'mellon-extension') cb(m);
  };
  window.addEventListener('message', fn);
  return () => window.removeEventListener('message', fn);
};

const post = (m: Record<string, unknown>) => window.postMessage({ source: 'mellon-site', ...m }, location.origin);
const newId = () => Math.random().toString(36).slice(2) + Date.now().toString(36);

export interface ExtensionSession {
  room: string;
  name: string;
  clientId: string;
  hostToken?: string;
}

/** La place déjà ouverte dans ce navigateur pour ce salon (onglet Netflix…), s'il y en a une. */
export function extensionSession(room: string, timeoutMs = 800): Promise<ExtensionSession | null> {
  if (!hasExtensionHub()) return Promise.resolve(null);
  const reqId = newId();
  return new Promise((resolve) => {
    const stop = listen((m) => {
      if (m.type !== 'session' || m.reqId !== reqId) return;
      done(m.session as ExtensionSession | null);
    });
    const timer = setTimeout(() => done(null), timeoutMs);
    function done(s: ExtensionSession | null): void {
      stop();
      clearTimeout(timer);
      resolve(s && typeof s.clientId === 'string' && typeof s.name === 'string' ? s : null);
    }
    post({ type: 'session', reqId, room });
  });
}

/** Un « WebSocket » qui passe par l'extension. Même forme qu'un vrai, pour MellonClient. */
export class ExtensionSocket implements SocketLike {
  readyState = 0; // CONNECTING
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  private readonly id = newId();
  private readonly stop: () => void;

  private lastSeen = Date.now();
  private readonly watchdog: ReturnType<typeof setInterval>;

  /**
   * `onDead` : l'extension ne répond plus (rechargée, désactivée) — le site se connectera seul.
   * `rename` : pseudo que l'on vient de choisir (✎), qui remplace celui de la place.
   */
  constructor(room: string, clientId: string, onDead: () => void, rename?: string) {
    this.stop = listen((m) => {
      if (m.id !== this.id) return;
      this.lastSeen = Date.now();
      if (m.type === 'hub-open') { this.readyState = 1; this.onopen?.(); }
      else if (m.type === 'hub-msg') this.onmessage?.({ data: m.data });
      else if (m.type === 'hub-close') { if (m.dead) onDead(); this.finish(); }
    });
    // Le pont peut aussi disparaître sans rien dire (Firefox détruit les scripts de contenu
    // d'une extension mise à jour) : pas d'ouverture en 10 s, ou plus rien pendant 30 s
    // alors que MellonClient pingue toutes les 10 s → on passe à une connexion directe.
    this.watchdog = setInterval(() => {
      if (Date.now() - this.lastSeen > (this.readyState === 1 ? 30_000 : 10_000)) {
        onDead();
        this.close();
      }
    }, 2000);
    post({ type: 'hub-open', id: this.id, room, clientId, rename });
  }

  send(data: string): void { if (this.readyState === 1) post({ type: 'hub-send', id: this.id, data }); }

  close(): void {
    post({ type: 'hub-close', id: this.id });
    this.finish();
  }

  private finish(): void {
    if (this.readyState === 3) return;
    this.readyState = 3; // CLOSED
    clearInterval(this.watchdog);
    this.stop();
    this.onclose?.();
  }
}
