/**
 * The 5,000 most common words as a picture, on a computer: a square for each word in rows by level,
 * with the card of one of them beside it. The arrows go from square to square, Enter goes to the
 * card and Escape closes it.
 */
import { useQuery } from "@tanstack/react-query";
import { Link, Navigate, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useContext,
} from "react";
import { type StarterWord, starterBand, starterLevelOfRank } from "@app/anki";
import { splitMeaningKey, type WordState } from "@app/core";
import {
  ComputerFrameContext,
  NoticeLine,
  PageSheet,
  Skeleton,
  useNativeMode,
  useNativeModeKnown,
} from "@app/ui";
import { loadStarterWords } from "../../services/starterWords.js";
import { useIsComputer } from "../../shell/isComputer.js";
import { UpLink } from "../../shell/UpLink.js";
import { stepsBackTo } from "../../shell/viewTransition.js";
import { goalSentence } from "../progress/goalText.js";
import { useRoute } from "../today/useRoute.js";
import { bandsOf, type FieldLayout, layField, moveIn, placeOf, squareAt } from "./fieldLayout.js";
import { useWordField } from "./levelData.js";
import type { FieldWord } from "./levels.js";
import { isField, OVER } from "./useCardBeside.js";
import { useListCountsRead, useWordRows } from "./useWordRows.js";
import { WordMapCard } from "./WordMapCard.js";
import { WordsColumns } from "./WordsColumns.js";
import { IN_ANKI } from "./WordsPage.js";
import { ErrorNotice } from "../../shell/ErrorNotice.js";
import "./wordMap.css";

const num = new Intl.NumberFormat("en");
/** Holds the height of a line that is still read. */
const HELD = "\u00a0";
/** As on Words: the address takes the last word that an arrow went to. */
const PAUSE_MS = 250;
/** The entry of a card that was opened again, so the browser's Back closes it. */
const CARD = "map";

const STATE: Record<WordState, string> = {
  known: "Known",
  learning: "Learning",
  seen: "Met while reading",
  ignored: "Ignored",
  unknown: "Not in your words",
};
/**
 * The colors of the picture. New words and words met while reading stay gray. A word that is
 * learned has its color in the lower half, so the three differ without their colors too.
 */
const COLORS = ["Known", "Learning", "Not yet"] as const;
const colorOf = (state: WordState) => (state === "known" ? 0 : state === "learning" ? 1 : 2);

/** A phone has no room for it. */
export function WordMap() {
  return useIsComputer(false) ? <MapPage /> : <Navigate to="/words" replace />;
}

const useStarter = () =>
  useQuery({
    queryKey: ["starter-words"],
    queryFn: loadStarterWords,
    staleTime: Infinity,
    gcTime: Infinity,
  }).data;

function MapPage() {
  const computer = useContext(ComputerFrameContext);
  const field = useWordField();
  const list = useStarter();
  const words = useMemo(() => list && new Map(list.map((w) => [w.rank, w])), [list]);
  const anki = !useNativeMode();
  const read = useNativeModeKnown();
  const route = useRoute();
  const goal = route.data?.current.words;
  const { data } = field;
  const { history } = useRouter();
  /** Opened from Words: its own entry has the filter and the place. */
  const toWords = (e: ReactMouseEvent) => {
    if (e.button !== 0 || e.metaKey || e.altKey || e.ctrlKey || e.shiftKey) return;
    const steps = stepsBackTo(history, "/words");
    if (steps === undefined) return;
    e.preventDefault();
    history.go(-steps);
  };
  // The number of the filter Known in Words, with the words that have no square.
  const { counts } = useListCountsRead();
  const known = data && counts?.known;
  return (
    <div className="page wmap" data-look="0.5">
      <PageSheet
        title={
          known === undefined
            ? "The 5,000 words"
            : known === 0
              ? "No words known yet"
              : `${num.format(known)} ${known === 1 ? "word" : "words"} known`
        }
        line={
          read && anki
            ? IN_ANKI
            : goal
              ? (goalSentence(goal) ?? undefined)
              : route.isPending
                ? HELD
                : undefined
        }
        back={
          <UpLink to="/words" onClick={toWords}>
            <ArrowLeft size={16} aria-hidden /> Words
          </UpLink>
        }
        notice={
          !field.isError ? null : computer ? (
            <ErrorNotice
              title="Your words could not be loaded."
              error={field.error}
              onRetry={() => void field.refetch()}
            />
          ) : (
            <NoticeLine
              tone="problem"
              action={{ label: "Try again", onAct: () => void field.refetch() }}
            >
              Your words could not be loaded.
            </NoticeLine>
          )
        }
      >
        <WordsColumns>
          {(cols) =>
            data?.length && words ? (
              <Picture field={data} words={words} beside={cols > 1} />
            ) : field.isError ? null : (
              <div className="wp-mid" role="status" aria-label="Loading your words">
                <Skeleton className="wmap-wait" />
              </div>
            )
          }
        </WordsColumns>
      </PageSheet>
    </div>
  );
}

