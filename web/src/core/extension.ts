/**
 * Dialogue avec l'extension Mellon, quand elle est installée (voir extension/src/bridge.ts).
 *
 * Avec l'extension, la page du salon ne se connecte pas elle-même : elle passe par le
 * service worker, qui partage UNE connexion entre cette page et les onglets Netflix,
 * Prime… reliés au même salon. Connecté sur le site = connecté dans l'extension, et
 * c'est la même personne dans la liste des participants.
 */
import type { SocketLike } from './client.ts';

type ExtMsg = { source: 'mellon-extension'; type: string; id?: string; reqId?: string; data?: string; dead?: boolean; session?: unknown; contentId?: string | null };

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

/**
 * La place déjà ouverte dans ce navigateur pour ce salon (onglet Netflix…), s'il y en a une.
 * Le délai est large : un service worker endormi met parfois plus d'une seconde à répondre,
 * et sans réponse on rejoindrait le salon une deuxième fois (autre clientId).
 */
export function extensionSession(room: string, timeoutMs = 3000): Promise<ExtensionSession | null> {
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

/** Demande à l'extension d'ouvrir ce lien dans un onglet relié à notre place. null : pas de réponse. */
export function openOnPlatform(url: string, binding: ExtensionSession, timeoutMs = 5000): Promise<{ ok: boolean; error?: string } | null> {
  return new Promise((resolve) => {
    const stop = listen((m) => {
      if (m.type !== 'opened') return;
      done({ ok: !!(m as { ok?: boolean }).ok, error: (m as { error?: string }).error });
    });
    const timer = setTimeout(() => done(null), timeoutMs);
    function done(r: { ok: boolean; error?: string } | null): void {
      stop();
      clearTimeout(timer);
      resolve(r);
    }
    post({ type: 'open', url, binding });
  });
}

/** Un « WebSocket » qui passe par l'extension. Même forme qu'un vrai, pour MellonClient. */
export class ExtensionSocket implements SocketLike {
  readyState = 0; // CONNECTING
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  /** Un autre onglet de la place (YouTube…) lit la vidéo du salon : son identifiant, sinon null. */
  onelsewhere: ((contentId: string | null) => void) | null = null;
  private readonly id = newId();
  private readonly stop: () => void;

  private lastSeen = Date.now();
  private probed = false;
  private probedAt = 0;
  private readonly watchdog: ReturnType<typeof setInterval>;

  /**
   * `onDead` : l'extension ne répond plus (rechargée, désactivée) — le site se connectera seul.
   * `rename` : pseudo que l'on vient de choisir (✎), qui remplace celui de la place.
   */
  constructor(room: string, clientId: string, onDead: () => void, rename?: string) {
    this.stop = listen((m) => {
      if (m.id !== this.id) return;
      this.lastSeen = Date.now();
      this.probed = false;
      if (m.type === 'hub-alive') return;
      if (m.type === 'hub-open') { this.readyState = 1; this.onopen?.(); }
      else if (m.type === 'hub-msg') this.onmessage?.({ data: m.data });
      else if (m.type === 'hub-elsewhere') this.onelsewhere?.(typeof m.contentId === 'string' ? m.contentId : null);
      else if (m.type === 'hub-close') { if (m.dead) onDead(); this.finish(); }
    });
    // Le pont peut aussi disparaître sans rien dire (Firefox détruit les scripts de contenu
    // d'une extension mise à jour). Un simple silence ne suffit pas à le croire mort : dans
    // un onglet en arrière-plan, le navigateur ralentit les minuteries (pings toutes les
    // minutes au lieu de 10 s), et se connecter seul éjecterait l'onglet Netflix de la place.
    // Après un silence, on demande donc au pont s'il est là ; pas de réponse au tour
    // suivant → connexion directe.
    this.watchdog = setInterval(() => {
      if (Date.now() - this.lastSeen <= (this.readyState === 1 ? 30_000 : 10_000)) return;
      if (!this.probed) {
        this.probed = true;
        this.probedAt = Date.now();
        post({ type: 'hub-probe', id: this.id });
      } else if (Date.now() - this.probedAt >= 2000) {
        onDead();
        this.close();
      }
    }, 2000);
    post({ type: 'hub-open', id: this.id, room, clientId, rename });
  }

  send(data: string): void { if (this.readyState === 1) post({ type: 'hub-send', id: this.id, data }); }

  /** « Revenir au lecteur du site » : les onglets de plateforme de la place lâchent la vidéo. */
  takeover(): void { if (this.readyState === 1) post({ type: 'hub-takeover', id: this.id }); }

  close(): void {
    post({ type: 'hub-close', id: this.id });
    this.finish();
  }

  private finish(): void {
    if (this.readyState === 3) return;
    this.readyState = 3; // CLOSED
    clearInterval(this.watchdog);
    this.onelsewhere?.(null);
    this.stop();
    this.onclose?.();
  }
}
