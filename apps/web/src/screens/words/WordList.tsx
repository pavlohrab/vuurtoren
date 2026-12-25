/**
 * The list of the words. It holds every word of the view and draws the ones in sight
 * (useWordWindow.ts). A row opens the word's card.
 */
import { ListFilter, SearchX } from "lucide-react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { metMeaningEntry } from "@app/core";
import { EmptyState, NoticeLine, Skeleton, useNativeMode } from "@app/ui";
import { starterBand } from "@app/anki";
import { ServicesProvider, useServices } from "../../services/context.js";
import { ErrorNotice } from "../../shell/ErrorNotice.js";
import { useFirstVisit } from "../../shell/firstVisit.js";
import { useIsComputer } from "../../shell/isComputer.js";
import { useWordInspector } from "../useWordInspector.js";
import { type LevelProgress, type StarterIndex, levelOf } from "./levels.js";
import { useTold } from "./toldState.js";
import { LIST_KEYS, LIST_KEYS_CARD, useCardBeside } from "./useCardBeside.js";
import { asListed } from "./useFieldCard.js";
import { useStarterSentences } from "./rowSentence.js";
import { useShownRows } from "./useShownRows.js";
import { useWordRows } from "./useWordRows.js";
import { useWordWindow } from "./useWordWindow.js";
import { WordRowView } from "./WordRowView.js";
import {
  type WordColumns,
  type WordRow,
  type WordsView,
  VIEWS,
  dueAgo,
  nextIn,
} from "./wordsList.js";
import type { WordsPageProps } from "./WordsPage.js";
import "./wordList.css";

interface WordListProps extends WordsPageProps {
  columns: WordColumns;
  selected: ReadonlySet<string> | null;
  onSelect: (key: string, on: boolean) => void;
  onOpen: (key: string) => void;
  /** The card over the list was closed. */
  onClosed: () => void;
  /** `read`: they are the words that were asked for. */
  onRows: (rows: WordRow[], read: boolean) => void;
  /** On a computer: what the list holds, in words, and whether the card lies over it. */
  desk?: { card: boolean; slot: HTMLElement | null; name: string } | undefined;
}

/** A word, or the head of the level that its words are of. */
type Line = { key: string; row: WordRow; at: number } | { key: string; level: number | null };

const num = new Intl.NumberFormat("en");
/** How long the first rows take to come: the last starts at 90 ms and takes 150. */
const CASCADE_MS = 300;
/** The heights that rows have at the usual text size, until they are measured. */
const HEIGHT = { phone: 65, computer: 46, line: 20, head: 48 };

