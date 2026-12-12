/**
 * Page /extension : affiche la version installée (annoncée par le pont de l'extension,
 * <html data-mellon-extension="0.2.3">) et prévient si une version plus récente existe.
 */
import { isOutdated, type ExtensionInfo } from '../../shared/version.ts';

const installed = document.documentElement.dataset.mellonExtension;
const status = document.getElementById('ext-installed')!;
const update = document.getElementById('ext-update')!;
const latestEl = document.getElementById('ext-latest')!;

if (installed) status.textContent = `✓ L'extension Mellon ${installed} est installée dans ce navigateur.`;

void fetch('/api/extension').then((r) => (r.ok ? r.json() : null)).then((info: ExtensionInfo | null) => {
  if (!info) return;
  latestEl.textContent = `Dernière version : ${info.version}`;
  latestEl.hidden = false;
  if (installed && isOutdated(installed, info.version)) {
    status.hidden = true;
    update.textContent = `⚠ Ton extension Mellon (${installed}) n'est pas à jour : la version ${info.version} est disponible. Télécharge-la ci-dessous et suis « Mettre à jour ».`;
    update.hidden = false;
  }
}).catch(() => {});
