/**
 * Liste des adaptateurs, du plus précis au plus général. Pour en ajouter un : créer
 * adapters/monsite.ts (voir README, « Ajouter un adaptateur »), l'importer ici, et
 * déclarer ses domaines dans extension/manifest.json.
 */
import type { Adapter } from './base.ts';
import { crunchyroll } from './crunchyroll.ts';
import { disney } from './disney.ts';
import { generic } from './generic.ts';
import { netflix } from './netflix.ts';
import { prime } from './prime.ts';
import { youtube } from './youtube.ts';

export const ADAPTERS: Adapter[] = [netflix, prime, crunchyroll, disney, youtube, generic];

export function adapterFor(loc: Location): Adapter {
  return ADAPTERS.find((a) => a.matches(loc))!;
}
