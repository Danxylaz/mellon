/**
 * Messages internes à l'extension (entre ses morceaux, jamais sur le réseau).
 *
 *   site Mellon ──postMessage──▶ bridge.ts ──runtime.sendMessage──▶ background.ts
 *   popup.ts ─────────────────────runtime.sendMessage──────────────▶ background.ts
 *   content.ts ◀──────port « ctl » (liaison, URL de l'onglet)──────▶ background.ts
 *   content.ts ◀──────port « ws » (relais WebSocket)───────────────▶ background.ts ◀──wss──▶ serveur
 */

/** À quel salon un onglet est relié. Gardé par le service worker, par onglet. */
export interface Binding {
  /** Origine du serveur Mellon, ex. https://mellon.grpbingo.win */
  server: string;
  room: string;
  name: string;
  /** Identité dans le salon. Reprise du site quand on vient de lui (même personne). */
  clientId: string;
  hostToken?: string;
}

/** Messages ponctuels vers le service worker (runtime.sendMessage). */
export type Request =
  /** Depuis le site : ouvrir la plateforme dans un nouvel onglet relié au salon. */
  | { t: 'open'; url: string; binding: Binding }
  /** Depuis le popup : relier (ou délier) un onglet existant. */
  | { t: 'bind'; tabId: number; binding: Binding; inject: boolean }
  | { t: 'unbind'; tabId: number }
  | { t: 'tabState'; tabId: number }
  /** Une version plus récente de l'extension est-elle annoncée par ce serveur ? */
  | { t: 'updateInfo'; server: string };

/** Réponse à « updateInfo » : null si à jour (ou serveur injoignable). */
export interface UpdateInfo {
  installed: string;
  latest: string;
  /** Page du site qui explique comment mettre à jour (lien absolu). */
  page: string;
}

export interface TabState {
  binding: Binding | null;
  /** Un cadre de l'onglet a trouvé la vidéo et porte la session. */
  active: boolean;
  /** Au moins un script de contenu Mellon tourne dans l'onglet. */
  injected: boolean;
  adapter: string | null;
}

/** Port « ctl » : service worker → script de contenu. */
export type CtlDown =
  | { t: 'binding'; binding: Binding | null; tabUrl: string; tabTitle: string }
  | { t: 'tabUrl'; url: string; title: string }
  /** Réponse à une demande de session : un seul cadre par onglet la porte. */
  | { t: 'granted'; ok: boolean };

/** Port « ctl » : script de contenu → service worker. */
export type CtlUp =
  | { t: 'claim'; adapter: string }
  | { t: 'release' }
  | { t: 'leave' };

/** Port « ws » : relais d'un WebSocket. */
export type WsUp = { t: 'open'; url: string } | { t: 'send'; data: string };
export type WsDown = { t: 'open' } | { t: 'msg'; data: string } | { t: 'close' };
