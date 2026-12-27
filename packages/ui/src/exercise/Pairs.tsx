import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import { Button } from "../Button.js";
import { cn } from "../cn.js";
import type { ExerciseCardProps } from "../ExerciseCard.js";
import { type LessonParts, Parts } from "./Parts.js";
import { Mark, shortcutBlocked, Tick, useFoot, useTabbed } from "./shared.js";
import { Sparks } from "./Sparks.js";

type Side = "nl" | "en";

/** How long a matched pair takes to go. It is `--spring-pop-d`, which the pop takes. */
const LEAVE_MS = 460;

/** An Enter that is still held presses nothing: the focus moves with the press that matched. */
const onceOnly = (ev: ReactKeyboardEvent) => {
  if (ev.repeat && ev.key === "Enter") ev.preventDefault();
};

/**
 * Match pairs: tap a word, then the one that goes with it in the other column. A warm-up, so misses only flash.
 * On a computer the Dutch words are a row on the sheet and the meanings a row under its line.
 */
export function Pairs({
  ask,
  parts,
  pairs,
  onDone,
  onSay,
  onTick,
  onMiss,
  onRight,
  onFoot,
}: {
  /** The task. */
  ask: ReactNode;
  /** `useParts()`. */
  parts: LessonParts | null;
  pairs: readonly { nl: string; en: string }[];
  onDone: () => void;
  /** Say a Dutch word when it's tapped. */
  onSay?: ((text: string) => void) | undefined;
  /** A small sound on a match, but not on the last one. */
  onTick?: (() => void) | undefined;
  /** The not-quite sound on a pair that doesn't match. */
  onMiss?: (() => void) | undefined;
  /** The sound of a right answer, on the last match. */
  onRight?: (() => void) | undefined;
  onFoot: ExerciseCardProps["onFoot"];
}) {
  // The meanings in a fixed shuffled order (by length, then text), so they don't line up.
  const [meanings] = useState(() =>
    [...pairs].sort((a, b) => a.en.length - b.en.length || a.en.localeCompare(b.en)),
  );
  const [picked, setPicked] = useState<{ side: Side; word: string } | null>(null);
  const [done, setDone] = useState<Set<string>>(new Set());
  const [miss, setMiss] = useState<string | null>(null);
  const [missNl, setMissNl] = useState<string | null>(null);
  const isOn = (side: Side, word: string) => picked?.side === side && picked.word === word;
  const all = done.size === pairs.length;
  const boxRef = useRef<HTMLDivElement | null>(null);
  /** What holds both columns, or both rows, and the lines between them. */
  const two = parts === "computer";
  const board = () => (two ? boxRef.current?.closest(".ex-card") : boxRef.current);
  // Enter goes on once every pair is matched, like Continue anywhere else.
  const ownsEnter = useTabbed();
  useEffect(() => {
    if (!all) return;
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== "Enter" || ev.metaKey || ev.ctrlKey || ev.altKey || ev.repeat) return;
      if (shortcutBlocked(ev) || ownsEnter(ev)) return;
      ev.preventDefault();
      onDone();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  });
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach((t) => window.clearTimeout(t)), []);
  /** The matches being shown: a line joins the two words, they pop, and all three go away. */
  const [leaving, setLeaving] = useState<
    { nl: string; line: [number, number, number, number] | null }[]
  >([]);
  const leaves = (nl: string) => leaving.some((l) => l.nl === nl);
  /** The last match, for a screen reader. */
  const [said, setSaid] = useState<{ nl: string; en: string } | null>(null);
  /** Continue takes the focus when it comes on, from the last word that was pressed. */
  const toContinue = useRef(false);
  const press = (side: Side, word: string, byKey: boolean) => {
    if (side === "nl") onSay?.(word);
    // The first word, or another one of the same column.
    if (picked?.side !== (side === "nl" ? "en" : "nl")) return setPicked({ side, word });
    const [nl, en] = side === "nl" ? [word, picked.word] : [picked.word, word];
    const right = pairs.find((p) => p.nl === nl)?.en === en;
    if (right) {
      const wordEl = (w: string, of: Side = "nl") =>
        board()?.querySelector<HTMLElement>(`[data-${of}="${CSS.escape(w)}"]`);
      const box = board()?.getBoundingClientRect();
      const a = wordEl(nl)?.getBoundingClientRect();
      const b = wordEl(en, "en")?.getBoundingClientRect();
      setPicked(null);
      if (done.size + 1 === pairs.length) onRight?.();
      else onTick?.();
      // The match counts at once (the next tap is never held up); the line plays over it.
      setDone((d) => new Set(d).add(nl));
      setSaid({ nl, en });
      setLeaving((l) => [
        ...l,
        {
          nl,
          line:
            box && a && b
              ? two
                ? [
                    a.left + a.width / 2 - box.left,
                    a.bottom - box.top,
                    b.left + b.width / 2 - box.left,
                    b.top - box.top,
                  ]
                : [
                    a.right - box.left,
                    a.top + a.height / 2 - box.top,
                    b.left - box.left,
                    b.top + b.height / 2 - box.top,
                  ]
              : null,
        },
      ]);
      timers.current.push(
        window.setTimeout(() => setLeaving((l) => l.filter((x) => x.nl !== nl)), LEAVE_MS),
      );
      // The pressed word goes off and would drop the focus: the next Dutch word that is left has it.
      const at = pairs.findIndex((p) => p.nl === nl);
      const next = [...pairs.slice(at + 1), ...pairs.slice(0, at)].find((p) => !done.has(p.nl));
      if (next) wordEl(next.nl)?.focus({ preventScroll: !byKey });
      else toContinue.current = true;
    } else {
      setMiss(en);
      setMissNl(nl);
      onMiss?.();
      window.setTimeout(() => {
        setMiss(null);
        setMissNl(null);
      }, 500);
    }
  };
  const foot = useFoot(
    onFoot,
    <div className="ex-foot">
      <Button
        ref={(el) => {
          if (!el || el.disabled || !toContinue.current) return;
          toContinue.current = false;
          el.focus({ preventScroll: true });
        }}
        variant="primary"
        className="ex-check"
        disabled={!all}
        onClick={onDone}
        onKeyDown={onceOnly}
      >
        Continue{" "}
        <kbd className="ex-key" aria-hidden>
          Enter
        </kbd>
      </Button>
    </div>,
  );
  /** The key of a word, in the row whose turn it is (useExerciseKeys). */
  const number = (i: number) =>
    two ? (
      <kbd className="ex-key" aria-hidden>
        {i + 1}
      </kbd>
    ) : null;
  const note = <p className="ex-en ex-uncounted">This warm-up is not counted.</p>;
  const heard = (
    <p className="k-sr" role="status">
      {said ? (
        <>
          Right: <span lang="nl">{said.nl}</span>, {said.en}
        </>
      ) : null}
    </p>
  );
  const lines = leaving.length ? (
    <svg className="ex-pair-link" aria-hidden>
      {leaving.map(({ nl, line }) =>
        line ? (
          <line key={nl} pathLength={400} x1={line[0]} y1={line[1]} x2={line[2]} y2={line[3]} />
        ) : null,
      )}
    </svg>
  ) : null;
  // The board is empty: the tick of a right answer stands in its middle.
  const tick =
    all && !lines ? (
      <span className="ex-pairs-right" aria-hidden>
        <Tick />
        <Sparks />
      </span>
    ) : null;
  const dutch = (
    <div role="group" aria-label="Dutch" data-turn={picked?.side === "nl" ? undefined : ""}>
      {pairs.map((p, i) => (
        <button
          key={p.nl}
          data-nl={p.nl}
          type="button"
          lang="nl"
          className={cn(
            "ex-pair ex-dutch",
            isOn("nl", p.nl) && "ex-pair--on",
            leaves(p.nl) && "ex-pair--match",
            done.has(p.nl) && "ex-pair--done",
            missNl === p.nl && !done.has(p.nl) && "ex-pair--miss",
          )}
          disabled={done.has(p.nl)}
          aria-pressed={isOn("nl", p.nl)}
          onClick={(ev) => press("nl", p.nl, ev.detail === 0)}
        >
          {number(i)}
          {p.nl}
          {done.has(p.nl) ? <Mark right /> : missNl === p.nl ? <Mark right={false} /> : null}
        </button>
      ))}
    </div>
  );
  const english = (
    <div role="group" aria-label="Meanings" data-turn={picked?.side === "nl" ? "" : undefined}>
      {meanings.map((p, i) => (
        <button
          key={p.en}
          data-en={p.en}
          type="button"
          className={cn(
            "ex-pair",
            isOn("en", p.en) && "ex-pair--on",
            done.has(p.nl) && "ex-pair--done",
            miss === p.en && !done.has(p.nl) && "ex-pair--miss",
            leaves(p.nl) && "ex-pair--match",
          )}
          disabled={done.has(p.nl)}
          aria-pressed={isOn("en", p.en)}
          onClick={(ev) => press("en", p.en, ev.detail === 0)}
        >
          {number(i)}
          {p.en}
          {done.has(p.nl) ? <Mark right /> : miss === p.en ? <Mark right={false} /> : null}
        </button>
      ))}
    </div>
  );
  if (two) {
    const row = {
      className: "ex-pairs",
      "data-row": "",
      "data-many": pairs.length > 3 ? "" : undefined,
      style: { "--n": pairs.length } as CSSProperties,
      onKeyDown: onceOnly,
    };
    return (
      <Parts
        parts={parts}
        ask={ask}
        question={
          <div {...row}>
            {tick}
            {dutch}
          </div>
        }
        answers={
          <>
            {heard}
            {lines}
            <div {...row} ref={boxRef}>
              {english}
            </div>
            {note}
            {foot}
          </>
        }
      />
    );
  }
  return (
    <Parts
      parts={parts}
      ask={ask}
      question={note}
      answers={
        <>
          {heard}
          <div className="ex-pairs" ref={boxRef} onKeyDown={onceOnly}>
            {lines ?? tick}
            {dutch}
            {english}
          </div>
          {foot}
        </>
      }
    />
  );
}
