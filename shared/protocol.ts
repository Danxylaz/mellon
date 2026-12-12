/**
 * Protocole Mellon : les messages échangés sur le WebSocket.
 *
 * Ce fichier est importé par le serveur, le site et l'extension : si un message
 * change de forme, TypeScript signale tous les endroits à adapter.
 *
 * Convention : chaque message a un champ `t` (type). Les temps « horloge » sont
 * en millisecondes, *dans l'horloge du serveur* (voir shared/clock.ts) ; les
 * positions dans la vidéo sont en secondes.
 */

export const PROTOCOL_VERSION = 1;

export const LIMITS = {
  nameMax: 24,
  chatMax: 500,
  chatHistory: 100,
  roomMembersMax: 50,
} as const;

export const SYNC = {
  /** Écart (s) au-delà duquel un client se recale tout seul. */
  driftThreshold: 1.0,
  /** Écart (s) toléré quand on applique une commande explicite (play, seek…). */
  commandThreshold: 0.5,
  /** Durée (ms) d'une mise en mémoire tampon avant de la signaler aux autres. */
  bufferDebounceMs: 1000,
  /** Combien de temps (ms) on attend quelqu'un qui bufferise avant de repartir sans lui. */
  waitTimeoutMs: 30_000,
} as const;

/** Qui peut contrôler la lecture. */
export type ControlMode = 'host' | 'all';

/** D'où vient la vidéo. youtube/file : lecteur intégré au site. Les autres : extension. */
export type SourceKind = 'youtube' | 'file' | 'netflix' | 'prime' | 'crunchyroll' | 'disney' | 'generic';

export interface MediaSource {
  kind: SourceKind;
  /** Identifiant du contenu : id YouTube, chemin du fichier, id d'épisode… */
  id: string;
  title?: string;
  /** Lien d'origine (pour les plateformes : la page où regarder). */
  url?: string;
}

/**
 * État de lecture de référence. Pour connaître la position « maintenant » :
 *   playing ? position + (now - updatedAt)/1000 * rate : position
 * (voir shared/playback.ts). `seq` augmente à chaque changement.
 */
export interface PlaybackState {
  playing: boolean;
  position: number;
  rate: number;
  updatedAt: number;
  seq: number;
}

export type MemberStatus = 'loading' | 'ready' | 'buffering' | 'ad';
export type ClientKind = 'web' | 'extension';

export interface MemberInfo {
  id: string;
  name: string;
  isHost: boolean;
  status: MemberStatus;
  /** Ce que le membre regarde réellement (pour détecter « pas le même épisode »). */
  contentId: string | null;
  client: ClientKind;
  /** false pendant le court délai de grâce après une déconnexion. */
  connected: boolean;
}

export interface WaitingInfo {
  since: number;
  deadline: number;
  /** Ids des membres qu'on attend. */
  blockers: string[];
}

export interface RoomSnapshot {
  code: string;
  mode: ControlMode;
  source: MediaSource | null;
  playback: PlaybackState;
  /** Intention de lecture : true pendant une attente (playback.playing est alors false). */
  intentPlaying: boolean;
  waiting: WaitingInfo | null;
  hostId: string | null;
  members: MemberInfo[];
}

export interface ChatMessage {
  id: string;
  at: number;
  from: string | null;
  name: string;
  text: string;
  system?: boolean;
}

export type ControlAction = 'play' | 'pause' | 'seek' | 'rate';

// ---------------------------------------------------------------- client → serveur

export type ClientMessage =
  | {
      t: 'hello';
      v: number;
      room: string;
      name: string;
      /** Identifiant stable par onglet : permet de se reconnecter sans « quitter/rejoindre ». */
      clientId: string;
      hostToken?: string;
      client: ClientKind;
    }
  | { t: 'ping'; c: number }
  | {
      t: 'control';
      action: ControlAction;
      /** Position (s) au moment de l'action… */
      position: number;
      /** …et ce moment, en horloge serveur. Le serveur extrapole avec ça. */
      at: number;
      rate?: number;
      /** Dernier `seq` vu par le client (détection des conflits). */
      baseSeq: number;
    }
  | { t: 'status'; status: MemberStatus; contentId: string | null }
  | { t: 'source'; source: MediaSource }
  /**
   * Compléter le titre de la vidéo en cours quand le serveur ne peut pas le trouver
   * (Netflix…) : l'extension, qui voit le lecteur, l'envoie. Accepté seulement d'un
   * membre qui regarde ce contenu, et seulement si le titre manque encore.
   */
  | { t: 'title'; title: string }
  | { t: 'chat'; text: string }
  /** Changer de pseudo en cours de route (synchronisé entre le site et l'extension). */
  | { t: 'rename'; name: string }
  | { t: 'mode'; mode: ControlMode }
  | { t: 'forceResume' }
  | { t: 'transferHost'; to: string };

// ---------------------------------------------------------------- serveur → client

export type ServerMessage =
  | {
      t: 'welcome';
      you: string;
      room: RoomSnapshot;
      chat: ChatMessage[];
    }
  | { t: 'pong'; c: number; s: number }
  | { t: 'room'; room: RoomSnapshot; cause: RoomChangeCause; by: string | null }
  | { t: 'chat'; msg: ChatMessage }
  /** Information non bloquante (ex. « seul l'hôte contrôle »). */
  | { t: 'notice'; code: NoticeCode; message: string }
  /** Erreur fatale : le serveur ferme la connexion juste après. */
  | { t: 'error'; code: ErrorCode; message: string };

export type RoomChangeCause =
  | 'join' | 'leave' | 'members' | 'control' | 'status' | 'wait' | 'resume'
  | 'source' | 'meta' | 'mode' | 'host';

export type NoticeCode = 'not_allowed' | 'conflict' | 'rate_limited' | 'invalid';
export type ErrorCode = 'bad_version' | 'room_not_found' | 'room_full' | 'bad_hello' | 'flood' | 'replaced';

/** Codes de salon : sans 0/O ni 1/I/L pour pouvoir les dicter. */
export const ROOM_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const ROOM_CODE_LENGTH = 6;
export const ROOM_CODE_RE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/;