export function WordList(p: WordListProps) {
  const { params, setSearch, onRows, selected } = p;
  const native = useNativeMode();
  const computer = useIsComputer(false);
  const data = useWordRows(params);
  const { view, index, next } = data;
  const starter = useStarterSentences();

  const box = useRef<HTMLDivElement>(null);
  const show = useShownRows(box, {
    rows: data.rows,
    asked: data.asked,
    ready: !data.reading && !data.pending,
    // What was read before shows at once, and what is read now takes its place.
    start: !data.pending,
    told: useTold(),
  });
  const { rows } = show;
  const read = show.began && !data.stale && !data.error;
  useEffect(() => onRows(rows, read), [onRows, rows, read]);

  const lines = useMemo(() => {
    const out: Line[] = [];
    let last: number | null | undefined;
    rows.forEach((row, at) => {
      const level = data.grouped && index ? levelOf(index, row.key) : undefined;
      if (level !== undefined && level !== last) out.push({ key: `level ${level}`, level });
      last = level;
      out.push({ key: row.key, row, at });
    });
    return out;
  }, [rows, data.grouped, index]);
  const keys = useMemo(() => lines.map((l) => l.key), [lines]);

  const whenOf = (row: WordRow): string | undefined => {
    if (row.due !== undefined) return dueAgo(row.due).replace(/^d/, "D");
    const at = row.state === "learning" || row.comesBack ? next?.[row.key] : undefined;
    return at === undefined ? undefined : `Next review ${nextIn(at)}`;
  };

  const drawn = show.began && !data.error && rows.length > 0;
  const section = useRef<HTMLElement>(null);
  const beside = useCardBeside({
    on: !!p.desk?.card,
    slot: p.desk?.slot ?? null,
    list: section,
    rows,
    drawn,
    asked: show.asked,
    stale: data.stale,
    name: p.desk?.name ?? "",
    leaves: view !== "all",
    word: params.word,
    setSearch,
    onClosed: p.onClosed,
    onActed: (key) => {
      show.act(key);
      // It is done: the bar does not count it anymore.
      if (selected?.has(key)) p.onSelect(key, false);
    },
  });
  const chosen = p.desk?.card ? beside.chosen : params.word;
  const stop = p.desk?.card ? beside.stop : undefined;

  // The row with the focus, and the word on the card, stay drawn.
  const [focused, setFocused] = useState<string | null>(null);
  // The row that takes the focus when the row it was in has left: null is the empty list's button.
  const [heir, setHeir] = useState<{ key: string | null } | null>(null);
  const kept = useMemo(
    () =>
      // Often the same row, which is drawn once.
      [...new Set([focused, chosen, stop, heir?.key])]
        .flatMap((k) => (k ? [keys.indexOf(k)] : []))
        .filter((i) => i >= 0),
    [focused, chosen, stop, heir, keys],
  );
  const { list, margin } = useWordWindow({
    box,
    keys,
    kept,
    asked: data.asked,
    drawn,
    shape: computer ? "computer" : "phone",
    estimate: (i) => {
      const line = lines[i]!;
      if (!("row" in line)) return HEIGHT.head;
      // A computer has it beside the state, on the same line.
      if (computer) return HEIGHT.computer;
      return HEIGHT.phone + (whenOf(line.row) ? HEIGHT.line : 0);
    },
  });

  // The first five rows come one by one, once in this run of the app, and never after a scroll.
  const first = useFirstVisit("words-page", data.asked);
  const [came, setCame] = useState(false);
  const some = rows.length > 0;
  useEffect(() => {
    if (!some || came) return;
    const t = setTimeout(() => setCame(true), CASCADE_MS);
    return () => clearTimeout(t);
  }, [some, came]);

  const open = useOpenWord(p, rows, show.act, setHeir);
  useEffect(() => {
    if (!heir) return;
    const at = [...(section.current?.querySelectorAll<HTMLElement>(".wl-row") ?? [])].find(
      (el) => el.dataset["key"] === heir.key,
    );
    const button =
      at?.querySelector(".wl-open") ?? section.current?.querySelector(".wl-none button");
    if (button instanceof HTMLElement) button.focus({ preventScroll: true });
  }, [heir]);

  const name = VIEWS.find((v) => v.id === view)?.label ?? "";
  const all = () =>
    setSearch({ state: undefined, source: undefined, level: undefined, q: undefined });
  let body: ReactNode;
  if (data.error)
    body = (
      <ErrorNotice
        title="Your words could not be loaded."
        error={data.error}
        onRetry={data.retry}
      />
    );
  else if (!show.began)
    body = (
      <div className="wl-wait" role="status" aria-label="Loading your words">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} />
        ))}
      </div>
    );
  else if (!rows.length)
    body = (
      <None
        view={view}
        query={params.q}
        source={params.source}
        narrowed={data.narrowed}
        onAll={all}
        onClear={() => setSearch({ q: undefined })}
      />
    );
  else
    body = (
      <div
        ref={box}
        role="list"
        aria-label={view === "all" ? "All words" : name}
        className="wl-rows"
        data-due={view === "due" ? "" : undefined}
        data-decks={p.columns.decks ? "" : undefined}
        aria-keyshortcuts={p.desk?.card ? (beside.isOpen ? LIST_KEYS_CARD : LIST_KEYS) : undefined}
        style={{ height: list.getTotalSize() }}
        data-first={first && !came ? "" : undefined}
        onPointerDown={show.press}
        onFocus={(e) =>
          setFocused(e.target.closest<HTMLElement>("[data-key]")?.dataset["key"] ?? null)
        }
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setFocused(null);
        }}
      >
        {list.getVirtualItems().map((item) => {
          const line = lines[item.index];
          if (!line) return null;
          const isWord = "row" in line;
          return (
            <div
              key={item.key}
              ref={list.measureElement}
              role="listitem"
              className={isWord ? "wl-row" : "wl-head"}
              data-index={item.index}
              data-key={line.key}
              style={{ top: item.start - margin }}
              {...(isWord
                ? {
                    "aria-setsize": rows.length,
                    "aria-posinset": line.at + 1,
                    "data-on": line.key === chosen ? "" : undefined,
                    "aria-current": p.desk?.card && line.key === chosen ? "true" : undefined,
                    // A meaning under its word.
                    "data-meaning": line.row.meaning && isUnder(rows, line.at) ? "" : undefined,
                  }
                : {})}
            >
              {isWord ? (
                <WordRowView
                  row={line.row}
                  when={native ? whenOf(line.row) : undefined}
                  level={index ? levelOf(index, line.key) : null}
                  computer={computer}
                  columns={p.columns}
                  starter={computer ? starter : undefined}
                  chosen={selected || computer ? !!selected?.has(line.key) : undefined}
                  choosing={selected !== null}
                  // With the card over the list, Tab goes from the chosen row to the card.
                  tab={!p.desk?.card || line.key === stop}
                  onSelect={p.onSelect}
                  onOpen={p.desk?.card ? beside.open : open.word}
                />
              ) : (
                <LevelHead index={index!} level={line.level} progress={data.progress} />
              )}
            </div>
          );
        })}
      </div>
    );

  return (
    <section ref={section} aria-labelledby="wp-list-h" className="wl">
      <h2 id="wp-list-h" className="k-sr">
        {p.desk?.name ?? (view === "all" ? "All words" : name)}
      </h2>
      {data.old && !data.error ? (
        <NoticeLine tone="problem" action={{ label: "Try again", onAct: data.retry }}>
          Your words could not be loaded.
        </NoticeLine>
      ) : null}
      {body}
      {open.sheet}
      {open.own(beside.card)}
    </section>
  );
}

