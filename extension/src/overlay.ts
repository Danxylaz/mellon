/**
 * Panneau Mellon affiché par-dessus la plateforme : participants, état, chat.
 *
 * Isolation :
 *  - Shadow DOM fermé : les styles de Netflix ne touchent pas le panneau, et la page
 *    ne peut pas lire son contenu (attachShadow({ mode: 'closed' }) ; ouvert seulement
 *    dans le build des tests e2e, voir SHADOW_MODE).
 *  - Panneau réduit : un bouton rond qui disparaît après 3 s d'inactivité (autoHide).
 *  - Clavier : Netflix réagit aux touches (Espace = pause, F = plein écran…). Quand on
 *    tape dans le chat, on arrête la propagation des événements clavier dès la phase
 *    de capture sur window, avant que la page ne les voie. stopPropagation n'annule pas
 *    l'action par défaut : le texte s'écrit quand même dans le champ.
 *  - Plein écran : seul l'élément en plein écran (et ses enfants) reste visible ; on
 *    déplace donc le panneau dedans quand la page passe en plein écran.
 *
 * Comme sur le site : uniquement textContent, jamais innerHTML avec du texte reçu.
 */
import type { ChatMessage, MemberInfo, MemberStatus, RoomSnapshot } from '../../shared/protocol.ts';
import type { ConnectionState } from '../../web/src/core/client.ts';
import { cleanNick, formatTime, h, linkify } from '../../web/src/ui.ts';
import css from './overlay.css';

export interface Notice {
  text: string;
  tone?: 'info' | 'warn' | 'error';
  actions?: { label: string; primary?: boolean; run?: () => void; href?: string }[];
}

export interface OverlayView {
  room: RoomSnapshot | null;
  you: string | null;
  connection: ConnectionState;
  notices: Notice[];
  /** Ce que l'extension croit que tu regardes (aide au diagnostic). */
  detected: string;
}

/** A member's state, as on the site's participant row (web/src/pages/room/members-card.tsx). */
function memberState(m: MemberInfo): { text: string; tone: 'host' | 'ok' | 'muted' } {
  if (m.isHost) return { text: 'hôte', tone: 'host' };
  const text: Record<MemberStatus, string> = {
    loading: 'chargement…', ready: 'prêt', buffering: 'mise en mémoire tampon…', ad: 'publicité en cours',
  };
  return { text: text[m.status], tone: m.status === 'ready' ? 'ok' : 'muted' };
}

/**
 * Avatar color (DESIGN.md › Avatars): the four `avatar-*` colors in order of arrival, by
 * position in the room's member list, like avatarTone() on the site.
 */
const tone = (index: number) => `var(--avatar-${(index % 4) + 1})`;

const NS = 'http://www.w3.org/2000/svg';

function svg(viewBox: string, attrs: Record<string, string>, paths: { d: string; fill?: string }[]): SVGSVGElement {
  const el = document.createElementNS(NS, 'svg');
  el.setAttribute('viewBox', viewBox);
  el.setAttribute('aria-hidden', 'true');
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  for (const p of paths) {
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', p.d);
    if (p.fill) path.setAttribute('fill', p.fill);
    el.append(path);
  }
  return el;
}

/**
 * The logo mark (DESIGN.md › Shapes), drawn like web/src/components/logo.tsx: a thin
 * arched door with a solid play triangle, in `currentColor`. PROVISIONAL, like the site's.
 */
export function logoMark(): SVGSVGElement {
  return svg('0 0 22 26', { fill: 'none', stroke: 'currentColor', 'stroke-width': '1.6' }, [
    { d: 'M2 25V11a9 9 0 0 1 18 0v14' },
    { d: 'M9 12.5v7l5.5-3.5z', fill: 'currentColor' },
  ]);
}

