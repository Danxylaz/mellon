/**
 * Page d'un salon : lecteur, participants, chat.
 *
 * Flux : on demande un pseudo → on se connecte (MellonClient) → à chaque état du salon
 * reçu, on redessine l'interface et, si la vidéo a changé, on recrée le lecteur et on
 * le branche sur le moteur de synchronisation (SyncEngine).
 */
import { PLATFORM_LABEL, parsePlatformUrl } from '../../shared/platforms.ts';
import type { ChatMessage, MediaSource, MemberInfo, MemberStatus, RoomChangeCause, RoomSnapshot } from '../../shared/protocol.ts';
import { MellonClient, type SocketLike } from './core/client.ts';
import { ExtensionSocket, extensionSession, hasExtensionHub, openOnPlatform } from './core/extension.ts';
import type { Player } from './core/player.ts';
import { SyncEngine } from './core/sync-engine.ts';
import { Html5Player } from './players/html5.ts';
import { YouTubePlayer } from './players/youtube.ts';
import { currentNick, setNick, syncNick } from './nickname.ts';
import { $, cleanNick, extractRoomCode, hueFor, formatSize, formatTime, h, linkify, randomId, store, toast } from './ui.ts';
import { parseYouTube } from './youtube-url.ts';
import { isOutdated, type ExtensionInfo } from '../../shared/version.ts';

const code = extractRoomCode(location.pathname) ?? '';
const playerBox = $('player');
const emptyBox = $('empty');
const banner = $('banner');
const messages = $<HTMLOListElement>('messages');
const sourceDialog = $<HTMLDialogElement>('source-dialog');

const STATUS_LABEL: Record<MemberStatus, string> = {
  loading: 'chargement…',
  ready: 'prêt',
  buffering: 'mise en mémoire tampon…',
  ad: 'publicité en cours',
};

let client: MellonClient;
let myName = '';
let myClientId = '';
let engine: SyncEngine;
let player: Player | null = null;
let currentKey: string | null = null;
let loadGeneration = 0;
/** Position de départ demandée dans un lien YouTube (…&t=90), appliquée une fois la vidéo choisie. */
let pendingStart: { key: string; seconds: number } | null = null;

const sourceKey = (s: MediaSource | null) => (s ? `${s.kind}:${s.id}` : null);

main().catch((err) => fatal(err instanceof Error ? err.message : String(err)));

async function main(): Promise<void> {
  $('room-code').textContent = code;
  document.title = `${code} · Mellon`;
  setupNameDialog();
  // Pseudo changé ailleurs (autre onglet, extension) : on le prend, même en plein salon.
  syncNick((name) => {
    if (client) applyName(name);
    else if (!nameEdited) $<HTMLInputElement>('name-input').value = name;
  });

  const res = code ? await fetch(`/api/rooms/${code}`) : null;
  if (!res || res.status === 404) return fatal("Ce salon n'existe pas (ou plus). Les salons vides disparaissent au bout de quelques minutes.");
  const info = (await res.json()) as { members: number };

  // Le pseudo n'est demandé qu'une fois : ensuite on reprend celui enregistré dans ce
  // navigateur (on peut le changer avec le bouton ✎ à côté de son nom). Sans ce clic, le
  // navigateur peut refuser de lancer la vidéo avec le son : le bouton « Rejoindre la
  // lecture » s'affiche alors (voir onAutoplayBlocked).
  //
  // Avec l'extension, on reprend la place déjà ouverte dans ce navigateur pour ce salon
  // (onglet Netflix relié…) : même membre et une seule connexion partagée. Le pseudo est
  // celui de partout (synchronisé avec l'extension, voir nickname.ts) ; s'il a changé
  // depuis, la place est renommée une fois connectée.
  const existing = await extensionSession(code);
  const saved = cleanNick(currentNick()?.name ?? existing?.name ?? '');
  const name = saved || await askName(info.members);
  myName = name;

  let clientId = existing?.clientId ?? store.get('mellon.clientId', true);
  if (!clientId) clientId = randomId();
  store.set('mellon.clientId', clientId, true);
  myClientId = clientId;
  if (existing?.hostToken && !store.get(`mellon.host.${code}`)) store.set(`mellon.host.${code}`, existing.hostToken);

  // Si l'extension cesse de répondre (rechargée, désactivée), on se connecte seul.
  let viaExtension = hasExtensionHub();
  client = new MellonClient({
    url: `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`,
    socket: (url) => {
      if (!viaExtension) return new WebSocket(url) as unknown as SocketLike;
      return new ExtensionSocket(code, clientId, () => { viaExtension = false; });
    },
    room: code,
    name,
    clientId,
    hostToken: store.get(`mellon.host.${code}`) ?? undefined,
    client: 'web',
  });

  engine = new SyncEngine(client, {
    onAutoplayBlocked: (blocked) => { $('unblock').hidden = !blocked; },
    onRefused: (msg) => toast(msg),
  });

  client.on('history', (msgs) => { messages.replaceChildren(); msgs.forEach(addMessage); });
  client.on('chat', addMessage);
  client.on('notice', (msg) => toast(msg));
  client.on('fatal', (msg, errCode) => (errCode === 'replaced' ? handedOff() : fatal(msg)));
  client.on('connection', (state) => {
    $('conn').dataset.state = state;
    $('conn').title = state === 'open' ? 'Connecté' : state === 'connecting' ? 'Connexion…' : 'Déconnecté';
    renderBanner();
  });
  client.on('room', onRoom);
  client.connect();

  setupChat();
  setupInvite();
  $('unblock').addEventListener('click', () => engine.userResume());
  $('change-source').addEventListener('click', () => openSourceDialog());
  $('source-close').addEventListener('click', () => sourceDialog.close());
  setInterval(renderBanner, 1000); // compte à rebours de l'attente
}

