/**
 * The rule for a device that joined data in this first visit: what it joined has the answers. From
 * then on no answer here writes a profile, moves the words or adds any, whatever is pressed.
 */
import type { ImportSummary } from "../../services/nativeTypes.js";
import type { SyncStatus } from "../../services/syncTypes.js";
import type { AppServices } from "../../services/types.js";

/** Who is in the first visit, as far as joining goes. */
export interface Visitor {
  phone: boolean;
  /** "I already use Vuurtoren on another device" was pressed in this visit (`Draft.otherDevice`). */
  otherDevice: boolean;
}

/**
 * Joined in this visit: the data of another device is here. A computer can only join by the way of
 * the other device, so one that syncs without it did so before and may choose its decks. A device
 * that began the sync itself (`began`) did not join, nor did a phone that is alone there.
 */
export function joinedHere(s: SyncStatus | undefined, { phone, otherDevice }: Visitor): boolean {
  if (!s?.place || s.began) return false;
  if (otherDevice) return true;
  return phone && !(!!s.last && s.devices.length === 1 && s.devices[0]!.self);
}

const NOTHING_MOVED: ImportSummary = {
  notes: 0,
  cards: 0,
  reviews: 0,
  vocabNotes: 0,
  media: 0,
  skippedMedia: 0,
  words: 0,
  other: 0,
  dueADay: 0,
};

/** Waits for what sync does now, at most 15 s. */
export const syncFirst = (services: AppServices): Promise<unknown> =>
  Promise.race([
    services.syncNow().catch(() => undefined),
    new Promise((done) => setTimeout(done, 15_000)),
  ]);

/**
 * The services of the first visit. Each write that says where the words live looks at the sync as
 * it is now, since a join can end after the page was drawn. `onJoined` runs when it kept one back.
 */
export function visitServices(
  services: AppServices,
  visitor: () => Visitor,
  onJoined: () => Promise<unknown>,
): AppServices {
  const joined = async () => {
    const who = visitor();
    let status = await services.syncStatus();
    // Left with Back while the passphrase was opening the data: that join still goes on.
    if (!status.place && (who.phone || who.otherDevice)) {
      await syncFirst(services);
      status = await services.syncStatus();
    }
    if (!joinedHere(status, who)) return false;
    await onJoined();
    return true;
  };
  return {
    ...services,
    saveLanguageProfile: async (profile) => {
      if (!(await joined())) await services.saveLanguageProfile(profile);
    },
    addStarterLevels: async (...args) =>
      (await joined()) ? { added: 0, skipped: 0 } : services.addStarterLevels(...args),
    moveFromAnki: async (...args) =>
      (await joined()) ? NOTHING_MOVED : services.moveFromAnki(...args),
  };
}
