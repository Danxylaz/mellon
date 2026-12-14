/**
 * Pages rendered by the React app (web/index.html). Both the Node server and the Vite dev
 * server read this list, so a page moves from the legacy site to React in one place.
 * Client-side routing itself lives in web/src/app.tsx; keep the two in step.
 */
const APP_ROUTES: RegExp[] = [
  /^\/$/, // home
  /^\/design\/?$/, // theme preview, migration step 1
  /^\/r\/[A-Za-z0-9]{6}\/?$/, // a room
];

export function isAppRoute(pathname: string): boolean {
  return APP_ROUTES.some((re) => re.test(pathname));
}

/**
 * Placeholder that Vite writes as the `nonce` of the page's tags and in
 * <meta property="csp-nonce">. The Node server replaces it with a random value on every
 * request and allows that value in its Content-Security-Policy (server/src/http.ts).
 */
export const CSP_NONCE_PLACEHOLDER = '__CSP_NONCE__';