// ------------------------------------------------------------------ pseudo

/** Que faire du pseudo validé dans le dialogue (entrée dans le salon, ou changement). */
let onNameChosen: ((name: string) => void) | null = null;
/** Le dialogue d'entrée est obligatoire ; celui de changement peut être annulé. */
let nameRequired = true;
/** L'utilisateur a commencé à taper : on n'écrase plus le champ avec le pseudo de l'extension. */
let nameEdited = false;

function setupNameDialog(): void {
  const dialog = $<HTMLDialogElement>('name-dialog');
  const input = $<HTMLInputElement>('name-input');
  dialog.addEventListener('cancel', (e) => { if (nameRequired) e.preventDefault(); }); // Échap
  input.addEventListener('input', () => { nameEdited = true; });
  $('name-cancel').addEventListener('click', () => dialog.close());
  $('name-form').addEventListener('submit', (e) => {
    const name = cleanNick(input.value);
    if (!name) {
      e.preventDefault(); // que des espaces : le dialogue reste ouvert
      input.value = '';
      return;
    }
    setNick(name);
    onNameChosen?.(name);
  });
}

function askName(present: number): Promise<string> {
  $<HTMLInputElement>('name-input').value = currentNick()?.name ?? '';
  $('name-hint').textContent = present === 0 ? 'Tu es le premier arrivé.' : present === 1 ? 'Une personne est déjà là.' : `${present} personnes sont déjà là.`;
  $<HTMLDialogElement>('name-dialog').showModal();
  return new Promise((resolve) => { onNameChosen = resolve; });
}

function openRenameDialog(): void {
  nameRequired = false;
  onNameChosen = applyName;
  $('name-title').textContent = 'Changer de pseudo';
  $('name-hint').textContent = 'Il change aussi dans l’extension Mellon et dans tes autres onglets.';
  $('name-submit').textContent = 'Valider';
  $('name-cancel').hidden = false;
  const input = $<HTMLInputElement>('name-input');
  input.value = myName;
  $<HTMLDialogElement>('name-dialog').showModal();
  input.select();
}

function applyName(name: string): void {
  myName = name;
  client.rename(name);
}

// ------------------------------------------------------------------ état du salon

function onRoom(room: RoomSnapshot, cause: RoomChangeCause, by: string | null): void {
  const key = sourceKey(room.source);
  // cause 'source' : on recharge même si c'est la même vidéo (le serveur a tout remis à zéro).
  if (key !== currentKey || cause === 'source') void loadSource(room.source);
  if (cause === 'source' && by === client.you && pendingStart?.key === key) {
    client.control('seek', pendingStart.seconds);
  }
  if (cause === 'source') pendingStart = null;

  renderMembers(room);
  renderMode(room);
  renderNowPlaying(room);
  renderBanner();
  $('change-source').hidden = !room.source || !client.canControl;
  if (!room.source) renderEmpty();
}

