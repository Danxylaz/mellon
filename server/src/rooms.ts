import { randomInt } from 'node:crypto';
import { ROOM_CODE_ALPHABET, ROOM_CODE_LENGTH, type ControlMode } from '../../shared/protocol.ts';
import { Room, type RoomOptions } from './room.ts';

export interface RoomManagerOptions extends RoomOptions {
  maxRooms: number;
  /** Un salon sans personne de connecté est supprimé après ce délai (ms). */
  emptyTtlMs: number;
}

/** Registre des salons, en mémoire. */
export class RoomManager {
  private rooms = new Map<string, Room>();
  private sweeper: NodeJS.Timeout;
  private readonly opts: RoomManagerOptions;

  constructor(opts: RoomManagerOptions) {
    this.opts = opts;
    this.sweeper = setInterval(() => this.sweep(), Math.min(60_000, opts.emptyTtlMs));
    this.sweeper.unref();
  }

  create(mode: ControlMode): Room | null {
    if (this.rooms.size >= this.opts.maxRooms) this.sweep();
    if (this.rooms.size >= this.opts.maxRooms) return null;
    let code: string;
    do {
      code = Array.from({ length: ROOM_CODE_LENGTH }, () => ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)]).join('');
    } while (this.rooms.has(code));
    const room = new Room(code, mode, this.opts);
    this.rooms.set(code, room);
    return room;
  }

  get(code: string): Room | undefined {
    return this.rooms.get(code.toUpperCase());
  }

  get size(): number { return this.rooms.size; }

  sweep(): void {
    const now = Date.now();
    for (const [code, room] of this.rooms) {
      if (room.emptySince !== null && now - room.emptySince > this.opts.emptyTtlMs) {
        room.destroy();
        this.rooms.delete(code);
      }
    }
  }

  close(): void {
    clearInterval(this.sweeper);
    for (const room of this.rooms.values()) room.destroy();
    this.rooms.clear();
  }
}
