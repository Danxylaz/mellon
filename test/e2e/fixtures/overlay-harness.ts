/**
 * Bundled by test/e2e/extension-ui.spec.ts and loaded into a blank page: the extension's
 * panels (overlay.ts, lobby.ts) outside any platform, with made-up data.
 */
import { Lobby } from '../../../extension/src/lobby.ts';
import { Overlay } from '../../../extension/src/overlay.ts';

(window as unknown as { mellon: unknown }).mellon = { Overlay, Lobby };
