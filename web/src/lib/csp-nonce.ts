/**
 * This page's CSP nonce. Our Content-Security-Policy only accepts <style> tags carrying
 * it: the server writes a fresh one in <meta property="csp-nonce"> for every request
 * (server/src/http.ts). Libraries that add <style> tags must be given it:
 *  - Radix's dialogs read it from `__webpack_nonce__` (set in main.tsx);
 *  - Radix's ScrollArea takes it as a `nonce` prop (components/ui/scroll-area.tsx).
 */
export const cspNonce: string | undefined =
  document.querySelector<HTMLMetaElement>('meta[property="csp-nonce"]')?.nonce || undefined;
