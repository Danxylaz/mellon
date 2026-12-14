/** Display helpers for the room page. */

/** A playback time: 83 → "1:23", 4453 → "1:14:13". Unknown (NaN) → "--:--". */
export function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '--:--';
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** "24:13 sur 41:02": the text a screen reader says for the progress bar. */
export function spokenProgress(time: number, duration: number): string {
  return Number.isFinite(duration) ? `${formatClock(time)} sur ${formatClock(duration)}` : formatClock(time);
}

/** A list of names in French: "Inès", "Inès et Hugo", "Inès, Hugo et Malik". */
export function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} et ${names.at(-1)}`;
}

/**
 * Avatar color of a member (DESIGN.md › Colors › Avatars): the four avatar colors in order
 * of arrival, then again. `index` is the member's position in the room's member list,
 * which the server keeps in order of arrival.
 */
export function avatarTone(index: number): 1 | 2 | 3 | 4 {
  return ((index % 4) + 1) as 1 | 2 | 3 | 4;
}