/** What was given by name in the address, else the first word that is still to learn. */
function firstAt(field: readonly FieldWord[], word: string | undefined): number {
  const at = word === undefined ? -1 : find(field, word);
  return at >= 0
    ? at
    : Math.max(
        0,
        field.findIndex((w) => w.state === "unknown"),
      );
}
/** A merged word stands in more than one place: the first is the one that counts. */
const find = (field: readonly FieldWord[], key: string) =>
  field.findIndex((w) => w.key === splitMeaningKey(key).lemma);

function Picture({
  field,
  words,
  beside,
}: {
  field: FieldWord[];
  words: ReadonlyMap<number, StarterWord>;
  beside: boolean;
}) {
  const { word }: { word?: string } = useSearch({ strict: false });
  const navigate = useNavigate();
  const { history } = useRouter();
  const [at, setAt] = useState(() => firstAt(field, word));
  const [isOpen, setOpen] = useState(true);

  // Something else changed the address: the browser's Back, or a link.
  const [written, setWritten] = useState(word);
  const [seen, setSeen] = useState(word);
  if (seen !== word) {
    setSeen(word);
    if (word !== written) {
      setWritten(word);
      setOpen(word !== undefined);
      if (word !== undefined) setAt(firstAt(field, word));
    }
  }
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const write = (key: string | undefined, how: "push" | "replace") => {
    // Another page was chosen and is still loading: writing the word would bring this one back.
    if (history.location.pathname !== "/words/map") return;
    setWritten(key);
    void navigate({
      to: "/words/map",
      search: key === undefined ? {} : { word: key },
      ...(how === "push"
        ? { state: (s) => ({ ...s, cardOver: CARD }) }
        : { replace: true, state: true }),
    });
  };

  const pic = useRef<HTMLDivElement>(null);
  const aside = useRef<HTMLElement>(null);
  const foot = useRef<HTMLDivElement>(null);
  const layout = useLayout(field, pic, foot);
  const [over, setOver] = useState(-1);
  /** The word that was clicked is said, when Settings says so. One that an arrow went to is not. */
  const clicked = useRef<string | null>(null);
  const [toCard, setToCard] = useState<object | null>(null);
  useLayoutEffect(() => {
    if (toCard) aside.current?.querySelector("h2")?.focus({ preventScroll: true });
  }, [toCard]);
  const [moved, setMoved] = useState<object | null>(null);
  const square = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (moved) square.current?.scrollIntoView({ block: "nearest" });
  }, [moved]);

  const go = (to: number, open: boolean) => {
    setAt(to);
    const { key } = field[to]!;
    clearTimeout(timer.current);
    if (isOpen) timer.current = setTimeout(() => write(key, "replace"), PAUSE_MS);
    else if (open) {
      setOpen(true);
      write(key, "push");
    }
  };
  const close = () => {
    clearTimeout(timer.current);
    const had = aside.current?.contains(document.activeElement);
    setOpen(false);
    setWritten(undefined);
    if (history.location.state.cardOver === CARD) history.back();
    else if (word !== undefined) write(undefined, "replace");
    if (had) pic.current?.focus({ preventScroll: true });
  };

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.altKey || e.metaKey || e.shiftKey) return;
    if ((e.key === "Enter" || e.key === " ") && !e.ctrlKey) {
      e.preventDefault();
      if (!isOpen) go(at, true);
      setToCard({});
      return;
    }
    const to = moveIn(layout, at, e.key, e.ctrlKey);
    if (to === null) return;
    e.preventDefault();
    setMoved({});
    if (to !== at) go(to, false);
  };
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (!isOpen || e.defaultPrevented || e.isComposing) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const target = e.target instanceof Element ? e.target : null;
    if (!target || isField(target) || document.querySelector(OVER)) return;
    if (target !== document.body && !target.closest(".wmap")) return;
    if (e.key === "Escape") {
      e.preventDefault();
      return close();
    }
    const key = e.key.toLowerCase();
    const act = key === "a" ? "add" : key === "i" ? "know" : null;
    if (!act || e.repeat) return;
    // The card's own button: it is there, and on, only when it can be pressed.
    aside.current
      ?.querySelector<HTMLButtonElement>(`.k-card-foot button[data-act="${act}"]`)
      ?.click();
  });
  useEffect(() => {
    const down = (e: KeyboardEvent) => onKey(e);
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, []);

  const [inPicture, setInPicture] = useState(false);
  const under = (e: { clientX: number; clientY: number }) => {
    const box = pic.current!.getBoundingClientRect();
    return squareAt(layout, e.clientX - box.left, e.clientY - box.top);
  };
  const id = useId();
  const here = field[at]!;
  const spot = placeOf(layout, at);
  const nameOf = (i: number) => {
    const w = words.get(field[i]!.rank);
    return { dutch: w ? [w.article, w.word].filter(Boolean).join(" ") : field[i]!.key, w };
  };
  const now = nameOf(at);
  const band = starterBand(starterLevelOfRank(here.rank));
  const tip = over >= 0 ? { ...nameOf(over), ...placeOf(layout, over) } : null;
  return (
    <>
      <section className="wp-mid wmap-mid" aria-label="Picture of the words">
        <div className="wmap-row">
          <div className="wmap-levels" aria-hidden>
            {layout.bands.map((b) => (
              <b key={b.name} style={{ top: b.top }}>
                {b.name}
              </b>
            ))}
          </div>
          <div
            ref={pic}
            className="wmap-pic"
            role="listbox"
            tabIndex={0}
            aria-label={`The ${num.format(field.length)} most common Dutch words, by level`}
            aria-activedescendant={`${id}-${at}`}
            aria-keyshortcuts={isOpen ? "A I Escape" : undefined}
            style={{ height: layout.height }}
            onKeyDown={onKeyDown}
            onFocus={() => setInPicture(true)}
            onBlur={() => setInPicture(false)}
            onPointerMove={(e: ReactPointerEvent) =>
              setOver(e.pointerType === "mouse" ? under(e) : -1)
            }
            onPointerLeave={() => setOver(-1)}
            onClick={(e) => {
              const to = under(e);
              if (to < 0) return;
              clicked.current = field[to]!.key;
              go(to, true);
            }}
          >
            <Squares field={field} layout={layout} />
            <div
              ref={square}
              key={at}
              id={`${id}-${at}`}
              role="option"
              aria-selected
              aria-setsize={field.length}
              aria-posinset={at + 1}
              className="wmap-on"
              style={{ left: spot.x, top: spot.y, width: layout.cell, height: layout.cell }}
            >
              <span className="k-sr">
                <span lang="nl">{now.dutch}</span>, {now.w?.gloss}. {STATE[here.state]}, {band}.
              </span>
            </div>
            {tip && over !== at ? (
              <div className="wmap-tip" aria-hidden style={{ left: tip.x, top: tip.y }}>
                <b lang="nl">{tip.dutch}</b> {tip.w?.gloss}{" "}
                <span className="wmap-tip-state">{STATE[field[over]!.state]}</span>
              </div>
            ) : null}
          </div>
        </div>
        <div ref={foot} className="wmap-under">
          <ul className="wmap-legend">
            {COLORS.map((name, i) => (
              <li key={name}>
                <i data-color={i} aria-hidden /> {name}
              </li>
            ))}
          </ul>
          <Outside />
        </div>
      </section>
      {isOpen ? (
        <aside
          ref={aside}
          className="wp-card wmap-card"
          data-below={beside ? undefined : ""}
          aria-label="Card of the word"
        >
          <WordMapCard
            at={here}
            listed={now.w}
            fromPicture={inPicture}
            place={`${band}, word ${num.format(at + 1)} of ${num.format(field.length)}`}
            sayIt={(key) => clicked.current === key && ((clicked.current = null), true)}
            onClose={close}
          />
        </aside>
      ) : null}
    </>
  );
}

