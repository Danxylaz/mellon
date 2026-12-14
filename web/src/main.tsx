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
import './styles/globals.css';

/**
 * Radix (dialogs) adds a <style> tag to lock page scrolling. Our Content-Security-Policy
 * only accepts <style> tags carrying this page's nonce: the server writes it in
 * <meta property="csp-nonce">, and Radix reads it from this global (a webpack convention
 * that its get-nonce helper follows).
 */
const nonce = document.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]')?.nonce;
if (nonce) (globalThis as { __webpack_nonce__?: string }).__webpack_nonce__ = nonce;

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
