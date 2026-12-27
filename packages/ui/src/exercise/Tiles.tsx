import {
  type Dispatch,
  type MouseEvent,
  type RefObject,
  type SetStateAction,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import type { Exercise } from "@app/core";
import { cn } from "../cn.js";
import type { ExerciseCardProps } from "../ExerciseCard.js";
import { flipFrom as flyFrom } from "../motion.js";
import { useWordRow, wordIn } from "../WordText.js";
import { bare, fold, type Mode } from "./shared.js";

interface TilesState {
  e: Exercise;
  mode: Mode;
  pieces: readonly string[];
  picked: number[];
  setPicked: Dispatch<SetStateAction<number[]>>;
  missed: boolean;
  answered: boolean;
  saving: boolean;
  motion: boolean;
  sayDutch: boolean;
  say: (text: string, rate?: number) => void;
  sayTimer: RefObject<number | undefined>;
  setHints: Dispatch<SetStateAction<number>>;
  onWord: ExerciseCardProps["onWord"];
  onTick: ExerciseCardProps["onTick"];
}

/** A click that came from Enter or Space. */
const byKey = (ev: MouseEvent) => ev.detail === 0;

/**
 * `from`, moved so that a box of `size` starts from its middle: on a computer's sheet a placed word is
 * larger than its tile.
 */
const middled = (from: DOMRect, size: DOMRect): DOMRect =>
  from.width === size.width && from.height === size.height
    ? from
    : new DOMRect(
        from.left + (from.width - size.width) / 2,
        from.top + (from.height - size.height) / 2,
        size.width,
        size.height,
      );

/** A sentence being built: moving the tiles, the hint and holding a tile. */
export function useTiles({
  e,
  mode,
  pieces,
  picked,
  setPicked,
  missed,
  answered,
  saving,
  motion,
  sayDutch,
  say,
  sayTimer,
  setHints,
  onWord,
  onTick,
}: TilesState) {
  const poolRef = useRef<HTMLDivElement | null>(null);
  /** Where every tile was just before the learner moved one (the sentence's and the pool's). */
  const tilesFrom = useRef<{
    built: Map<number, DOMRect>;
    pool: Map<number, DOMRect>;
    placed: number[];
  } | null>(null);
  /**
   * Places or takes back tiles. Each tile that moves flies from where it is on screen now, so a
   * tile tapped again mid-flight turns round from there.
   */
  const moveTiles = (next: SetStateAction<number[]>) => {
    // What was sent stays on the screen, so that Try again sends what is seen.
    if (saving) return;
    if (motion) {
      const boxes = (root: HTMLElement | null, attr: string) =>
        new Map(
          [...(root?.querySelectorAll<HTMLElement>(`[${attr}]`) ?? [])].map((el) => [
            Number(el.getAttribute(attr)),
            el.getBoundingClientRect(),
          ]),
        );
      tilesFrom.current = {
        built: boxes(builtRef.current, "data-piece"),
        pool: boxes(poolRef.current, "data-tile"),
        placed: picked,
      };
    }
    setPicked(next);
  };
  /** The tile that a key just pressed. It goes away, and the focus would fall to the page with it. */
  const pressed = useRef<number | null>(null);
  /** Puts a word in the sentence, with its sound. */
  const placeTile = (i: number, key = false) => {
    if (saving) return;
    if (key) pressed.current = i;
    moveTiles((cur) => [...cur, i]);
    onTick?.();
    say(pieces[i]!);
  };
  const takeBack = (at: number | "last", key = false) => {
    if (saving) return;
    if (key && at !== "last") pressed.current = picked[at] ?? null;
    moveTiles((cur) => {
      const n = at === "last" ? cur.length - 1 : at;
      return cur.filter((_, m) => m !== n);
    });
  };
  // On the page the next Enter would send the unfinished sentence. So the focus goes to the next
  // free word, after the last one to Check, and with a word that is taken back.
  useLayoutEffect(() => {
    const at = pressed.current;
    if (at === null) return;
    pressed.current = null;
    const next = [...pieces.keys()]
      .map((n) => (at + n) % pieces.length)
      .find((i) => !picked.includes(i));
    const built = builtRef.current;
    // In a lesson Check is in the bar, outside of the card.
    const to =
      next === undefined
        ? (built?.closest(".k-lesson") ?? built?.closest(".ex-card"))?.querySelector<HTMLElement>(
            ".ex-check",
          )
        : poolRef.current?.querySelector<HTMLElement>(`[data-tile="${next}"]`);
    to?.focus();
  }, [picked]);
  // A missed sentence: the tiles in the wrong place flash, then glide into the right order
  //. The same buttons move, so it reads as one motion.
  const builtRef = useRef<HTMLDivElement | null>(null);
  const flipFrom = useRef<Map<number, DOMRect> | null>(null);
  useEffect(() => {
    if (!(missed && mode === "scramble")) return;
    // No glide to play (the tiles don't make the answer word by word, or they're in order):
    // the sentence is still said, once.
    const sayOnly = () => {
      if (!sayDutch) return undefined;
      const t = window.setTimeout(() => say(e.answer), 550);
      return () => window.clearTimeout(t);
    };
    const words = e.answer.split(/\s+/);
    const used = new Set<number>();
    const right: number[] = [];
    for (const w of words) {
      const k = pieces.findIndex((p, j) => !used.has(j) && bare(p) === bare(w));
      if (k < 0) return sayOnly(); // pieces that don't make the answer word by word
      used.add(k);
      right.push(k);
    }
    if (right.join() === picked.join()) return sayOnly();
    // Movement off: the right order stands at once, and the sentence is still said.
    if (!motion) {
      setPicked(right);
      return sayOnly();
    }
    const t = window.setTimeout(() => {
      const map = new Map<number, DOMRect>();
      for (const el of builtRef.current?.querySelectorAll<HTMLElement>("[data-piece]") ?? [])
        map.set(Number(el.dataset["piece"]), el.getBoundingClientRect());
      flipFrom.current = map;
      setPicked(right);
    }, 750);
    return () => window.clearTimeout(t);
  }, [missed]);
  useLayoutEffect(() => {
    const from = flipFrom.current;
    if (!from) return;
    flipFrom.current = null;
    for (const el of builtRef.current?.querySelectorAll<HTMLElement>("[data-piece]") ?? []) {
      const a = from.get(Number(el.dataset["piece"]));
      if (!a) continue;
      const b = el.getBoundingClientRect();
      el.animate(
        [
          { transform: `translate(${a.left - b.left}px, ${a.top - b.top}px)` },
          { transform: "none" },
        ],
        { duration: 550, easing: "cubic-bezier(.2,.9,.25,1)" },
      );
      el.classList.add("ex-piece--now-right");
    }
    if (sayDutch) sayTimer.current = window.setTimeout(() => say(e.answer), 450);
  }, [picked]);
  // The learner's own move: a placed tile flies from the pool, a tile taken back flies home, and
  // the tiles left in the sentence close the gap (G3, G4).
  useLayoutEffect(() => {
    const from = tilesFrom.current;
    if (!from) return;
    tilesFrom.current = null;
    const fly = (el: HTMLElement, box: DOMRect | undefined) => {
      if (!box) return;
      // Measure the box it ends in, not where a flight still running holds it.
      for (const a of el.getAnimations?.() ?? []) {
        a.onfinish = a.oncancel = null;
        a.cancel();
      }
      const flight = flyFrom(el, middled(box, el.getBoundingClientRect()));
      if (!flight) return;
      // Over the other tiles on the way (the pool comes later in the page).
      el.style.zIndex = "1";
      flight.onfinish = flight.oncancel = () => {
        el.style.zIndex = "";
      };
    };
    for (const el of builtRef.current?.querySelectorAll<HTMLElement>("[data-piece]") ?? []) {
      const i = Number(el.dataset["piece"]);
      fly(el, from.built.get(i) ?? from.pool.get(i));
    }
    for (const el of poolRef.current?.querySelectorAll<HTMLElement>("[data-tile]") ?? []) {
      const i = Number(el.dataset["tile"]);
      if (from.placed.includes(i) && !picked.includes(i)) fly(el, from.built.get(i));
    }
  }, [picked]);

  const scrambleAnswer = () => picked.map((i) => pieces[i]).join(" ");
  /** Hint while building: place the next tile of the right sentence (counts as help). */
  const nextTile = () => {
    if (answered || saving) return;
    const right = e.answer.split(/\s+/).map(fold).filter(Boolean);
    const placed = picked.map((i) => fold(pieces[i]!));
    // Undo a wrong start first, so the hint always builds on a right one.
    if (placed.some((w, n) => w !== right[n])) {
      moveTiles([]);
      setHints((h) => h + 1);
      return;
    }
    const want = right[placed.length];
    const at = pieces.findIndex((p, i) => !picked.includes(i) && fold(p) === want);
    if (at >= 0) {
      moveTiles((cur) => [...cur, at]);
      setHints((h) => h + 1);
    }
  };
  const holdTimer = useRef<number | null>(null);
  const touch = useRef(false);
  const peek = (piece: string, el: HTMLElement) => {
    if (!onWord) return;
    setHints((h) => h + 1);
    onWord(piece, undefined, el);
  };
  return {
    poolRef,
    builtRef,
    placeTile,
    takeBack,
    scrambleAnswer,
    nextTile,
    holdTimer,
    touch,
    peek,
  };
}

/** From here on the sentence stands smaller on the sheet, so that it takes two lines at most. */
const LONG_BUILT = 70;

interface BuiltProps {
  e: Exercise;
  builtRef: RefObject<HTMLDivElement | null>;
  picked: number[];
  pieces: readonly string[];
  missed: boolean;
  answered: boolean;
  motion: boolean;
  takeBack: (at: number, key: boolean) => void;
  /** It stands on a computer's sheet, as words on a line. */
  sheet?: boolean;
  /** Answered, a tile opens the card of its word. */
  onWord?: ExerciseCardProps["onWord"];
}

/** The sentence so far. */
export function Built({
  e,
  builtRef,
  picked,
  pieces,
  missed,
  answered,
  takeBack,
  motion,
  sheet = false,
  onWord,
}: BuiltProps) {
  const word = useWordRow();
  /** The tiles with a word in them, which open it: a number does not. */
  const words = answered && onWord ? picked.filter((i) => wordIn(pieces[i] ?? "")) : [];
  // Movement off: nothing glides, so the right order is marked as soon as it stands.
  const settled =
    missed &&
    !motion &&
    picked.map((i) => bare(pieces[i] ?? "")).join(" ") ===
      e.answer.split(/\s+/).map(bare).join(" ");
  return (
    <div
      ref={builtRef}
      className="ex-built ex-dutch"
      data-s={sheet && answered && !missed ? "right" : undefined}
      data-long={(sheet && e.answer.length > LONG_BUILT) || undefined}
      lang="nl"
      role="group"
      aria-label="Your sentence"
      // Answered, the verdict says the sentence: the tiles that glide into order add nothing.
      aria-live={answered ? "off" : "polite"}
    >
      {picked.map((i, n) => (
        <button
          key={i}
          data-piece={i}
          type="button"
          className={cn(
            "ex-piece ex-piece--placed",
            missed &&
              bare(e.answer.split(/\s+/)[n] ?? "") !== bare(pieces[i] ?? "") &&
              "ex-piece--wrong-place",
            settled && "ex-piece--now-right",
          )}
          {...(words.includes(i)
            ? word(words.indexOf(i), words.length, (el) =>
                onWord?.(wordIn(pieces[i]!)!, e.answer, el),
              )
            : { disabled: answered, onClick: (ev) => takeBack(n, byKey(ev)) })}
        >
          {pieces[i]}
        </button>
      ))}
      {!sheet && !answered && picked.length < e.answer.split(/\s+/).length ? (
        <span className="ex-slot" aria-hidden />
      ) : null}
    </div>
  );
}

interface PoolProps {
  poolRef: RefObject<HTMLDivElement | null>;
  picked: number[];
  pieces: readonly string[];
  answered: boolean;
  placeTile: (i: number, key: boolean) => void;
  holdTimer: RefObject<number | null>;
  touch: RefObject<boolean>;
  peek: (piece: string, el: HTMLElement) => void;
}

/** The words still to place. */
export function Pool({
  poolRef,
  picked,
  pieces,
  answered,
  placeTile,
  holdTimer,
  touch,
  peek,
}: PoolProps) {
  return (
    <div ref={poolRef} className="ex-pieces ex-dutch" lang="nl" role="group" aria-label="Words">
      {pieces.map((p, i) => (
        <button
          key={i}
          data-tile={i}
          type="button"
          className={cn("ex-piece", picked.includes(i) && "ex-piece--gone")}
          disabled={answered || picked.includes(i)}
          onClick={(ev) => {
            if (holdTimer.current === -1) {
              // The word panel takes a click outside it as a wish to close.
              ev.nativeEvent.stopImmediatePropagation();
              holdTimer.current = null;
              return; // the press was a hold: it showed the meaning
            }
            placeTile(i, byKey(ev));
          }}
          onContextMenu={(ev) => {
            ev.preventDefault();
            // A long press already showed it (phones fire this too).
            if (holdTimer.current === -1) return;
            if (holdTimer.current) window.clearTimeout(holdTimer.current);
            // On a touch screen the release still clicks: swallow that click.
            holdTimer.current = touch.current ? -1 : null;
            peek(p, ev.currentTarget);
          }}
          onPointerDown={(ev) => {
            touch.current = ev.pointerType === "touch";
            if (ev.button !== 0) return;
            const el = ev.currentTarget;
            holdTimer.current = window.setTimeout(() => {
              holdTimer.current = -1;
              peek(p, el);
            }, 500);
          }}
          onPointerUp={() => {
            if (holdTimer.current && holdTimer.current > 0) {
              window.clearTimeout(holdTimer.current);
              holdTimer.current = null;
            }
          }}
          onPointerLeave={() => {
            if (holdTimer.current && holdTimer.current > 0) {
              window.clearTimeout(holdTimer.current);
              holdTimer.current = null;
            }
          }}
        >
          {i < 9 ? (
            <sup className="ex-tile-n" aria-hidden>
              {i + 1}
            </sup>
          ) : null}
          {p}
        </button>
      ))}
    </div>
  );
}
