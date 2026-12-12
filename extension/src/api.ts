/**
 * Firefox expose `browser.*` (avec promesses) ; Chrome, `chrome.*` (avec promesses aussi
 * en Manifest V3). On prend celui qui existe : le reste du code est identique.
 */
declare const browser: typeof chrome | undefined;
export const ext: typeof chrome = typeof browser !== 'undefined' ? browser : chrome;

export const DEFAULT_SERVER = process.env.MELLON_SERVER as string;
