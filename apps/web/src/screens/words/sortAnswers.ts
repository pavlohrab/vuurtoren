/** The answers of Sort new words: what each one saves, and what its Undo puts back. */
import type {
  AppServices,
  InspectorEntry,
  KnownUndo,
  LearnUndo,
  WrittenCard,
} from "../../services/types.js";
import { createSaveLine } from "../saveLine.js";

export type StackAnswer = "known" | "learn";

/** An answer that was saved. Without `undo` it changed nothing, or the words are in Anki. */
export interface SavedAnswer {
  key: string;
  undo?: { known: KnownUndo } | { learn: LearnUndo } | { added: number; after: WrittenCard[] };
}

/** Answers and Undos of the page are saved one after another, also after it is left. */
export const sortLine = createSaveLine();

/**
 * Save one answer with the word sheet's own actions: I know it is `markKnown`; Keep learning is
 * Learn next for a new or suspended card, adds a word without a card first, and leaves a word
 * already being learned as it is.
 */
export async function saveAnswer(
  services: AppServices,
  entry: InspectorEntry,
  answer: StackAnswer,
  deck: string | undefined,
  /** I know it, kept from the press (`keepKnown`). */
  mark?: () => ReturnType<AppServices["markKnown"]>,
): Promise<SavedAnswer> {
  const opts = deck ? { deck } : undefined;
  const { key } = entry;
  const { status, native, knownByYou } = entry.anki;
  if (answer === "known") {
    // The mark is there already. A second one would lose the time of the first with its Undo.
    if (!mark && native && knownByYou) return { key };
    const { undo } = await (mark ? mark() : services.markKnown(entry, opts));
    return undo ? { key, undo: { known: undo } } : { key };
  }
  if (status === "absent") {
    const { noteId } = await services.addToAnki(entry, opts);
    try {
      const { undo } = await services.learnNext(await services.inspectWord(key));
      return undo ? { key, undo: { added: noteId, after: undo.after } } : { key };
    } catch (e) {
      // Half saved is not saved: the card comes back as a word without a card.
      if (native) await services.removeWord?.(noteId).catch(() => {});
      throw e;
    }
  }
  if (status === "new" || status === "suspended") {
    const { undo } = await services.learnNext(entry);
    return undo ? { key, undo: { learn: undo } } : { key };
  }
  return { key };
}

/** Undo of a saved answer. false: the word was changed since, so it was left as it is. */
export async function takeBack(services: AppServices, { undo }: SavedAnswer): Promise<boolean> {
  if (!undo) return true;
  if ("known" in undo)
    return (await services.undoKnown!(undo.known, { unlessChanged: true })) !== false;
  if ("learn" in undo) return services.undoLearnNext!(undo.learn);
  return (await services.removeWord!(undo.added, undo.after)) !== false;
}
