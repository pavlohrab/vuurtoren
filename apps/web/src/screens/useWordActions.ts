/**
 * The word inspector's actions (Add to Anki or to my words with the deck picker, Learn next,
 * Mark known, Ignore, Follow your Anki card), shared by every screen that opens the inspector.
 */
import { useIsMutating, useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { type SenseCard, type WordChange, senseEntry } from "@app/core";
import { type CardAct, type WordInspectorProps, deckName, useNativeMode, useToast } from "@app/ui";
import { useServices } from "../services/context.js";
import { errorText } from "../services/errors.js";
import type { AddSource } from "../services/profileTypes.js";
import type { InspectorEntry, KnownUndo } from "../services/types.js";
import { useDeckChoice } from "./useDeckChoice.js";

type ActionProps = Pick<
  WordInspectorProps,
  | "busy"
  | "addDeck"
  | "onAddToAnki"
  | "onLearnNext"
  | "onMarkKnown"
  | "onReset"
  | "onRelearn"
  | "onUndo"
  | "undoLabel"
>;

/** Names the word actions, so that a card opened again knows that one still runs. */
const WORD_ACT = ["word-act"];
/** How long "✓ Added · Undo" (or "✓ Known · Undo") stays after the action. */
const UNDO_MS = 5000;

/** Cached views that show word states; refreshed after any word action. */
export const WORD_VIEWS = ["texts", "words", "learner", "textWords", "home", "practice", "reading"];

/**
 * Mutations for the inspector. `refresh` runs after a successful action, with the word's new
 * state when the action knows it (e.g. the reader plans its text again); the word lists and
 * summaries are marked stale either way. `changed` hears the word's new state at once, so a
 * screen can update every place the word shows. `quiet` is true for a word whose open card says its
 * new state itself: then there is no toast. A failure always has one. `onDone` hears each success and what
 * was done.
 */
export function useWordActions(
  source: AddSource,
  refresh?: (key: string, change?: WordChange) => Promise<unknown>,
  changed?: (key: string, change: WordChange) => void,
  card: { quiet?: (key: string) => boolean; onDone?: (key: string, act: CardAct) => void } = {},
) {
  const services = useServices();
  const qc = useQueryClient();
  const toast = useToast();
  const say = (key: string, ...what: Parameters<typeof toast>) => {
    if (!card.quiet?.(key)) toast(...what);
  };
  const native = useNativeMode();
  // The open word card shows the new state at once, before its refetch comes back.
  const tell = (key: string, change: WordChange) => {
    const patch = (d: InspectorEntry | null | undefined) =>
      d && d.key === key ? { ...d, state: change } : d;
    qc.setQueriesData<InspectorEntry | null>({ queryKey: ["inspect"] }, patch);
    qc.setQueriesData<InspectorEntry | null>({ queryKey: ["inspect-word"] }, patch);
    changed?.(key, change);
  };
  const deckChoice = useDeckChoice(source);
  const deckOpts = deckChoice.chosen ? { deck: deckChoice.chosen } : undefined;

  const done = async (act: CardAct, key: string, change?: WordChange) => {
    card.onDone?.(key, act);
    await Promise.all([
      refresh?.(key, change),
      qc.invalidateQueries({ queryKey: ["inspect"] }),
      qc.invalidateQueries({ queryKey: ["inspect-word"] }),
    ]);
    // The reader's own `refresh` has just refetched its page: not a second time.
    for (const k of WORD_VIEWS) {
      if (refresh && k === "reading") continue;
      void qc.invalidateQueries({ queryKey: [k] });
    }
  };

  // The mutations take the entry they act on as a variable, never "whatever is loaded now".
  // The word just added to my words, for a few seconds: its card offers Undo (native only).
  const [justAdded, setJustAdded] = useState<{ key: string; noteId: number } | null>(null);
  // The word just marked known, for a few seconds: Undo puts its cards back (native only).
  const [justKnown, setJustKnown] = useState<{ key: string; undo: KnownUndo } | null>(null);
  const addToAnki = useMutation({
    mutationKey: WORD_ACT,
    mutationFn: (e: InspectorEntry) => services.addToAnki(e, deckOpts),
    onSuccess: async ({ deck, noteId }, e) => {
      tell(e.key, "learning");
      say(e.key, native ? "Added to your words" : "Added to Anki", deckName(deck));
      if (native && services.removeWord) setJustAdded({ key: e.key, noteId });
      await done("add", e.key, "learning");
    },
    onError: (e) =>
      toast(native ? "Could not add the word" : "Could not add to Anki", errorText(e)),
  });
  const learnNext = useMutation({
    mutationKey: WORD_ACT,
    mutationFn: (e: InspectorEntry) => services.learnNext(e),
    onSuccess: async (_r, e) => {
      // The card's line stays the same for this one.
      toast("Marked to learn next");
      await done("learn", e.key);
    },
    onError: (e) => toast("Could not move the card", errorText(e)),
  });
  const markKnown = useMutation({
    mutationKey: WORD_ACT,
    mutationFn: (e: InspectorEntry) => services.markKnown(e, deckOpts),
    onSuccess: async ({ addedToDeck, undo }, e) => {
      tell(e.key, "known");
      if (undo && services.undoKnown) setJustKnown({ key: e.key, undo });
      // Undo on the toast too: a word list moves on to the next word, and the card with it.
      say(
        e.key,
        "Marked as known",
        addedToDeck
          ? `${native ? "Added to your words" : "Added to Anki"}, ${deckName(addedToDeck)}`
          : undefined,
        // Undo only where it really undoes: your own cards (Anki's cards change in Anki).
        undo && services.undoKnown
          ? { label: "Undo", onAct: () => undoKnown.mutate({ key: e.key, undo }) }
          : undefined,
      );
      await done("know", e.key, "known");
    },
    onError: (e) => toast("Could not mark the word as known", errorText(e)),
  });
  const resetState = useMutation({
    mutationKey: WORD_ACT,
    mutationFn: (e: InspectorEntry) => services.resetWordState(e.key),
    onSuccess: async (_r, e) => {
      say(
        e.key,
        e.state === "known"
          ? "Not marked as known anymore"
          : e.state === "ignored"
            ? "Not ignored anymore"
            : native
              ? "Following your practice here"
              : "Following your Anki card",
      );
      const act =
        e.state === "ignored" ? "unignore" : native ? "followPractice" : ("followAnki" as const);
      await done(act, e.key);
    },
    onError: (e) => toast("Could not reset the word", errorText(e)),
  });
  const undo = useMutation({
    mutationKey: WORD_ACT,
    mutationFn: (added: { key: string; noteId: number }) => services.removeWord!(added.noteId),
    onSuccess: async (_r, added) => {
      setJustAdded(null);
      say(added.key, "Taken out of your words");
      await done("undo", added.key);
    },
    onError: (e) => toast("Could not undo", errorText(e)),
  });
  const undoKnown = useMutation({
    mutationKey: WORD_ACT,
    mutationFn: (k: { key: string; undo: KnownUndo }) => services.undoKnown!(k.undo),
    onSuccess: async (_r, k) => {
      setJustKnown(null);
      say(k.key, "Not marked as known anymore");
      await done("undo", k.key);
    },
    onError: (e) => toast("Could not undo", errorText(e)),
  });
  const relearn = useMutation({
    mutationKey: WORD_ACT,
    mutationFn: (e: InspectorEntry) => services.relearnWord!(e),
    onSuccess: async (_r, e) => {
      tell(e.key, "learning");
      say(e.key, "Back to learning", "It comes back with your new words.");
      await done("relearn", e.key, "learning");
    },
    onError: (e) => toast("Could not change the word", errorText(e)),
  });
  // Of every screen, also of a card that was closed with its action still running.
  const busy = useIsMutating({ mutationKey: WORD_ACT }) > 0;
  // Undo is off while an action runs, and its time starts when it can be used.
  useEffect(() => {
    if (!justAdded || busy) return;
    const t = setTimeout(() => setJustAdded(null), UNDO_MS);
    return () => clearTimeout(t);
  }, [justAdded, busy]);
  useEffect(() => {
    if (!justKnown || busy) return;
    const t = setTimeout(() => setJustKnown(null), UNDO_MS);
    return () => clearTimeout(t);
  }, [justKnown, busy]);

  return {
    deckChoice,
    /**
     * Study on a meaning's row of `entry`'s card (your own cards): a meaning with no card gets one,
     * a card not studied yet is studied first.
     */
    senseStudy(entry: InspectorEntry | null) {
      if (!entry?.senseCards) return undefined;
      return {
        busy,
        onStudy: (row: SenseCard) => {
          const e = senseEntry(entry, row);
          if (row.anki.status === "absent") addToAnki.mutate(e);
          else learnNext.mutate(e);
        },
      };
    },
    /** WordInspector props acting on `entry`. */
    props(entry: InspectorEntry | null): ActionProps {
      return {
        busy,
        addDeck: deckChoice.addDeck,
        onAddToAnki: () => entry && addToAnki.mutate(entry),
        onLearnNext: () => entry && learnNext.mutate(entry),
        onMarkKnown: () => entry && markKnown.mutate(entry),
        onReset: () => entry && resetState.mutate(entry),
        ...(native && services.relearnWord
          ? { onRelearn: () => entry && relearn.mutate(entry) }
          : {}),
        ...(entry && justKnown?.key === entry.key
          ? { onUndo: () => undoKnown.mutate(justKnown), undoLabel: "✓ Known" }
          : {
              onUndo:
                entry && justAdded?.key === entry.key ? () => undo.mutate(justAdded) : undefined,
            }),
      };
    },
  };
}