/** The room that the picture has: up to the foot of the window, with what stands under it. */
function useLayout(
  field: readonly FieldWord[],
  pic: RefObject<HTMLDivElement | null>,
  foot: RefObject<HTMLDivElement | null>,
): FieldLayout {
  const bands = useMemo(() => bandsOf(field), [field]);
  const [room, setRoom] = useState({ width: 0, height: 0, dpr: 1 });
  useLayoutEffect(() => {
    const el = pic.current;
    const page = document.getElementById("content");
    if (!el || !page) return;
    const look = () => {
      const top = el.getBoundingClientRect().top - page.getBoundingClientRect().top;
      const next = {
        width: el.clientWidth,
        height: Math.floor(
          page.clientHeight - (top + page.scrollTop) - (foot.current?.offsetHeight ?? 0),
        ),
        dpr: window.devicePixelRatio || 1,
      };
      setRoom((was) =>
        was.width === next.width && was.height === next.height && was.dpr === next.dpr ? was : next,
      );
    };
    look();
    const sizes = new ResizeObserver(look);
    for (const of of [el, foot.current, el.closest(".page"), page]) if (of) sizes.observe(of);
    // The zoom of the browser.
    window.addEventListener("resize", look);
    return () => {
      sizes.disconnect();
      window.removeEventListener("resize", look);
    };
  }, [pic, foot]);
  return useMemo(() => layField(bands, room), [bands, room]);
}