async function loadSource(source: MediaSource | null): Promise<void> {
  const generation = ++loadGeneration;
  currentKey = sourceKey(source);
  engine.detach();
  player?.destroy();
  player = null;
  playerBox.replaceChildren();
  emptyBox.hidden = !!source;
  if (!source) return renderEmpty();
  sourceDialog.close();

  try {
    let p: Player;
    if (source.kind === 'youtube') {
      p = await YouTubePlayer.create(playerBox, source.id, (msg) => playerError(msg));
    } else if (source.kind === 'file') {
      const video = h('video', {
        controls: true, playsInline: true, preload: 'auto',
        src: `/media/${source.id.split('/').map(encodeURIComponent).join('/')}?room=${code}`,
      });
      playerBox.replaceChildren(video);
      p = await Html5Player.create(video);
    } else {
      // Netflix, Prime… : pas de lecteur sur le site, c'est l'extension qui synchronise.
      return renderPlatform(source);
    }
    if (generation !== loadGeneration) return p.destroy(); // une autre vidéo a été choisie entre-temps
    player = p;
    engine.attach(p, currentKey);
  } catch (err) {
    if (generation === loadGeneration) playerError(err instanceof Error ? err.message : String(err));
  }
}

/**
 * Source sur une plateforme : chacun la regarde dans un onglet de la plateforme, avec
 * son compte, et l'extension synchronise. Le bouton demande à l'extension d'ouvrir cet
 * onglet en lui confiant NOTRE place dans le salon (même clientId, même jeton d'hôte) :
 * on reste une seule personne dans la liste. Les deux onglets partagent la même connexion,
 * tenue par le service worker (voir extension/src/hub.ts) : cette page reste connectée.
 */
function renderPlatform(source: MediaSource): void {
  const where = source.kind === 'generic' ? (source.title || 'un autre site') : PLATFORM_LABEL[source.kind] ?? source.kind;
  const hasExtension = !!document.documentElement.dataset.mellonExtension;
  const status = h('p', { class: 'muted', role: 'status' });
  const body: (Node | string)[] = [
    h('p', { class: 'platform-title' }, source.title && source.kind !== 'generic' ? `« ${source.title} » sur ${where}` : `Ce salon regarde sur ${where}.`),
    h('p', { class: 'muted' }, 'Chacun regarde dans son navigateur, avec son propre compte ; l’extension Mellon synchronise la lecture et affiche le chat par-dessus la vidéo.'),
  ];
  if (hasExtension && source.url) {
    body.push(h('button', {
      class: 'btn primary', type: 'button',
      onclick: async () => {
        status.textContent = 'Ouverture…';
        const r = await openOnPlatform(source.url!, { room: code, name: myName, clientId: myClientId, hostToken: store.get(`mellon.host.${code}`) ?? undefined });
        status.textContent = !r
          ? 'L’extension ne répond pas : recharge la page.'
          : !r.ok
            ? r.error ?? 'Impossible d’ouvrir l’onglet.'
            : source.kind === 'generic'
              ? 'Onglet ouvert. Clique sur l’icône Mellon dans cet onglet, puis « Activer sur cette page ».'
              : 'Onglet ouvert : lance la lecture, Mellon s’occupe du reste.';
      },
    }, `Ouvrir ${source.kind === 'generic' ? 'la page' : `sur ${where}`} et synchroniser`), status);
  } else if (!hasExtension) {
    body.push(h('a', { class: 'btn primary', href: '/extension' }, 'Installer l’extension Mellon'),
      h('p', { class: 'muted' }, 'Une fois installée, recharge cette page.'));
  }
  const box = h('div', {}, ...body);
  playerBox.replaceChildren(h('div', { class: 'player-message platform' }, box));
  if (hasExtension) void warnOutdatedExtension(box);
}

