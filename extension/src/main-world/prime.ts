/**
 * Exécuté DANS la page Prime Video ("world": "MAIN"), dès le début du chargement.
 *
 * Problème : l'URL ne dit pas quel épisode joue (le lecteur s'ouvre par-dessus la page de
 * la saison). Mais pour lancer un épisode, le lecteur demande ses flux au serveur :
 *   …/playback/prs/GetVodPlaybackResources?…&titleId=<id de l'épisode>&…
 * Cet identifiant est propre à l'épisode (ou au film) et ne dépend pas de la langue.
 *
 * On observe donc les requêtes du lecteur (fetch et XMLHttpRequest), sans rien y changer
 * ni lire leurs réponses, et on écrit le dernier titleId sur la page :
 *   <html data-mellon-prime-title="…" data-mellon-prime-seq="3">
 * Le script de contenu (adapters/prime.ts) le lit : c'est le seul canal simple entre les
 * deux « mondes » JavaScript, et il ne perd rien si l'un démarre avant l'autre.
 */
const RESOURCES = /\/Get(?:Vod)?PlaybackResources\b/i;
const VALID_ID = /^[A-Za-z0-9._-]{1,128}$/;
/** Bandes-annonces, bonus… : le lecteur les demande aussi, ce ne sont pas des épisodes. */
const NOT_EPISODE = /trailer|promo|bonus|extra|preview/i;

let seq = 0;

function inspect(url: string, body: unknown): void {
  let u: URL;
  try { u = new URL(url, location.href); } catch { return; }
  if (!RESOURCES.test(u.pathname)) return;
  const text = typeof body === 'string' ? body : '';
  const material = u.searchParams.get('videoMaterialType') ?? /"videoMaterialType"\s*:\s*"([^"]*)"/.exec(text)?.[1] ?? '';
  if (NOT_EPISODE.test(material)) return;
  const id = u.searchParams.get('titleId') ?? u.searchParams.get('asin') ?? /"titleId"\s*:\s*"([^"]+)"/.exec(text)?.[1];
  if (!id || !VALID_ID.test(id)) return;
  const root = document.documentElement;
  root.dataset.mellonPrimeTitle = id;
  root.dataset.mellonPrimeSeq = String(++seq);
}

const originalFetch = window.fetch;
window.fetch = function (...args: Parameters<typeof fetch>) {
  try {
    const [input, init] = args;
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    inspect(url, init?.body);
  } catch { /* jamais bloquer la page */ }
  return originalFetch.apply(window, args);
};

const xhrUrls = new WeakMap<XMLHttpRequest, string>();
const originalOpen = XMLHttpRequest.prototype.open;
const originalSend = XMLHttpRequest.prototype.send;
XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, ...args: unknown[]) {
  try { xhrUrls.set(this, String(args[1])); } catch { /* idem */ }
  return (originalOpen as (...a: unknown[]) => void).apply(this, args);
} as typeof originalOpen;
XMLHttpRequest.prototype.send = function (this: XMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null) {
  try { const url = xhrUrls.get(this); if (url) inspect(url, body); } catch { /* idem */ }
  return originalSend.call(this, body);
};

export {};
