/** What a person loses by restoring a backup, asked before anything is written. */
export type RestoreSync = "none" | "keeps" | "later" | "code";

const DEVICES = {
  phone: { on: "on this phone", it: "this phone" },
  computer: { on: "on this computer", it: "this computer" },
  browser: { on: "in this browser", it: "this browser" },
} as const;

/** A device whose place does not take it after a restore. The owner has not seen this sentence yet. */
const connectAgain = (it: string): string =>
  `After the restore, ${it} stops syncing until you connect it again.`;

/** The device that started the sync on a server: it goes on at first. */
const mayStop = (it: string): string =>
  `After the restore, ${it} may stop syncing after a while. If it stops, connect it again.`;

export function restoreText(
  p: { made: Date; device: keyof typeof DEVICES; sync: RestoreSync },
  now: Date = new Date(),
): string {
  const day = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "long",
    ...(p.made.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  }).format(p.made);
  const from = `The backup is from ${day}.`;
  const { on, it } = DEVICES[p.device];
  if (p.sync === "none")
    return `${from} Everything you did ${on} after the backup was made is lost.`;
  const keep = "Your other devices keep what they have";
  const lost = `Changes ${on} that were not synced yet are lost.`;
  if (p.sync === "code") return `${from} ${keep}. ${lost} ${connectAgain(it)}`;
  const back = `${from} ${keep}, and it syncs back to ${it}. ${lost}`;
  return p.sync === "later" ? `${back} ${mayStop(it)}` : back;
}
