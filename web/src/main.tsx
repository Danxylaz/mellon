/**
 * Entry point of the React site. Vite loads this file from web/index.html.
 *
 * React draws the whole page inside <div id="root">. StrictMode is a development aid: it
 * runs effects twice (mount → unmount → mount) to reveal effects that forget to clean up,
 * which matters for us since the hooks open WebSockets and create players.
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app.tsx';
import { cspNonce } from './lib/csp-nonce.ts';
import './styles/globals.css';

/**
 * Radix (dialogs) adds a <style> tag to lock page scrolling, which our CSP only accepts
 * with this page's nonce (see lib/csp-nonce.ts). Radix reads it from this global (a
 * webpack convention that its get-nonce helper follows).
 */
if (cspNonce) (globalThis as { __webpack_nonce__?: string }).__webpack_nonce__ = cspNonce;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