/** L'extension installée est plus ancienne que celle du serveur : on propose la mise à jour. */
async function warnOutdatedExtension(box: HTMLElement): Promise<void> {
  const installed = document.documentElement.dataset.mellonExtension;
  const info = await fetch('/api/extension').then((r) => (r.ok ? r.json() as Promise<ExtensionInfo> : null)).catch(() => null);
  if (!installed || !info || !isOutdated(installed, info.version) || !box.isConnected) return;
  box.append(h('p', { class: 'muted' }, `Ton extension Mellon (${installed}) n’est pas à jour (dernière : ${info.version}). `,
    h('a', { href: '/extension' }, 'Mettre à jour')));
}

/** Notre place dans le salon a été reprise par l'extension (ou un autre onglet). */
function handedOff(): void {
  engine.detach();
  player?.destroy();
  player = null;
  for (const d of document.querySelectorAll('dialog')) d.close();
  $('room').replaceWith(h('main', { class: 'gone' },
    h('h1', {}, 'Tu es dans un autre onglet'),
    h('p', { class: 'muted' }, 'Ta place dans le salon est passée dans un autre onglet (par exemple celui de la plateforme, avec l’extension Mellon). Le chat continue là-bas.'),
    h('button', { class: 'btn primary', type: 'button', onclick: () => location.reload() }, 'Reprendre ici')));
}

function playerError(message: string): void {
  // Le lecteur est inutilisable : on le débranche (on repasse en « chargement » ; les autres
  // continueront sans nous au bout du délai d'attente).
  engine.detach();
  player?.destroy();
  player = null;
  playerBox.replaceChildren(h('div', { class: 'player-message' }, h('p', {}, message)));
}

// ------------------------------------------------------------------ rendu

function renderMembers(room: RoomSnapshot): void {
  const list = $('members');
  const connected = room.members.filter((m) => m.connected).length;
  $('member-count').textContent = `· ${connected}`;
  const amHost = room.hostId === client.you;
  list.replaceChildren(...room.members.map((m) => memberItem(m, amHost)));
}

function memberItem(m: MemberInfo, amHost: boolean): HTMLLIElement {
  const me = m.id === client.you;
  const statusText = !m.connected ? 'reconnexion…' : STATUS_LABEL[m.status] + (m.client === 'extension' ? ' · extension' : '');
  const avatar = h('span', { class: 'avatar', 'aria-hidden': 'true' }, [...m.name][0]!.toUpperCase());
  avatar.style.setProperty('--hue', hueFor(m.name));
  return h('li', { class: `member${m.connected ? '' : ' offline'}` },
    avatar,
    h('span', { class: 'member-main' },
      h('span', { class: 'member-name' }, m.name, me ? h('span', { class: 'you' }, ' (toi)') : null,
),
      h('span', { class: 'member-status' }, h('span', { class: `dot ${m.connected ? m.status : 'offline'}` }), statusText)),
    m.isHost ? h('span', { class: 'tag', title: 'Hôte du salon' }, 'hôte') : null,
    me
      ? h('button', {
          class: 'icon-btn rename', type: 'button', title: 'Changer de pseudo', 'aria-label': 'Changer de pseudo',
          onclick: openRenameDialog,
        }, '✎')
      : null,
    amHost && !me && m.connected
      ? h('button', {
          class: 'icon-btn', type: 'button', title: `Passer la main à ${m.name}`, 'aria-label': `Passer la main à ${m.name}`,
          onclick: () => client.transferHost(m.id),
        }, '⇄')
      : null,
  );
}

function renderMode(room: RoomSnapshot): void {
  const box = $('mode');
  if (room.hostId === client.you) {
    const btn = (mode: 'host' | 'all', label: string) =>
      h('button', { type: 'button', 'aria-pressed': String(room.mode === mode), onclick: () => client.setMode(mode) }, label);
    box.replaceChildren('Qui contrôle la lecture ?', h('div', { class: 'segmented' }, btn('host', 'Moi seul'), btn('all', 'Tout le monde')));
  } else {
    box.textContent = room.mode === 'host' ? 'Seul l’hôte contrôle la lecture.' : 'Tout le monde peut contrôler la lecture.';
  }
}

