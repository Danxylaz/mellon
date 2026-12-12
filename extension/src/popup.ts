/**
 * Popup (clic sur l'icône Mellon) : relier l'onglet courant à un salon, ou le quitter.
 *
 * Sur Netflix, Prime, Crunchyroll, Disney+ le script de contenu est déjà là (déclaré
 * dans le manifeste). Sur un autre site, on demande l'accès à CE site seulement, puis
 * on injecte l'adaptateur générique.
 */
import { platformOfHost } from '../../shared/platforms.ts';
import { cleanNick, h, randomId } from '../../web/src/ui.ts';
import { DEFAULT_SERVER, ext } from './api.ts';
import type { Binding, Request, TabState, UpdateInfo } from './messages.ts';
import { getNick, setNick } from './nickname.ts';
import { parseRoom } from './room-link.ts';

const main = document.getElementById('main')!;
const ask = <T>(m: Request) => ext.runtime.sendMessage(m) as Promise<T>;

void render();
void showUpdate();

/** Bandeau « mise à jour disponible » (serveur de l'onglet relié, sinon celui par défaut). */
async function showUpdate(): Promise<void> {
  const [tab] = await ext.tabs.query({ active: true, currentWindow: true });
  const state = tab?.id ? await ask<TabState>({ t: 'tabState', tabId: tab.id }).catch(() => null) : null;
  const info = await ask<UpdateInfo | null>({ t: 'updateInfo', server: state?.binding?.server ?? DEFAULT_SERVER }).catch(() => null);
  if (!info) return;
  const box = document.getElementById('update')!;
  box.replaceChildren(
    h('p', {}, `Mise à jour disponible : Mellon ${info.latest} (installée : ${info.installed}).`),
    h('button', { class: 'primary', onclick: () => void ext.tabs.create({ url: info.page }) }, 'Mettre à jour'));
  box.hidden = false;
}

