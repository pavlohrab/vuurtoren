/**
 * Choosing words: the bar with how many, Cancel and adding them, and what the menu over the list
 * does with them (the deck, Practice these words, Talk about these).
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Button,
  type DropdownMenuEntry,
  SelectBar,
  deckName,
  useNativeMode,
  useToast,
} from "@app/ui";
import { useServices } from "../../services/context.js";
import { errorText } from "../../services/errors.js";
import type { KnownUndo } from "../../services/types.js";
import { useBackClose } from "../../shell/backStack.js";
import { plural } from "../../format.js";
import { RUNGS } from "../../shell/todayBadge.js";
import { useDeckChoice } from "../useDeckChoice.js";
import { ALL_WORDS } from "./levelData.js";
import type { WordRow } from "./wordsList.js";

const num = new Intl.NumberFormat("en");
const PRACTICE_MAX = 30;
const TALK_MAX = 8;

/**
 * The chosen words that are still there. A filter takes a word out of the list but not out of the
 * words; a word that a sync removed is in neither, and is not counted.
 */
function useChosen(rows: WordRow[], selected: ReadonlySet<string> | null): WordRow[] {
  const services = useServices();
  const [seen, setSeen] = useState<{ rows: WordRow[]; byKey: Map<string, WordRow> }>({
    rows: [],
    byKey: new Map(),
  });
  if (selected && seen.rows !== rows)
    setSeen({ rows, byKey: new Map([...seen.byKey, ...rows.map((r) => [r.key, r] as const)]) });
  const all = useQuery({
    queryKey: ["words", "all-keys"],
    queryFn: async () => {
      const [words, met] = await Promise.all([
        services.words({ limit: ALL_WORDS, withMeanings: true }),
        services.wordsToDecide({ limit: ALL_WORDS }),
      ]);
      return new Set([...words, ...met].map((w) => w.key));
    },
    placeholderData: keepPreviousData,
    enabled: !!selected,
  }).data;
  const here = new Set(rows.map((r) => r.key));
  return [...(selected ?? [])].flatMap((key) => {
    const row = seen.byKey.get(key);
    return row && (!all || all.has(key) || here.has(key)) ? [row] : [];
  });
}

/** Esc leaves selecting, after whatever is open on top has taken its own. */
function useEsc(onEsc: () => void) {
  const latest = useRef(onEsc);
  useLayoutEffect(() => {
    latest.current = onEsc;
  });
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // An Esc in a field with text empties the field.
      if (e.target instanceof HTMLInputElement && e.target.type === "search" && e.target.value)
        return;
      latest.current();
    };
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, []);
}

/** The chosen words, the deck they go to, and what the list's menu does with them. */
export function useChoosing(rows: WordRow[], selected: ReadonlySet<string> | null) {
  const navigate = useNavigate();
  const deckChoice = useDeckChoice("reading");
  const chosen = useChosen(rows, selected);
  const keys = chosen.map((r) => r.key);

  const deck = deckChoice.addDeck;
  const items: DropdownMenuEntry[] = [
    ...(deck
      ? [
          {
            label: "Deck",
            value: deck.deck,
            options: deck.options.map((o) => ({ value: o.deck, label: deckName(o.deck) })),
            onPick: deck.onDeckChange,
          },
        ]
      : []),
    {
      label: "Practice these words",
      disabled: !keys.length,
      onSelect: () =>
        void navigate({
          to: "/practice",
          search: { words: keys.slice(0, PRACTICE_MAX).join(",") },
        }),
    },
    {
      label: "Talk about these",
      disabled: !keys.length,
      onSelect: () =>
        void navigate({ to: "/talk", search: { words: keys.slice(0, TALK_MAX).join(",") } }),
    },
  ];

  return { chosen, deck: deckChoice.chosen, items };
}