function renderNowPlaying(room: RoomSnapshot): void {
  const el = $('now-playing');
  const s = room.source;
  if (!s) return void el.replaceChildren();
  const label = s.kind === 'youtube' ? 'YouTube' : s.kind === 'file' ? 'Vidéo du serveur' : PLATFORM_LABEL[s.kind] ?? s.kind;
  el.replaceChildren(`${label} · `, h('strong', {}, s.title || s.id));
  el.title = s.title || s.id;
}

/** Bandeau d'information : connexion perdue, attente de quelqu'un, contenu différent. */
function renderBanner(): void {
  if (!client) return;
  const room = client.room;
  banner.classList.remove('error');
  if (client.state !== 'open' && room) {
    banner.classList.add('error');
    banner.replaceChildren(h('p', {}, 'Connexion perdue, reconnexion en cours…'));
    banner.hidden = false;
    return;
  }
  if (room?.waiting) {
    const names = room.waiting.blockers.map((id) => room.members.find((m) => m.id === id))
      .filter((m): m is MemberInfo => !!m)
      .map((m) => `${m.id === client.you ? 'toi' : m.name} (${STATUS_LABEL[m.status].replace('…', '')})`);
    const left = Math.max(0, Math.ceil((room.waiting.deadline - client.clock.now()) / 1000));
    banner.replaceChildren(h('p', {}, `En attente de ${names.join(', ') || '…'} — reprise automatique dans ${left} s.`));
    if (client.canControl) {
      banner.append(h('button', { class: 'btn small', type: 'button', onclick: () => client.forceResume() }, 'Continuer sans attendre'));
    }
    banner.hidden = false;
    return;
  }
  // Quelqu'un regarde-t-il autre chose ? (utile surtout avec l'extension : mauvais épisode…)
  const key = sourceKey(room?.source ?? null);
  const off = room?.members.filter((m) => m.connected && m.status !== 'loading' && m.contentId && key && m.contentId !== key) ?? [];
  if (off.length) {
    banner.replaceChildren(h('p', {}, `⚠ ${off.map((m) => m.name).join(', ')} ne regarde pas la même vidéo que le salon.`));
    banner.hidden = false;
    return;
  }
  banner.hidden = true;
}

// ------------------------------------------------------------------ choix de la vidéo

function renderEmpty(): void {
  if (!client?.room || client.room.source) return;
  emptyBox.hidden = false;
  if (client.canControl) {
    emptyBox.replaceChildren(h('div', { class: 'empty-inner' }, h('h2', {}, 'Que regarde-t-on ?'), buildPicker()));
  } else {
    emptyBox.replaceChildren(h('div', { class: 'empty-inner' },
      h('h2', {}, 'Installe-toi'),
      h('p', { class: 'muted' }, 'L’hôte va bientôt choisir une vidéo. En attendant, le chat est ouvert.')));
  }
}

function openSourceDialog(): void {
  $('source-dialog-body').replaceChildren(buildPicker());
  sourceDialog.showModal();
}

