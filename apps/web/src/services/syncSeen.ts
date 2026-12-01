/**
 * B7 · Sync you can see: the last sync that ran on this device and how many changes it brought
 * from the other devices. The top bar shows it (SyncIndicator); a failure shows as degraded.
 */
export interface SyncSeen {
  at: number;
  /** Changes that came in from the other devices. */
  applied: number;
}

let last: SyncSeen | null = null;
const listeners = new Set<() => void>();

export function noteSync(applied: number): void {
  last = { at: Date.now(), applied };
  for (const l of listeners) l();
}

export const lastSync = (): SyncSeen | null => last;

export function subscribeSync(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}
