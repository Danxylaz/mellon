/**
 * Panneau Mellon affiché par-dessus la plateforme : participants, état, chat.
 *
 * Isolation :
 *  - Shadow DOM fermé : les styles de Netflix ne touchent pas le panneau, et la page
 *    ne peut pas lire son contenu (attachShadow({ mode: 'closed' })).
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
import { cleanNick, formatTime, h, hueFor, linkify } from '../../web/src/ui.ts';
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

const STATUS_LABEL: Record<MemberStatus, string> = {
  loading: 'chargement…', ready: 'prêt', buffering: 'mise en mémoire tampon…', ad: 'publicité',
};

const STAR = 'M16 1.5l2.2 9.2 8.1-4.9-4.9 8.1 9.2 2.1-9.2 2.2 4.9 8.1-8.1-4.9L16 30.5l-2.2-9.1-8.1 4.9 4.9-8.1L1.5 16l9.1-2.1-4.9-8.1 8.1 4.9z';

export function star(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', STAR);
  path.setAttribute('fill', 'currentColor');
  svg.append(path);
  return svg;
}

/** Icône au trait (style « Feather »), pour ne pas dépendre des polices de la page. */
export function icon(d: string): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  for (const [k, v] of Object.entries({ fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })) svg.setAttribute(k, v);
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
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

  constructor(opts: { roomCode: string; roomUrl: string; onChat: (text: string) => void; onRename: (name: string) => void; onLeave: () => void }) {
    this.host.setAttribute('data-mellon', '');
    this.root = this.host.attachShadow({ mode: 'closed' });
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
    }, this.input, h('button', { type: 'submit', class: 'send', title: 'Envoyer', 'aria-label': 'Envoyer' }, '➤'));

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
    h('button', { type: 'submit', class: 'send', title: 'Valider', 'aria-label': 'Valider' }, '✓'),
    h('button', { type: 'button', class: 'icon', title: 'Annuler', 'aria-label': 'Annuler', onclick: () => { this.renameForm.hidden = true; } }, '✕'));

    const brand = h('span', { class: 'brand' }, star(), 'Mellon');
    const leave = h('button', { type: 'button', class: 'icon', title: 'Quitter le salon', 'aria-label': 'Quitter le salon', onclick: () => {
      if (confirm('Quitter le salon Mellon dans cet onglet ?')) opts.onLeave();
    } });
    leave.append(icon('M10 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h5M16 17l5-5-5-5M21 12H9'));
    this.panel = h('aside', { class: 'panel', 'aria-label': 'Mellon' },
      h('header', {},
        brand, this.code, this.conn,
        h('span', { class: 'spacer' }),
        leave,
        h('button', { type: 'button', class: 'icon', title: 'Réduire', 'aria-label': 'Réduire le panneau', onclick: () => this.setCollapsed(true) }, '›')),
      this.notices,
      h('details', { class: 'people', open: true }, h('summary', {}, 'Participants'), this.members, this.renameForm, this.detected),
      this.messages,
      form);

    this.tab = h('button', { type: 'button', class: 'tab', title: 'Ouvrir le panneau Mellon', 'aria-label': 'Ouvrir le panneau Mellon', onclick: () => this.setCollapsed(false) });
    this.tab.append(star(), h('span', { class: 'badge', hidden: true }));
    this.tab.hidden = true;
    this.root.append(style, this.panel, this.tab);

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
    if (!room) return void this.members.replaceChildren();
    this.members.replaceChildren(...room.members.filter((m) => m.connected).map((m) => this.member(m)));
  }

  private member(m: MemberInfo): HTMLLIElement {
    const av = h('span', { class: 'avatar' }, ([...m.name.trim()][0] ?? '?').toUpperCase());
    av.style.setProperty('--hue', hueFor(m.name));
    const me = m.id === this.you;
    return h('li', {},
      av,
      h('span', { class: 'name' }, m.name, me ? h('span', { class: 'you' }, ' (toi)') : null),
      m.isHost ? h('span', { class: 'tag' }, 'hôte') : null,
      me ? h('button', { type: 'button', class: 'icon small', title: 'Changer de pseudo', 'aria-label': 'Changer de pseudo', onclick: () => this.openRename(m.name) }, '✎') : null,
      h('span', { class: `dot ${m.status}`, title: STATUS_LABEL[m.status] + (m.client === 'web' ? ' · sur le site' : '') }));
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
      const name = h('span', { class: 'msg-name' }, msg.name);
      name.style.setProperty('--hue', hueFor(msg.name));
      this.messages.append(h('li', { class: 'msg' },
        h('div', { class: 'msg-head' }, name, h('time', {}, formatTime(msg.at))),
        h('p', { class: 'msg-text' }, ...linkify(msg.text))));
    }
    while (this.messages.childElementCount > 200) this.messages.firstElementChild?.remove();
    if (atBottom || msg.from === this.you) this.messages.scrollTop = this.messages.scrollHeight;
    if (live && this.collapsed && !msg.system) { this.unread++; this.updateBadge(); }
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