function buildPicker(): HTMLElement {
  const ytInput = h('input', { type: 'url', placeholder: 'https://www.youtube.com/watch?v=…', 'aria-label': 'Lien YouTube', required: true });
  const ytError = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const ytForm = h('form', {
    class: 'picker-row',
    onsubmit: (e: Event) => {
      e.preventDefault();
      const parsed = parseYouTube(ytInput.value);
      if (!parsed) {
        ytError.textContent = 'Ce lien ne ressemble pas à une vidéo YouTube.';
        ytError.hidden = false;
        return;
      }
      const source: MediaSource = { kind: 'youtube', id: parsed.id, url: `https://www.youtube.com/watch?v=${parsed.id}` };
      pendingStart = parsed.start ? { key: sourceKey(source)!, seconds: parsed.start } : null;
      client.setSource(source);
    },
  }, ytInput, h('button', { class: 'btn primary', type: 'submit' }, 'Regarder'));

  const pfInput = h('input', { type: 'url', placeholder: 'https://www.netflix.com/watch/…', 'aria-label': 'Lien de la plateforme', required: true });
  const pfError = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const platformForm = h('form', {
    class: 'picker-row',
    onsubmit: (e: Event) => {
      e.preventDefault();
      // Un lien YouTube collé ici marche aussi : on le joue directement sur le site.
      const yt = parseYouTube(pfInput.value);
      if (yt) return client.setSource({ kind: 'youtube', id: yt.id, url: `https://www.youtube.com/watch?v=${yt.id}` });
      const source = parsePlatformUrl(pfInput.value);
      if (!source) {
        pfError.textContent = /netflix|primevideo|amazon|crunchyroll|disneyplus/i.test(pfInput.value)
          ? 'Ouvre l’épisode ou le film sur la plateforme, puis copie le lien de la page de lecture.'
          : 'Ce n’est pas un lien valide.';
        pfError.hidden = false;
        return;
      }
      client.setSource(source);
    },
  }, pfInput, h('button', { class: 'btn primary', type: 'submit' }, 'Choisir'));

  const files = h('ul', { class: 'files' }, h('li', { class: 'hint' }, 'Chargement…'));
  void fetch(`/api/rooms/${code}/media`).then((r) => r.json()).then(({ files: list }: { files: { path: string; size: number }[] }) => {
    if (!list.length) {
      files.replaceChildren(h('li', { class: 'hint' },
        'Aucune vidéo pour l’instant. Dépose des fichiers ', h('code', {}, '.mp4'), ' ou ', h('code', {}, '.webm'),
        ' dans le dossier ', h('code', {}, 'media/'), ' du serveur.'));
      return;
    }
    files.replaceChildren(...list.map((f) => h('li', {},
      h('button', {
        type: 'button',
        onclick: () => client.setSource({ kind: 'file', id: f.path, title: f.path.replace(/\.[^.]+$/, '').split('/').pop() }),
      }, h('span', {}, f.path), h('small', {}, formatSize(f.size))))));
  }).catch(() => files.replaceChildren(h('li', { class: 'hint' }, 'Liste indisponible.')));

  return h('div', { class: 'picker' },
    h('section', { class: 'picker-section' }, h('h3', {}, 'YouTube'), ytForm, ytError),
    h('section', { class: 'picker-section' }, h('h3', {}, 'Vidéos du serveur'), files),
    h('section', { class: 'picker-section' }, h('h3', {}, 'Netflix, Prime Video, Crunchyroll, Disney+… (extension)'),
      platformForm,
      h('p', { class: 'hint' }, 'Colle le lien de la page de lecture. Chacun regarde avec son propre compte ; ',
        h('a', { href: '/extension' }, 'l’extension Mellon'), ' synchronise. Un lien d’un autre site utilise l’adaptateur générique.')),
  );
}

// ------------------------------------------------------------------ chat

function setupChat(): void {
  const form = $<HTMLFormElement>('chat-form');
  const input = $<HTMLInputElement>('chat-input');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    client.chat(text);
    input.value = '';
  });
}

function addMessage(msg: ChatMessage): void {
  // On ne fait défiler que si l'utilisateur était déjà en bas (sinon il relit l'historique).
  const atBottom = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 40;
  if (msg.system) {
    messages.append(h('li', { class: 'msg system' }, msg.text));
  } else {
    const name = h('span', { class: 'msg-name' }, msg.name);
    name.style.setProperty('--hue', hueFor(msg.name));
    messages.append(h('li', { class: 'msg' },
      h('div', { class: 'msg-head' }, name, h('time', { class: 'msg-time' }, formatTime(msg.at))),
      h('p', { class: 'msg-text' }, ...linkify(msg.text))));
  }
  if (atBottom || msg.from === client.you) messages.scrollTop = messages.scrollHeight;
}

// ------------------------------------------------------------------ divers

function setupInvite(): void {
  $('invite-btn').addEventListener('click', async () => {
    const url = `${location.origin}/r/${code}`;
    try {
      await navigator.clipboard.writeText(url);
      toast('Lien copié : envoie-le à tes amis.');
    } catch {
      // Le presse-papiers exige HTTPS (ou localhost) : solution de secours.
      window.prompt('Copie ce lien :', url);
    }
  });
}

function fatal(message: string): void {
  client?.close();
  engine?.destroy();
  for (const d of document.querySelectorAll('dialog')) d.close();
  document.querySelector('.room-meta')?.remove();
  $('room').replaceWith(h('main', { class: 'gone' },
    h('h1', {}, 'Porte close'),
    h('p', { class: 'muted' }, message),
    h('a', { class: 'btn primary', href: '/' }, 'Retour à l’accueil')));
}
