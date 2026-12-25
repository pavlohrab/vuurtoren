/** What a person loses by restoring a backup, asked before anything is written. */
export type RestoreSync = "none" | "keeps" | "may" | "code";

const DEVICES = {
  phone: { on: "on this phone", it: "this phone" },
  computer: { on: "on this computer", it: "this computer" },
  browser: { on: "in this browser", it: "this browser" },
} as const;

/** A device whose place does not take it after a restore. The owner has not seen this sentence yet. */
const connectAgain = (it: string): string =>
  `After the restore, ${it} stops syncing until you connect it again.`;

/**
 * A device on a server that may have joined, and then it stops, or may have started the sync with
 * 0.4.10 or older, and then it goes on: those versions did not keep which.
 */
const mayStop = (it: string): string =>
  `After the restore, ${it} may stop syncing. If it stops, connect it again.`;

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
  if (p.sync === "may") return `${from} ${keep}. ${lost} ${mayStop(it)}`;
  return `${from} ${keep}, and ${it} gets that back when you sync. ${lost}`;
}
