/**
 * Panneau Mellon d'un onglet de plateforme qui n'est relié à AUCUN salon.
 *
 * S'affiche dès qu'une vidéo est trouvée (Netflix, Prime, Crunchyroll, Disney+), à
 * droite comme le panneau du salon :
 *  - pas connecté à un salon : « Créer un salon avec cette vidéo » (ou rejoindre par code) ;
 *  - déjà dans un salon ailleurs (site, autre onglet) mais cet onglet en est sorti :
 *    « Synchroniser cet onglet ». (Sinon l'onglet rejoint tout seul, voir content.ts.)
 *
 * Même isolation que le panneau du salon : shadow DOM fermé, clavier isolé.
 */
import { h } from '../../web/src/ui.ts';
import type { Session } from './messages.ts';
import { autoHide, ICONS, icon, isolateKeyboard, logoMark, placeHost, SHADOW_MODE } from './overlay.ts';
import css from './overlay.css';

export interface LobbyView {
  /** Places ouvertes dans ce navigateur (cet onglet en est sorti). */
  sessions: Session[];
  name: string;
  /** Titre de ce qui est regardé, si on le connaît. */
  title: string | null;
}

export interface LobbyActions {
  create(name: string): Promise<void>;
  join(input: string, name: string): Promise<void>;
  rejoin(session: Session): Promise<void>;
  /** Réduit : on s'en souvient pour les prochaines vidéos. */
  collapse(collapsed: boolean): void;
}

export class Lobby {
  private readonly host = document.createElement('div');
  private readonly panel: HTMLElement;
  private readonly tab: HTMLButtonElement;
  private readonly body: HTMLElement;
  private readonly cleanup: (() => void)[] = [];
  private readonly tabIdle: { wake: () => void; destroy: () => void };
  private sig = '';
  private busy = false;

  constructor(private readonly actions: LobbyActions, collapsed: boolean) {
    this.host.setAttribute('data-mellon', '');
    const root = this.host.attachShadow({ mode: SHADOW_MODE });
    const style = document.createElement('style');
    style.textContent = css;
    this.body = h('div', { class: 'lobby-body' });
    this.panel = h('aside', { class: 'panel lobby', 'aria-label': 'Mellon' },
      h('header', {},
        h('span', { class: 'brand' }, logoMark(), 'Mellon'),
        h('span', { class: 'spacer' }),
        h('button', { type: 'button', class: 'icon', title: 'Réduire', 'aria-label': 'Réduire le panneau', onclick: () => this.setCollapsed(true) }, icon(ICONS.chevronRight))),
      this.body);
    this.tab = h('button', { type: 'button', class: 'tab', title: 'Regarder à plusieurs avec Mellon', 'aria-label': 'Ouvrir le panneau Mellon', onclick: () => this.setCollapsed(false) });
    this.tab.append(logoMark());
    root.append(style, this.panel, this.tab);
    this.tabIdle = autoHide(this.tab);
    this.cleanup.push(() => this.tabIdle.destroy());
    this.setCollapsed(collapsed, false);
    placeHost(this.host);
    this.cleanup.push(isolateKeyboard(this.host));
    const onFs = () => placeHost(this.host);
    document.addEventListener('fullscreenchange', onFs);
    this.cleanup.push(() => document.removeEventListener('fullscreenchange', onFs));
  }

  private setCollapsed(c: boolean, remember = true): void {
    this.panel.hidden = c;
    this.tab.hidden = !c;
    if (c) this.tabIdle.wake();
    if (remember) this.actions.collapse(c);
  }

  render(v: LobbyView): void {
    placeHost(this.host);
    // On ne redessine que si ça change : sinon on effacerait ce que l'utilisateur tape.
    const sig = JSON.stringify([v.sessions.map((s) => [s.server, s.room, s.name]), v.title]);
    if (sig === this.sig || this.busy) return;
    this.sig = sig;

    const error = h('p', { class: 'lobby-error', role: 'alert', hidden: true });
    const run = async (button: HTMLButtonElement, fn: () => Promise<void>) => {
      if (this.busy) return;
      this.busy = true;
      button.disabled = true;
      error.hidden = true;
      try {
        await fn();
      } catch (err) {
        error.textContent = err instanceof Error ? err.message : String(err);
        error.hidden = false;
      } finally {
        this.busy = false;
        button.disabled = false;
      }
    };

    const parts: Node[] = [];
    for (const s of v.sessions) {
      const btn = h('button', { type: 'button', class: 'btn primary', onclick: () => void run(btn, () => this.actions.rejoin(s)) }, 'Synchroniser cet onglet');
      parts.push(h('div', { class: 'notice' },
        h('p', {}, 'Tu es dans le salon ', h('strong', {}, s.room), ` (${s.name}).`),
        h('div', { class: 'actions' }, btn)));
    }

    const nameInput = h('input', { class: 'field', placeholder: 'Ton pseudo', maxLength: 24, value: v.name, 'aria-label': 'Ton pseudo', autocomplete: 'nickname' });
    const nick = () => {
      const n = nameInput.value.replace(/\s+/g, ' ').trim();
      if (!n) { nameInput.focus(); throw new Error('Choisis un pseudo.'); }
      return n;
    };
    const createBtn = h('button', { type: 'submit', class: 'btn primary' }, 'Créer un salon');
    const createForm = h('form', {
      class: 'lobby-form',
      onsubmit: (e: Event) => { e.preventDefault(); void run(createBtn, () => this.actions.create(nick())); },
    },
    h('p', {}, v.title ? `Regarder « ${v.title} » à plusieurs ?` : 'Regarder cette vidéo à plusieurs ?'),
    h('p', { class: 'muted' }, 'Crée un salon : la lecture sera synchronisée avec tes amis, chacun avec son propre compte.'),
    nameInput, createBtn);

    const codeInput = h('input', { class: 'field', placeholder: 'Code ou lien du salon', autocomplete: 'off', 'aria-label': 'Code ou lien du salon' });
    const joinBtn = h('button', { type: 'submit', class: 'btn' }, 'Rejoindre');
    const joinForm = h('form', {
      class: 'lobby-join',
      onsubmit: (e: Event) => { e.preventDefault(); void run(joinBtn, () => this.actions.join(codeInput.value, nick())); },
    }, codeInput, joinBtn);

    parts.push(h('div', { class: 'notice' }, createForm), h('div', { class: 'notice' }, h('p', { class: 'muted' }, 'Ou rejoindre un salon existant :'), joinForm), error);
    this.body.replaceChildren(...parts);
  }

  destroy(): void {
    for (const f of this.cleanup) f();
    this.host.remove();
  }
}