/** Goes up when the page gets other colors. */
function useColors(): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    const more = () => setN((n) => n + 1);
    const theme = new MutationObserver(more);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const asks = ["(prefers-color-scheme: dark)", "(forced-colors: active)"].map((q) =>
      window.matchMedia(q),
    );
    for (const q of asks) q.addEventListener("change", more);
    return () => {
      theme.disconnect();
      for (const q of asks) q.removeEventListener("change", more);
    };
  }, []);
  return n;
}

function Squares({ field, layout }: { field: readonly FieldWord[]; layout: FieldLayout }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const colors = useColors();
  const { cell, cols, height } = layout;
  const width = cell * cols;
  useLayoutEffect(() => {
    const el = canvas.current;
    const g = el?.getContext("2d");
    if (!el || !g) return;
    const dpr = window.devicePixelRatio || 1;
    el.width = Math.round(width * dpr);
    el.height = Math.round(height * dpr);
    const style = getComputedStyle(el);
    const fill = COLORS.map((_, i) => style.getPropertyValue(`--wmap-${i}`).trim());
    const side = Math.round(cell * dpr);
    const gap = Math.max(1, Math.round(1.5 * dpr));
    const size = side - gap;
    const half = Math.ceil(size / 2);
    field.forEach((w, i) => {
      const at = placeOf(layout, i);
      const x = Math.round(at.x * dpr);
      const y = Math.round(at.y * dpr);
      const color = colorOf(w.state);
      g.fillStyle = fill[color === 1 ? 2 : color]!;
      g.fillRect(x, y, size, color === 1 ? size - half : size);
      if (color !== 1) return;
      g.fillStyle = fill[1]!;
      g.fillRect(x, y + size - half, size, half);
    });
  }, [field, layout, cell, width, height, colors]);
  return <canvas ref={canvas} aria-hidden style={{ width, height }} />;
}

/** The learner's words that the picture has no square for. The link shows them in Words. */
function Outside() {
  const { rows, index, pending, error } = useWordRows({ level: "other", group: "none" });
  const count = useMemo(
    () =>
      new Set(
        rows.map((r) => splitMeaningKey(r.key).lemma).filter((word) => !index?.rank.has(word)),
      ).size,
    [rows, index],
  );
  if (pending || error || !count) return null;
  return (
    <p className="wmap-outside">
      {count === 1
        ? "1 of your words is not in this picture."
        : `${num.format(count)} of your words are not in this picture.`}{" "}
      <Link to="/words" search={{ level: "other" }} className="k-link k-link--sm">
        {count === 1 ? "Open it in Words" : "Open them in Words"}
      </Link>
    </p>
  );
}