async function render(): Promise<void> {
  const [tab] = await ext.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url || !/^https?:/.test(tab.url)) {
    return void main.replaceChildren(h('p', { class: 'muted' }, 'Ouvre la page de la vidéo (Netflix, Prime Video, Crunchyroll, Disney+ ou un autre site), puis clique à nouveau sur Mellon.'));
  }
  const tabId = tab.id;
  const url = new URL(tab.url);
  const known = platformOfHost(url.hostname);
  const state = await ask<TabState>({ t: 'tabState', tabId });
  const nick = await getNick();

  if (state.binding) {
    const b = state.binding;
    const status = state.active
      ? `Synchronisé (${state.adapter}).`
      : state.injected ? 'En attente de la vidéo : lance la lecture.' : 'Pas encore actif sur cette page.';
    // Le pseudo est commun au site, au popup et aux panneaux : le changer ici renomme
    // aussi dans les salons ouverts (le script de contenu suit storage.local).
    const renameInput = h('input', { required: true, maxLength: 24, value: nick?.name ?? b.name, 'aria-label': 'Pseudo' });
    const rename = h('form', {
      class: 'row rename',
      onsubmit: async (e: Event) => {
        e.preventDefault();
        const name = cleanNick(renameInput.value);
        if (name && name !== nick?.name) await setNick(name);
        void render();
      },
    }, renameInput, h('button', { type: 'submit' }, 'Renommer'));
    main.replaceChildren(
      h('p', {}, 'Salon ', h('code', {}, b.room)),
      rename,
      h('p', { class: 'muted status' },
        h('span', { class: `dot${state.connected ? ' on' : ''}`, 'aria-hidden': 'true' }),
        `${state.connected ? 'Connecté au serveur' : 'Non connecté au serveur'} · ${status}`),
      !state.injected && !known
        ? h('button', { class: 'primary', onclick: () => void activate(tabId, url, b) }, 'Activer sur cette page')
        : '',
      h('div', { class: 'row' },
        h('button', { onclick: () => void ext.tabs.create({ url: `${b.server}/r/${b.room}` }) }, 'Ouvrir le salon'),
        h('button', { onclick: async () => { await ask({ t: 'unbind', tabId }); void render(); } }, 'Quitter')));
    return;
  }

  const name = nick?.name ?? '';
  const roomInput = h('input', { placeholder: 'Code ou lien du salon', required: true, autocomplete: 'off' });
  const nameInput = h('input', { placeholder: 'Ton pseudo', required: true, maxLength: 24, value: name });
  const error = h('p', { class: 'error', hidden: true });
  let busy = false; // double envoi : une seule place, pas deux clientId
  const form = h('form', {
    onsubmit: async (e: Event) => {
      e.preventDefault();
      if (busy) return;
      const parsed = parseRoom(roomInput.value);
      const chosen = cleanNick(nameInput.value);
      if (!parsed) return showError('Code de salon invalide (6 caractères, ou le lien complet).');
      if (!chosen) return showError('Choisis un pseudo.');
      // Déjà une place dans ce salon (sur le site, un autre onglet) : on la reprend.
      const same = state.sessions.find((x) => x.server === parsed.server && x.room === parsed.room);
      const binding: Binding = same ? toBinding(same) : { ...parsed, name: chosen, clientId: `ext-${randomId()}` };
      busy = true;
      try {
        if (!(await link(binding))) return; // link() demande la permission avant tout « await »
        if (chosen !== name) await setNick(chosen);
      } finally {
        busy = false;
      }
      void render();
    },
  },
  h('label', {}, 'Salon', roomInput),
  h('label', {}, 'Pseudo', nameInput),
  error,
  h('button', { class: 'primary', type: 'submit' }, 'Rejoindre le salon dans cet onglet'));
  form.style.cssText = 'display:grid;gap:10px';

  // Firefox n'accepte permissions.request() que directement dans le gestionnaire du
  // clic : activate() l'appelle donc AVANT tout autre « await ».
  async function link(binding: Binding): Promise<boolean> {
    if (!known) return activate(tabId, url, binding);
    await ask({ t: 'bind', tabId, binding, inject: false });
    return true;
  }

  // Connecté à un salon ailleurs (site, autre onglet) : un clic suffit, même place, même pseudo.
  const live = state.sessions.filter((x) => x.connected).map((x) => h('div', { class: 'session' },
    h('p', { class: 'status' }, h('span', { class: 'dot on', 'aria-hidden': 'true' }), 'Salon ', h('code', {}, x.room), ` · ${x.name}`),
    h('button', { class: 'primary', onclick: async () => { if (await link(toBinding(x))) void render(); } }, 'Synchroniser cet onglet')));

  main.replaceChildren(
    ...live,
    h('p', { class: 'muted' }, known
      ? 'Relie cet onglet à un salon : la lecture sera synchronisée avec les autres, chacun avec son propre compte.'
      : 'Site sans adaptateur dédié : Mellon synchronisera la première vidéo de la page.'),
    form);

  function showError(msg: string): void {
    error.textContent = msg;
    error.hidden = false;
  }
}

const toBinding = (x: Binding): Binding => ({ server: x.server, room: x.room, name: x.name, clientId: x.clientId, hostToken: x.hostToken });

/**
 * Site générique : on demande la permission pour CE site (elle reste accordée, ce qui
 * permet de réinjecter le script après un rechargement), puis on relie et on injecte.
 */
async function activate(tabId: number, url: URL, binding: Binding): Promise<boolean> {
  const granted = await ext.permissions.request({ origins: [`${url.origin}/*`] }).catch(() => false);
  if (!granted) {
    main.append(h('p', { class: 'error' }, 'Sans accès à ce site, Mellon ne peut pas voir la vidéo.'));
    return false;
  }
  await ask({ t: 'bind', tabId, binding, inject: true });
  return true;
}
