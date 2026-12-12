/**
 * Un « WebSocket » qui passe par le service worker (voir background.ts, relay()).
 * Il a la même forme qu'un vrai : MellonClient l'utilise sans savoir la différence.
 */
import type { SocketLike } from '../../web/src/core/client.ts';
import { ext } from './api.ts';
import type { WsDown, WsUp } from './messages.ts';

export class PortSocket implements SocketLike {
  readyState = 0; // CONNECTING
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  private port: chrome.runtime.Port | null;

  constructor(url: string) {
    this.port = ext.runtime.connect({ name: 'ws' });
    this.port.onMessage.addListener((m: WsDown) => {
      if (m.t === 'open') { this.readyState = 1; this.onopen?.(); }
      else if (m.t === 'msg') this.onmessage?.({ data: m.data });
      else this.finish();
    });
    // Service worker arrêté, extension rechargée… : comme une coupure réseau.
    this.port.onDisconnect.addListener(() => this.finish());
    this.post({ t: 'open', url });
  }

  send(data: string): void { this.post({ t: 'send', data }); }

  close(): void {
    this.port?.disconnect();
    this.finish();
  }

  private post(m: WsUp): void { try { this.port?.postMessage(m); } catch { this.finish(); } }

  private finish(): void {
    if (this.readyState === 3) return;
    this.readyState = 3; // CLOSED
    this.port = null;
    this.onclose?.();
  }
}