/** Stroke icons from lucide (the site's icon set), as paths: no font, no emoji. */
export const ICONS = {
  arrowRight: ['M5 12h14', 'M12 5l7 7-7 7'],
  check: ['M20 6 9 17l-5-5'],
  x: ['M18 6 6 18', 'M6 6l12 12'],
  chevronRight: ['M9 18l6-6-6-6'],
  pencil: ['M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z', 'M15 5l4 4'],
  logOut: ['M16 17l5-5-5-5', 'M21 12H9', 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4'],
} as const;

export function icon(paths: readonly string[]): SVGSVGElement {
  return svg('0 0 24 24', { fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, paths.map((d) => ({ d })));
}

/** An icon-only button: the label is for screen readers and the tooltip. */
function iconButton(cls: string, label: string, paths: readonly string[], attrs: { type?: 'submit'; onclick?: () => void } = {}): HTMLButtonElement {
  const b = h('button', { type: 'button', class: cls, title: label, 'aria-label': label, ...attrs });
  b.append(icon(paths));
  return b;
}

/** Shadow DOM fermé, sauf dans le build des tests e2e (Playwright ne traverse que les ouverts). */
export const SHADOW_MODE: ShadowRootMode = process.env.MELLON_SHADOW === 'open' ? 'open' : 'closed';

/** Inactivité (ms) avant que le bouton rond disparaisse, comme la barre du lecteur du site. */
export const IDLE_MS = 3000;

/**
 * Le bouton rond (panneau réduit) se comporte comme les contrôles d'un lecteur : il
 * apparaît dès qu'on bouge la souris, touche l'écran ou appuie sur une touche, et
 * disparaît en fondu après IDLE_MS d'inactivité. Il reste affiché tant que la souris est
 * dessus ou qu'il a le focus. Notre propre minuteur : on ne dépend pas de la façon dont
 * chaque plateforme cache ses contrôles. Masqué = attribut data-idle (voir overlay.css :
 * fondu, ou disparition immédiate avec prefers-reduced-motion).
 *
 * Rend { wake, destroy } : wake() le montre et relance le minuteur (panneau qu'on vient
 * de réduire, message arrivé pendant que le panneau est réduit).
 */
export function autoHide(button: HTMLElement): { wake: () => void; destroy: () => void } {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let hovered = false;
  let focused = false;
  const hide = () => { if (!hovered && !focused) button.setAttribute('data-idle', ''); };
  const wake = () => {
    button.removeAttribute('data-idle');
    clearTimeout(timer);
    timer = setTimeout(hide, IDLE_MS);
  };
  const types = ['pointermove', 'pointerdown', 'touchstart', 'keydown'] as const;
  for (const type of types) window.addEventListener(type, wake, { capture: true, passive: true });
  const enter = () => { hovered = true; wake(); };
  const leave = () => { hovered = false; wake(); };
  const focusIn = () => { focused = true; wake(); };
  const focusOut = () => { focused = false; wake(); };
  button.addEventListener('pointerenter', enter);
  button.addEventListener('pointerleave', leave);
  button.addEventListener('focus', focusIn);
  button.addEventListener('blur', focusOut);
  wake();
  return {
    wake,
    destroy: () => {
      clearTimeout(timer);
      for (const type of types) window.removeEventListener(type, wake, { capture: true });
    },
  };
}

/** Dans l'élément plein écran s'il y en a un (et si on peut y ajouter un enfant), sinon dans la page. */
export function placeHost(host: HTMLElement): void {
  const fs = document.fullscreenElement;
  const parent = fs && !(fs instanceof HTMLVideoElement) && !(fs instanceof HTMLIFrameElement) ? fs : document.documentElement;
  if (host.parentNode !== parent) parent.append(host);
}

/** Les touches tapées dans le panneau ne doivent pas atteindre la page (Espace = pause…). Rend la fonction de nettoyage. */
export function isolateKeyboard(host: HTMLElement): () => void {
  const stop = (e: Event) => { if (e.composedPath().includes(host)) e.stopImmediatePropagation(); };
  const types = ['keydown', 'keyup', 'keypress'];
  for (const type of types) window.addEventListener(type, stop, true);
  return () => { for (const type of types) window.removeEventListener(type, stop, true); };
}

export class Overlay {
  private readonly host = document.createElement('div');
  private readonly root: ShadowRoot;
  private readonly panel: HTMLElement;
  private readonly tab: HTMLButtonElement;
  private readonly code: HTMLElement;
  private readonly conn: HTMLElement;
  private readonly notices: HTMLElement;
  private readonly members: HTMLElement;
  private readonly peopleTitle: HTMLElement;
  /** Last member list, for the chat's nickname colors. */
  private roster: MemberInfo[] = [];
  private readonly detected: HTMLElement;
  private readonly messages: HTMLOListElement;
  private readonly input: HTMLInputElement;
  private readonly renameForm: HTMLFormElement;
  private readonly renameInput: HTMLInputElement;
  private collapsed = false;
  private unread = 0;
  private you: string | null = null;
  private noticeSig = '';
  private noticeView: Notice[] = [];
  private readonly cleanup: (() => void)[] = [];
  private readonly tabIdle: { wake: () => void; destroy: () => void };

  constructor(opts: { roomCode: string; roomUrl: string; onChat: (text: string) => void; onRename: (name: string) => void; onLeave: () => void }) {
    this.host.setAttribute('data-mellon', '');
    this.root = this.host.attachShadow({ mode: SHADOW_MODE });
    const style = document.createElement('style');
    style.textContent = css;

    this.code = h('a', { class: 'code', href: opts.roomUrl, target: '_blank', rel: 'noopener', title: 'Ouvrir le salon sur le site Mellon' }, opts.roomCode);
    this.conn = h('span', { class: 'conn', title: 'Connexion…' });
    this.notices = h('div', { class: 'notices' });
    this.members = h('ul', { class: 'members' });
    this.detected = h('p', { class: 'detected', title: 'Ce que Mellon a reconnu dans cet onglet' });
    this.messages = h('ol', { class: 'messages', 'aria-live': 'polite' });
    this.input = h('input', { type: 'text', maxLength: 500, placeholder: 'Écrire un message…', 'aria-label': 'Message', autocomplete: 'off' });

    const form = h('form', {
      class: 'compose',
      onsubmit: (e: Event) => {
        e.preventDefault();
        const text = this.input.value.trim();
        if (text) opts.onChat(text);
        this.input.value = '';
      },
    }, this.input, iconButton('send', 'Envoyer', ICONS.arrowRight, { type: 'submit' }));

    // Changer de pseudo : un formulaire à part, sous la liste (redessinée chaque seconde).
    // Pas de gestionnaire clavier possible ici (voir isolateKeyboard) : Entrée valide, ✕ annule.
    this.renameInput = h('input', { type: 'text', maxLength: 24, placeholder: 'Nouveau pseudo', 'aria-label': 'Nouveau pseudo', autocomplete: 'nickname', required: true });
    this.renameForm = h('form', {
      class: 'compose rename', hidden: true,
      onsubmit: (e: Event) => {
        e.preventDefault();
        const name = cleanNick(this.renameInput.value);
        if (name) opts.onRename(name);
        this.renameForm.hidden = true;
      },
    }, this.renameInput,
    iconButton('send', 'Valider', ICONS.check, { type: 'submit' }),
    iconButton('icon', 'Annuler', ICONS.x, { onclick: () => { this.renameForm.hidden = true; } }));

    const brand = h('span', { class: 'brand' }, logoMark(), 'Mellon');
    const leave = iconButton('icon', 'Quitter le salon', ICONS.logOut, { onclick: () => {
      if (confirm('Quitter le salon Mellon dans cet onglet ?')) opts.onLeave();
    } });
    this.peopleTitle = h('summary', {}, 'Sur le canapé');
    this.panel = h('aside', { class: 'panel', 'aria-label': 'Mellon' },
      h('header', {},
        brand, this.code, this.conn,
        h('span', { class: 'spacer' }),
        leave,
        iconButton('icon', 'Réduire le panneau', ICONS.chevronRight, { onclick: () => this.setCollapsed(true) })),
      this.notices,
      h('details', { class: 'people', open: true }, this.peopleTitle, this.members, this.renameForm, this.detected),
      this.messages,
      form);

    this.tab = h('button', { type: 'button', class: 'tab', title: 'Ouvrir le panneau Mellon', 'aria-label': 'Ouvrir le panneau Mellon', onclick: () => this.setCollapsed(false) });
    this.tab.append(logoMark(), h('span', { class: 'badge', hidden: true }));
    this.tab.hidden = true;
    this.root.append(style, this.panel, this.tab);
    this.tabIdle = autoHide(this.tab);
    this.cleanup.push(() => this.tabIdle.destroy());

    this.place();
    this.isolateKeyboard();
    const onFs = () => this.place();
    document.addEventListener('fullscreenchange', onFs);
    this.cleanup.push(() => document.removeEventListener('fullscreenchange', onFs));
  }

  private place(): void { placeHost(this.host); }

  private isolateKeyboard(): void { this.cleanup.push(isolateKeyboard(this.host)); }

  private setCollapsed(c: boolean): void {
    this.collapsed = c;
    this.panel.hidden = c;
    this.tab.hidden = !c;
    if (c) this.tabIdle.wake();
    if (!c) {
      this.unread = 0;
      this.updateBadge();
      this.messages.scrollTop = this.messages.scrollHeight;
    }
  }

  private updateBadge(): void {
    const badge = this.tab.querySelector<HTMLElement>('.badge')!;
    badge.hidden = this.unread === 0;
    badge.textContent = this.unread > 9 ? '9+' : String(this.unread);
  }

  render(v: OverlayView): void {
    this.you = v.you;
    this.place(); // le lecteur a pu remplacer l'élément plein écran
    this.conn.dataset.state = v.connection;
    this.conn.title = v.connection === 'open' ? 'Connecté' : v.connection === 'connecting' ? 'Connexion…' : 'Déconnecté';

    // Les boutons ne sont recréés que si leur liste change : un texte qui bouge chaque
    // seconde (compte à rebours de l'attente) est mis à jour sur place, sinon un clic
    // pourrait tomber pile pendant le remplacement d'un bouton, et le focus serait perdu.
    // Les boutons appellent l'action de la dernière vue reçue.
    this.noticeView = v.notices;
    const sig = JSON.stringify(v.notices.map((n) => [n.tone, n.actions?.map((a) => [a.label, a.href, a.primary])]));
    if (sig !== this.noticeSig) {
      this.noticeSig = sig;
      this.notices.replaceChildren(...v.notices.map((n, i) => h('div', { class: `notice ${n.tone ?? 'info'}` },
      h('p', {}, n.text),
      n.actions?.length
        ? h('div', { class: 'actions' }, ...n.actions.map((a, j) => a.href
            ? h('a', { class: `btn${a.primary ? ' primary' : ''}`, href: a.href }, a.label)
            : h('button', { type: 'button', class: `btn${a.primary ? ' primary' : ''}`, onclick: () => this.noticeView[i]?.actions?.[j]?.run?.() }, a.label)))
        : null)));
    } else {
      v.notices.forEach((n, i) => {
        const p = this.notices.children[i]?.querySelector('p');
        if (p && p.textContent !== n.text) p.textContent = n.text;
      });
    }

    this.detected.textContent = v.detected;
    const room = v.room;
    if (!room) {
      this.roster = [];
      this.peopleTitle.textContent = 'Sur le canapé';
      return void this.members.replaceChildren();
    }
    this.roster = room.members;
    const here = room.members.filter((m) => m.connected);
    this.peopleTitle.textContent = `Sur le canapé · ${here.length}`;
    // The index in the full list gives the avatar color: the same as on the site.
    this.members.replaceChildren(...room.members.flatMap((m, i) => (m.connected ? [this.member(m, i)] : [])));
  }

  private member(m: MemberInfo, index: number): HTMLLIElement {
    const av = h('span', { class: 'avatar', 'aria-hidden': 'true' }, ([...m.name.trim()][0] ?? '?').toUpperCase());
    av.style.setProperty('--tone', tone(index));
    const me = m.id === this.you;
    const state = memberState(m);
    return h('li', {},
      av,
      h('span', { class: 'name' }, m.name, me ? h('span', { class: 'you' }, ' (toi)') : null),
      h('span', { class: `state ${state.tone}`, title: m.client === 'web' ? 'sur le site' : undefined }, state.text),
      me ? iconButton('icon', 'Changer de pseudo', ICONS.pencil, { onclick: () => this.openRename(m.name) }) : null);
  }

  private openRename(current: string): void {
    this.renameInput.value = current;
    this.renameForm.hidden = false;
    this.renameInput.focus();
    this.renameInput.select();
  }

  setHistory(msgs: ChatMessage[]): void {
    this.messages.replaceChildren();
    for (const m of msgs) this.addMessage(m, false);
  }

  addMessage(msg: ChatMessage, live = true): void {
    const atBottom = this.messages.scrollHeight - this.messages.scrollTop - this.messages.clientHeight < 40;
    if (msg.system) {
      this.messages.append(h('li', { class: 'msg system' }, msg.text));
    } else {
      // Nickname in its avatar color (by id, else by name), then the text; time on hover.
      let index = this.roster.findIndex((m) => m.id === msg.from);
      if (index < 0) index = this.roster.findIndex((m) => m.name === msg.name);
      const name = h('span', { class: 'msg-name' }, msg.name);
      if (index >= 0) name.style.setProperty('--tone', tone(index));
      this.messages.append(h('li', { class: 'msg', title: formatTime(msg.at) }, name, ' ', ...linkify(msg.text)));
    }
    while (this.messages.childElementCount > 200) this.messages.firstElementChild?.remove();
    if (atBottom || msg.from === this.you) this.messages.scrollTop = this.messages.scrollHeight;
    if (live && this.collapsed && !msg.system) {
      this.unread++;
      this.updateBadge();
      this.tabIdle.wake(); // on montre la pastille du message non lu
    }
  }

  /** Petit message éphémère (« Seul l'hôte contrôle la lecture »). */
  toast(text: string): void {
    const t = h('div', { class: 'toast', role: 'status' }, text);
    this.root.append(t);
    setTimeout(() => t.remove(), 4000);
  }

  destroy(): void {
    for (const f of this.cleanup) f();
    this.host.remove();
  }
}
