/**
 * The site's HTTP API (server/src/http.ts). Errors are thrown as ApiError with a message
 * ready to show: the server already writes its errors in French.
 */
import type { ControlMode } from '../../../shared/protocol.ts';
import { store } from '../ui.ts';

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

const OFFLINE = 'Impossible de joindre le serveur. Vérifie ta connexion.';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch {
    throw new ApiError(OFFLINE, 0);
  }
  const body = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!res.ok || !body) throw new ApiError(body?.error ?? 'Erreur inattendue du serveur.', res.status);
  return body;
}

/**
 * Creates a room. The host token stays in this browser (localStorage): it gives the host
 * role back after a reload or a lost connection. Same key as the pre-React pages, so hosts
 * keep their role across that update.
 */
export async function createRoom(mode: ControlMode): Promise<string> {
  const { code, hostToken } = await request<{ code: string; hostToken: string }>('/api/rooms', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ mode }),
  });
  store.set(`mellon.host.${code}`, hostToken);
  return code;
}

/** Public information on a room, or null if it does not exist (or no longer does). */
export async function getRoom(code: string): Promise<{ members: number } | null> {
  try {
    return await request<{ members: number }>(`/api/rooms/${code}`);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
}