/** The word that a meaning is of stands above it, itself or with other meanings between. */
function isUnder(rows: readonly WordRow[], at: number): boolean {
  for (let i = at - 1; i >= 0 && rows[i]!.lemma === rows[at]!.lemma; i--)
    if (!rows[i]!.meaning) return true;
  return false;
}

/** The card of the word in the address. */
function useOpenWord(
  { params, onClosed, onOpen, desk }: WordListProps,
  rows: readonly WordRow[],
  onActed: (key: string) => void,
  onLeft: (heir: { key: string | null }) => void,
) {
  const services = useServices();
  // Where the card lies over the list there is no sheet.
  const beside = !!desk?.card;
  const computer = !!desk;
  const { word } = params;
  const inspector = useWordInspector(
    "reading",
    useCallback((_act: unknown, key: string) => onActed(key), [onActed]),
    { sheet: true },
  );
  const { openKey, close, current } = inspector;

  const from = useRef<Element | null>(null);
  const open = useCallback(
    (key: string, el: Element) => {
      from.current = el;
      onOpen(key);
    },
    [onOpen],
  );
  useEffect(() => {
    // Without a word in the address the browser's Back has closed the card.
    if (beside || !word) close();
    else openKey(word, from.current);
    from.current = null;
  }, [word, beside, openKey, close]);
  // The card was closed: the address has no word then.
  const was = useRef(false);
  const latest = useRef(onClosed);
  useLayoutEffect(() => {
    latest.current = onClosed;
  });
  useEffect(() => {
    if (was.current && current === null && !beside) latest.current();
    was.current = current !== null;
  }, [current, beside]);

  // The row of the word can leave while its card is open, or just after. The focus then goes to the
  // row that took its place, unless the person has moved it.
  const stood = useRef<{ key: string; at: number } | null>(null);
  useEffect(() => {
    const key = word ?? stood.current?.key;
    if (!key || beside) return;
    const at = rows.findIndex((r) => r.key === key);
    if (at >= 0) stood.current = { key, at };
    const left = stood.current;
    if (at >= 0 || word || current !== null || left?.key !== key) return;
    stood.current = null;
    const has = document.activeElement;
    // The sheet has given the focus to the nearest row that it found.
    if (has && has !== document.body && !has.closest(".k-sheet, .wl")) return;
    onLeft({ key: rows[Math.min(left.at, rows.length - 1)]?.key ?? null });
  }, [rows, word, current, beside, onLeft]);

  // A meaning met while reading opens as itself, with the sentence it was met in. The row goes when
  // the word gets a state, and the card still shows it.
  const met = useRef(new Map<string, WordRow>());
  useLayoutEffect(() => {
    for (const r of rows) if (r.sentence && r.gloss) met.current.set(r.key, r);
  }, [rows]);
  const own = useMemo(
    () => ({
      ...services,
      inspectWord: async (key: string) => {
        const entry = await services.inspectWord(key);
        const row = met.current.get(key);
        if (row) return metMeaningEntry(entry, row.gloss!, row.sentence!, row.sentenceHighlight);
        return computer ? asListed(entry) : entry;
      },
    }),
    [services, computer],
  );
  return {
    word: open,
    /** The card with these services. */
    own: (card: ReactNode) => <ServicesProvider services={own}>{card}</ServicesProvider>,
    sheet: beside ? null : <ServicesProvider services={own}>{inspector.portal}</ServicesProvider>,
  };
}

