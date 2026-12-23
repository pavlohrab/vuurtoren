/**
 * The bar of the chosen words: how many, Cancel, adding them, and a menu with the deck, Practice
 * these words and Talk about these.
 */
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { MoreHorizontal } from "lucide-react";
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Button,
  DropdownMenu,
  type DropdownMenuEntry,
  SelectBar,
  deckName,
  useNativeMode,
  useToast,
} from "@app/ui";
import { useServices } from "../../services/context.js";
import { errorText } from "../../services/errors.js";
import { useBackClose } from "../../shell/backStack.js";
import { plural } from "../../format.js";
import { useDeckChoice } from "../useDeckChoice.js";
import { ALL_WORDS } from "./WordsRoom.js";
import type { WordRow } from "./wordsList.js";

const num = new Intl.NumberFormat("en");
const PRACTICE_MAX = 30;
const TALK_MAX = 8;

/**
 * The chosen words that are still there. A filter takes a word out of the list but not out of the
 * words; a word that a sync removed is in neither, and is not counted.
 */
function useChosen(rows: WordRow[], selected: ReadonlySet<string>): WordRow[] {
  const services = useServices();
  const [seen, setSeen] = useState<{ rows: WordRow[]; byKey: Map<string, WordRow> }>({
    rows: [],
    byKey: new Map(),
  });
  if (seen.rows !== rows)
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
  }).data;
  const here = new Set(rows.map((r) => r.key));
  return [...selected].flatMap((key) => {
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

export function WordSelection({
  rows,
  selected,
  onDone,
  extra,
}: {
  rows: WordRow[];
  selected: ReadonlySet<string>;
  onDone: () => void;
  extra?: ReactNode;
}) {
  const services = useServices();
  const qc = useQueryClient();
  const toast = useToast();
  const native = useNativeMode();
  const navigate = useNavigate();
  const deckChoice = useDeckChoice("reading");
  const chosen = useChosen(rows, selected);
  const keys = chosen.map((r) => r.key);
  useBackClose(true, onDone);
  useEsc(onDone);

  // Words that have a card already are counted and left as they are.
  const add = useMutation({
    mutationFn: async (picked: WordRow[]) => {
      let added = 0;
      let skipped = 0;
      let failed = 0;
      let deck = "";
      const opts = deckChoice.chosen ? { deck: deckChoice.chosen } : undefined;
      for (const r of picked) {
        try {
          const e = r.entry ?? (await services.inspectWord(r.key));
          if (e.anki.status !== "absent") {
            skipped++;
            continue;
          }
          deck = (await services.addToAnki(e, opts)).deck;
          added++;
        } catch {
          failed++;
        }
      }
      return { added, skipped, failed, deck };
    },
    onSuccess: ({ added, skipped, failed, deck }) => {
      const notes = [
        added ? deckName(deck) : "",
        skipped ? `${skipped} already ${native ? "in your words" : "in Anki"}` : "",
        failed ? `${failed} could not be added` : "",
      ].filter(Boolean);
      toast(
        added ? `Added ${plural(added, "word")}${native ? "" : " to Anki"}` : "Nothing to add",
        notes.join(", ") || undefined,
      );
      onDone();
      for (const k of ["words", "inspect-word", "texts", "learner", "home", "textWords"])
        void qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e) => toast("Could not add the words", errorText(e)),
  });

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
      onCancel={onDone}
    >
      {extra}
      <DropdownMenu
        align="end"
        className="wm-menu"
        items={items}
        trigger={
          <Button variant="ghost" icon aria-label="Menu of the chosen words">
            <MoreHorizontal size={18} aria-hidden />
          </Button>
        }
      />
      <Button
        variant="primary"
        disabled={!chosen.length || add.isPending}
        onClick={() => add.mutate(chosen)}
      >
        {add.isPending ? "Adding…" : native ? "Add to my words" : "Add to Anki"}
      </Button>
    </SelectBar>
  );
}
