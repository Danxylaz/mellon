/**
 * Popup (clic sur l'icône Mellon) : relier l'onglet courant à un salon, ou le quitter.
 *
 * Sur Netflix, Prime, Crunchyroll, Disney+ le script de contenu est déjà là (déclaré
 * dans le manifeste). Sur un autre site, on demande l'accès à CE site seulement, puis
 * on injecte l'adaptateur générique.
 */
import { platformOfHost } from '../../shared/platforms.ts';
import { ROOM_CODE_RE } from '../../shared/protocol.ts';
import { h, randomId } from '../../web/src/ui.ts';
import { DEFAULT_SERVER, ext } from './api.ts';
import type { Binding, Request, TabState } from './messages.ts';

const main = document.getElementById('main')!;
const ask = <T>(m: Request) => ext.runtime.sendMessage(m) as Promise<T>;

void render();

async function render(): Promise<void> {
  const [tab] = await ext.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id || !tab.url || !/^https?:/.test(tab.url)) {
    return void main.replaceChildren(h('p', { class: 'muted' }, 'Ouvre la page de la vidéo (Netflix, Prime Video, Crunchyroll, Disney+ ou un autre site), puis clique à nouveau sur Mellon.'));
  }
  const tabId = tab.id;
  const url = new URL(tab.url);
  const known = platformOfHost(url.hostname);
  const state = await ask<TabState>({ t: 'tabState', tabId });

  if (state.binding) {
    const b = state.binding;
    const status = state.active
      ? `Synchronisé (${state.adapter}).`
      : state.injected ? 'En attente de la vidéo : lance la lecture.' : 'Pas encore actif sur cette page.';
    main.replaceChildren(
      h('p', {}, 'Salon ', h('code', {}, b.room), ` · ${b.name}`),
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

  const { name = '' } = (await ext.storage.local.get('name')) as { name?: string };
  const roomInput = h('input', { placeholder: 'Code ou lien du salon', required: true, autocomplete: 'off' });
  const nameInput = h('input', { placeholder: 'Ton pseudo', required: true, maxLength: 24, value: name });
  const error = h('p', { class: 'error', hidden: true });
  const form = h('form', {
    onsubmit: async (e: Event) => {
      e.preventDefault();
      const parsed = parseRoom(roomInput.value);
      const nick = nameInput.value.replace(/\s+/g, ' ').trim();
      if (!parsed) return showError('Code de salon invalide (6 caractères, ou le lien complet).');
      if (!nick) return showError('Choisis un pseudo.');
      const binding: Binding = { ...parsed, name: nick, clientId: `ext-${randomId()}` };
      // Firefox n'accepte permissions.request() que directement dans le gestionnaire du
      // clic : on l'appelle donc AVANT tout « await ».
      if (!known) {
        if (!(await activate(tabId, url, binding))) return;
      } else {
        await ask({ t: 'bind', tabId, binding, inject: false });
      }
      await ext.storage.local.set({ name: nick });
      void render();
    },
  },
  h('label', {}, 'Salon', roomInput),
  h('label', {}, 'Pseudo', nameInput),
  error,
  h('button', { class: 'primary', type: 'submit' }, 'Rejoindre le salon dans cet onglet'));
  form.style.cssText = 'display:grid;gap:10px';

  main.replaceChildren(
    h('p', { class: 'muted' }, known
      ? 'Relie cet onglet à un salon : la lecture sera synchronisée avec les autres, chacun avec son propre compte.'
      : 'Site sans adaptateur dédié : Mellon synchronisera la première vidéo de la page.'),
    form);

  function showError(msg: string): void {
    error.textContent = msg;
    error.hidden = false;
  }
}

/** « ABC123 » → serveur par défaut ; « https://exemple.org/r/ABC123 » → ce serveur-là. */
function parseRoom(input: string): { server: string; room: string } | null {
  const s = input.trim();
  const code = s.toUpperCase();
  if (ROOM_CODE_RE.test(code)) return { server: DEFAULT_SERVER, room: code };
  try {
    const u = new URL(s);
    const m = /\/r\/([A-Za-z0-9]{6})\/?$/.exec(u.pathname);
    if (m && ROOM_CODE_RE.test(m[1]!.toUpperCase()) && /^https?:$/.test(u.protocol)) return { server: u.origin, room: m[1]!.toUpperCase() };
  } catch { /* pas un lien */ }
  return null;
}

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
