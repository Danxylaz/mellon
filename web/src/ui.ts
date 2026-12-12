/**
 * Petits utilitaires DOM. Règle d'or : on n'utilise jamais innerHTML avec du texte
 * venant des utilisateurs (pseudos, messages) — uniquement textContent, qui ne peut
 * pas injecter de HTML. C'est ce qui protège le chat contre les attaques XSS.
 */
import { LIMITS } from '../../shared/protocol.ts';

export function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} introuvable`);
  return el as T;
}

type Attrs = Record<string, string | number | boolean | ((e: Event) => void) | undefined>;

/** Crée un élément : h('button', { class: 'btn', onclick: fn }, 'Texte'). */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: (Node | string | null | false)[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k in el && typeof v !== 'string') (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c !== null && c !== false) el.append(c);
  return el;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
export function toast(message: string): void {
  const el = $('toast');
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3500);
}

/**
 * Teinte stable pour un pseudo (même pseudo → même couleur chez tout le monde).
 * On ne fixe que la teinte : la luminosité dépend du thème (voir --name-l dans le CSS).
 */
export function hueFor(name: string): string {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.codePointAt(0)!) | 0;
  return String(Math.abs(hash) % 360);
}

/** localStorage peut être indisponible (navigation privée, cookies bloqués) : on ne plante pas. */
export const store = {
  get(key: string, session = false): string | null {
    try { return (session ? sessionStorage : localStorage).getItem(key); } catch { return null; }
  },
  set(key: string, value: string, session = false): void {
    try { (session ? sessionStorage : localStorage).setItem(key, value); } catch { /* tant pis */ }
  },
};

/** Pseudo nettoyé comme le fera le serveur (espaces normalisés, 24 caractères max). */
export function cleanNick(s: string): string {
  return s.replace(/\s+/g, ' ').trim().slice(0, LIMITS.nameMax).trim();
}

export function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Extrait un code de salon d'un texte : « K7M2QX » ou « https://…/r/K7M2QX ». */
export function extractRoomCode(input: string): string | null {
  const m = input.trim().toUpperCase().match(/^(?:.*\/R\/)?([ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6})\/?$/);
  return m ? m[1]! : null;
}

export function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}

export function formatSize(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} Go`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} Mo`;
  return `${Math.round(bytes / 1e3)} Ko`;
}

/** Transforme les liens http(s) en <a>, sans jamais interpréter de HTML. */
export function linkify(text: string): (string | Node)[] {
  const out: (string | Node)[] = [];
  let last = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]]/g)) {
    out.push(text.slice(last, m.index));
    out.push(h('a', { href: m[0], target: '_blank', rel: 'noopener noreferrer' }, m[0]));
    last = m.index! + m[0].length;
  }
  out.push(text.slice(last));
  return out;
}