export function WordSelection({
  chosen,
  deck,
  desk,
  menu,
  onDone,
}: {
  chosen: WordRow[];
  /** The deck picked in the menu. */
  deck: string | undefined;
  /** A computer has I know them beside Add. */
  desk: boolean;
  /** The menu of the list, where the bar has room for it. */
  menu: ReactNode;
  /** These words are done, or Cancel without any. What was chosen meanwhile stays chosen. */
  onDone: (done?: string[]) => void;
}) {
  const services = useServices();
  const qc = useQueryClient();
  const toast = useToast();
  const native = useNativeMode();
  useBackClose(true, () => onDone());
  useEsc(() => onDone());

  // The bar goes with its buttons: the focus goes to what stands over the list.
  useEffect(
    () => () =>
      void requestAnimationFrame(() => {
        if (document.activeElement === document.body)
          document.querySelector<HTMLElement>(".wm-acts button")?.focus({ preventScroll: true });
      }),
    [],
  );

  const refresh = () => {
    for (const k of ["words", "inspect-word", "texts", "learner", "home", "textWords", "review"])
      void qc.invalidateQueries({ queryKey: [k] });
    // The rungs say which words count as known: the list, the levels and the counts go by them.
    void qc.invalidateQueries({ queryKey: RUNGS });
  };

  // Words that have a card already are counted and left as they are.
  const add = useMutation({
    mutationFn: async (picked: WordRow[]) => {
      let added = 0;
      let skipped = 0;
      let failed = 0;
      let into = "";
      const opts = deck ? { deck } : undefined;
      for (const r of picked) {
        try {
          const e = r.entry ?? (await services.inspectWord(r.key));
          if (e.anki.status !== "absent") {
            skipped++;
            continue;
          }
          into = (await services.addToAnki(e, opts)).deck;
          added++;
        } catch {
          failed++;
        }
      }
      return { added, skipped, failed, into };
    },
    onSuccess: ({ added, skipped, failed, into }, picked) => {
      const notes = [
        added ? deckName(into) : "",
        skipped ? `${skipped} already ${native ? "in your words" : "in Anki"}` : "",
        failed ? `${failed} could not be added` : "",
      ].filter(Boolean);
      toast(
        added ? `Added ${plural(added, "word")}${native ? "" : " to Anki"}` : "Nothing to add",
        notes.join(", ") || undefined,
      );
      onDone(picked.map((r) => r.key));
      refresh();
    },
    onError: (e) => toast("Could not add the words", errorText(e)),
  });

  const know = useMutation({
    mutationFn: async (picked: WordRow[]) => {
      const undos: (KnownUndo | undefined)[] = [];
      const left: string[] = [];
      let error: unknown;
      for (const r of picked) {
        try {
          const e = r.entry ?? (await services.inspectWord(r.key));
          undos.push((await services.markKnown(e, deck ? { deck } : undefined)).undo);
        } catch (e) {
          left.push(r.key);
          error = e;
        }
      }
      return { undos, left, error };
    },
    onSuccess: ({ undos, left, error }, picked) => {
      // Undo where it really undoes: your own cards. Anki's cards change in Anki.
      const back = undos.filter((u) => u !== undefined);
      const canUndo = back.length > 0 && back.length === undos.length && !!services.undoKnown;
      if (undos.length)
        toast(
          undos.length === 1 ? "Marked as known" : `${plural(undos.length, "word")} known`,
          undefined,
          canUndo ? { label: "Undo", onAct: () => unknow.mutate(back) } : undefined,
        );
      if (left.length) toast("Could not change the words", errorText(error));
      onDone(picked.map((r) => r.key).filter((key) => !left.includes(key)));
      refresh();
    },
  });
  const unknow = useMutation({
    mutationFn: async (undos: KnownUndo[]) => {
      for (const u of undos) await services.undoKnown!(u);
    },
    onSuccess: () => void toast("Not marked as known anymore"),
    onError: (e) => toast("Could not undo", errorText(e)),
    onSettled: () => refresh(),
  });
  const busy = add.isPending || know.isPending;

  return (
    <SelectBar
      count={
        <>
          <b>
            {num.format(chosen.length)} {chosen.length === 1 ? "word" : "words"}
          </b>{" "}
          to add
        </>
      }
      onCancel={() => onDone()}
    >
      {menu}
      {desk ? (
        <Button
          variant="secondary"
          disabled={!chosen.length || busy}
          onClick={() => know.mutate(chosen)}
        >
          I know them
        </Button>
      ) : null}
      <Button
        variant="primary"
        disabled={!chosen.length || busy}
        onClick={() => add.mutate(chosen)}
      >
        {add.isPending ? "Adding…" : native ? "Add to my words" : "Add to Anki"}
      </Button>
    </SelectBar>
  );
}
