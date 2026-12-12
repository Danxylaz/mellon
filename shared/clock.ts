/**
 * Estimation du décalage entre l'horloge locale et celle du serveur (principe de NTP).
 *
 * Le client envoie un ping avec son heure `c`, le serveur répond avec son heure `s`.
 * À la réception (heure `r`), l'aller-retour vaut rtt = r - c, et on suppose que le
 * serveur a lu son horloge à mi-chemin : offset = s - (c + rtt/2).
 *
 * Les mesures avec un gros aller-retour sont les moins fiables (le trajet aller et le
 * retour ont pu être asymétriques), donc on garde la médiane des meilleures.
 */
export class ClockSync {
  private samples: { offset: number; rtt: number }[] = [];
  private _offset = 0;

  add(clientSent: number, serverTime: number, clientReceived: number): void {
    const rtt = clientReceived - clientSent;
    if (rtt < 0 || rtt > 10_000) return;
    this.samples.push({ offset: serverTime - (clientSent + rtt / 2), rtt });
    if (this.samples.length > 10) this.samples.shift();

    const best = [...this.samples].sort((a, b) => a.rtt - b.rtt).slice(0, Math.ceil(this.samples.length / 2));
    const offsets = best.map((x) => x.offset).sort((a, b) => a - b);
    this._offset = offsets[Math.floor(offsets.length / 2)]!;
  }

  get offset(): number { return this._offset; }
  get synced(): boolean { return this.samples.length > 0; }
  get rtt(): number {
    if (!this.samples.length) return 0;
    return Math.min(...this.samples.map((x) => x.rtt));
  }

  /** Heure actuelle dans l'horloge du serveur (ms). */
  now(): number { return Date.now() + this._offset; }
}
