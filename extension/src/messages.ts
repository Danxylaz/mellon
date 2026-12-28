/**
 * Messages internes à l'extension (entre ses morceaux, jamais sur le réseau).
 *
 *   site Mellon ──postMessage──▶ bridge.ts ──runtime.sendMessage──▶ background.ts
 *   popup.ts ─────────────────────runtime.sendMessage──────────────▶ background.ts
 *   content.ts ◀──────port « ctl » (liaison, URL de l'onglet)──────▶ background.ts
 *   content.ts ◀──────port « ws » (socket virtuel)─────────────────▶ background.ts ◀──wss──▶ serveur
 *   site Mellon ◀─postMessage─▶ bridge.ts ◀──port « ws »──────────▶ background.ts   (une connexion par place)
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
  /** Relié tout seul (l'onglet a rejoint la place ouverte ailleurs dans le navigateur). */
  auto?: boolean;
}

/** Messages ponctuels vers le service worker (runtime.sendMessage). */
export type Request =
  /** Depuis le site : ouvrir la plateforme dans un nouvel onglet relié au salon. */
  | { t: 'open'; url: string; binding: Binding }
  /** Depuis le popup : relier (ou délier) un onglet existant. */
  | { t: 'bind'; tabId: number; binding: Binding; inject: boolean }
  | { t: 'unbind'; tabId: number }
  | { t: 'tabState'; tabId: number }
  /** Depuis le site : la place déjà ouverte dans ce navigateur pour ce salon, s'il y en a une. */
  | { t: 'session'; room: string }
  /** Depuis le panneau d'un onglet de plateforme non relié (lobby.ts). */
  | { t: 'lobby' }
  | { t: 'join'; server: string; room: string; name: string; auto?: boolean }
  | { t: 'create'; name: string }
  /** Le salon regarde un autre épisode : emmener cet onglet sur la bonne page. */
  | { t: 'navigate'; url: string; key: string }
  /** Une version plus récente de l'extension est-elle annoncée par ce serveur ? */
  | { t: 'updateInfo'; server: string };

/** Réponse à « updateInfo » : null si à jour (ou serveur injoignable). */
export interface UpdateInfo {
  installed: string;
  latest: string;
  /** Page du site qui explique comment mettre à jour (lien absolu). */
  page: string;
}

export interface LobbyState {
  /** Places connectées dans ce navigateur. */
  sessions: Session[];
  /** Salon (« serveur|code ») que l'onglet a quitté : il ne le rejoint plus tout seul. */
  left: string | null;
  name: string;
  collapsed: boolean;
}

/** Une place ouverte dans un salon (connexion partagée par les onglets, voir hub.ts). */
export interface Session extends Binding {
  connected: boolean;
}

export interface TabState {
  binding: Binding | null;
  /** Un cadre de l'onglet a trouvé la vidéo et porte la session. */
  active: boolean;
  /** Au moins un script de contenu Mellon tourne dans l'onglet. */
  injected: boolean;
  adapter: string | null;
  /** La place de l'onglet dans le salon est connectée au serveur. */
  connected: boolean;
  /** Places ouvertes dans ce navigateur (pour relier l'onglet en un clic). */
  sessions: Session[];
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

/**
 * Port « ws » : un socket virtuel branché sur la connexion partagée de la place
 * (room + clientId) — voir hub.ts. Utilisé par les plateformes ET par le site.
 */
export type WsUp =
  /** `rename` : pseudo que l'onglet vient de choisir (bouton ✎ du site), qui remplace celui de la place. */
  | { t: 'open'; url: string; room: string; clientId: string; rename?: string }
  | { t: 'send'; data: string }
  /** Depuis le site : « Revenir au lecteur du site », les onglets de plateforme de la place lâchent la vidéo. */
  | { t: 'takeover' };
export type WsDown =
  | { t: 'open' }
  | { t: 'msg'; data: string }
  | { t: 'close' }
  /**
   * Vers le site seulement : un autre onglet de la même place (YouTube…) lit la vidéo du
   * salon (`contentId`), ou plus personne (null). Le site retire alors son propre lecteur.
   */
  | { t: 'elsewhere'; contentId: string | null };
