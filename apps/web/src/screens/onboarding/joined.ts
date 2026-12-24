/**
 * The rule for a device that joined data in this first visit: what it joined has the answers. From
 * then on no answer here writes a profile or the minutes a day, moves the words or adds any,
 * whatever is pressed.
 */
import { profileMode } from "@app/core";
import { MoveStopped } from "../../services/errors.js";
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
 * that began the sync itself (`began`) did not join, nor did a phone that is alone there. Where the
 * others have no profile (`noProfile`), nobody has answered yet: the questions are for this person.
 */
export function joinedHere(s: SyncStatus | undefined, { phone, otherDevice }: Visitor): boolean {
  if (!s?.place || s.began || s.noProfile) return false;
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
 * `joined` asks the same for a step that has to know before it writes.
 */
export function visitServices(
  services: AppServices,
  who: Visitor,
  onJoined: () => Promise<unknown>,
): { services: AppServices; joined: () => Promise<boolean> } {
  /** A join outlasted one wait: no step waits for it a second time. */
  let late = false;
  const wait = async () => {
    let ended = false;
    const syncNow = () =>
      services.syncNow().finally(() => {
        ended = true;
        late = false;
      });
    await syncFirst({ ...services, syncNow });
    late = !ended;
  };
  const joined = async () => {
    let status = await services.syncStatus();
    // Left with Back while the passphrase was opening the data: that join still goes on.
    if (!status.place && (who.phone || who.otherDevice) && !late) {
      await wait();
      status = await services.syncStatus();
    }
    if (!joinedHere(status, who)) return false;
    await onJoined();
    return true;
  };
  const visit: AppServices = {
    ...services,
    saveLanguageProfile: async (profile) => {
      if (!(await joined())) await services.saveLanguageProfile(profile);
    },
    addStarterLevels: async (...args) =>
      (await joined()) ? { added: 0, skipped: 0 } : services.addStarterLevels(...args),
    saveSettings: async (given) => {
      const { minutesPerDay, ...rest } = given;
      if (minutesPerDay === undefined || !(await joined())) return services.saveSettings(given);
      if (Object.keys(rest).length) await services.saveSettings(rest);
    },
    moveFromAnki: async (onProgress) => {
      if (await joined()) return NOTHING_MOVED;
      try {
        return await services.moveFromAnki(onProgress, joined);
      } catch (e) {
        if (e instanceof MoveStopped) return NOTHING_MOVED;
        throw e;
      }
    },
    // Beside words in Vuurtoren a file goes in; beside words in Anki it would move them.
    importPackage: async (...args) => {
      const inAnki = async () => {
        const profile = await services.languageProfile();
        return !!profile && profileMode(profile) === "connected";
      };
      return (await joined()) && (await inAnki()) ? NOTHING_MOVED : services.importPackage(...args);
    },
  };
  return { services: visit, joined };
}