const EMPTY: Partial<Record<WordsView, string>> = {
  decide: "You have no words met while reading.",
  new: "You have no new words.",
  learning: "You are not learning any words now.",
  known: "You have no known words.",
  ignored: "You have no ignored words.",
};

/** Nothing to show: the sentence takes the list's place, with the one way back. */
function None(p: {
  view: WordsView;
  query: string | undefined;
  source: string | undefined;
  narrowed: boolean;
  onAll: () => void;
  onClear: () => void;
}) {
  const link = (label: string, onClick: () => void) => (
    <button type="button" className="k-link k-link--sm" onClick={onClick}>
      {label}
    </button>
  );
  const all = link("Show all words", p.onAll);
  let what: Omit<Parameters<typeof EmptyState>[0], "title"> & { title: ReactNode };
  if (p.query)
    what = {
      icon: <SearchX size={20} aria-hidden />,
      title: (
        <>
          No word matches “<span lang="nl">{p.query}</span>”.
        </>
      ),
      action: link("Clear the search", p.onClear),
    };
  else {
    const icon = <ListFilter size={20} aria-hidden />;
    const line = EMPTY[p.view];
    if (p.source === "practice-again")
      what = {
        icon,
        title: "Every answer in your last lesson was right.",
        action: all,
      };
    else if (p.view === "due" && !p.narrowed)
      what = {
        icon,
        title: "Nothing due",
        description: "Words come back here when they are due.",
        action: all,
      };
    else if (line && !p.narrowed) what = { icon, title: line, action: all };
    else
      what = {
        icon,
        title: "No words match",
        description: "Try another view, source or search.",
        action: all,
      };
  }
  return (
    <div className="wl-none" role="status">
      <div className="k-empty">
        <div className="k-empty-icon">{what.icon}</div>
        <p className="k-empty-title">{what.title}</p>
        {what.description ? <p className="wl-none-more">{what.description}</p> : null}
        <div className="k-empty-actions">{what.action}</div>
      </div>
    </div>
  );
}

/** "A2 1,001 to 1,500" and "352 of 500 known", over the words of the level. */
function LevelHead({
  index,
  level,
  progress,
}: {
  index: StarterIndex;
  level: number | null;
  progress: LevelProgress[] | undefined;
}) {
  const at = index.levels.find((l) => l.level === level);
  const known = progress?.find((l) => l.level === level);
  if (!at || level === null) return <h3>Other words</h3>;
  return (
    <h3>
      <span>
        <b>{starterBand(level)}</b> {num.format(at.from)} to {num.format(at.to)}
      </span>{" "}
      {known ? (
        <span className="wl-known">
          {num.format(known.known)} of {num.format(known.size)} known
        </span>
      ) : null}
    </h3>
  );
}
