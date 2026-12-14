/**
 * Pages rendered by the React app (web/index.html). Both the Node server and the Vite dev
 * server read this list: the server answers these paths with web/index.html.
 * Client-side routing itself lives in web/src/app.tsx; keep the two in step.
 */
const APP_ROUTES: RegExp[] = [
  /^\/$/, // home
  /^\/r\/[A-Za-z0-9]{6}\/?$/, // a room
  /^\/extension\/?$/, // extension download and install steps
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
