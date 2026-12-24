/**
 * The rows on show. New data takes their place at once, but not under a finger that is pressing, and
 * a word that you just acted on fades out of a view it left before the rest close up (E15).
 */
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { splitMeaningKey } from "@app/core";
import { MOTION, flipFrom, prefersLessMotion } from "@app/ui";
import { inSight } from "../../shell/inSight.js";
import type { WordRow } from "./wordsList.js";

const lemmaOf = (key: string) => splitMeaningKey(key).lemma;
const drawn = (box: HTMLElement | null) => [
  ...(box?.querySelectorAll<HTMLElement>("[data-key]") ?? []),
];

export function useShownRows(
  box: RefObject<HTMLElement | null>,
  {
    rows,
    asked,
    ready,
    start,
    told,
  }: {
    rows: WordRow[];
    asked: string;
    /** Nothing is being read, so the rows fit together. */
    ready: boolean;
    /** There is something to show. */
    start: boolean;
    /** Another number says that an action changed the rows, which shows before the next read. */
    told: number;
  },
) {
  const [shown, setShown] = useState({ rows, asked, told });
  /** False until there is something to show. */
  const [began, setBegan] = useState(start);
  if (start && !began) setBegan(true);
  const [pressed, setPressed] = useState(false);
  /** The word that was acted on last, until its row has left. */
  const [acted, setActed] = useState<string | null>(null);

  /** A row fades: what is shown after it. New data that comes meanwhile waits. */
  const [leaving, setLeaving] = useState<{
    rows: WordRow[];
    told: number;
    faded: boolean;
  } | null>(null);

  const other = shown.asked !== asked;
  if (other) {
    setShown({ rows, asked, told });
    setActed(null);
    setLeaving(null);
  } else if (shown.rows !== rows && (ready || told !== shown.told) && !pressed && !leaving) {
    const here = new Set(rows.map((r) => r.key));
    if (acted && shown.rows.some((r) => lemmaOf(r.key) === acted && !here.has(r.key)))
      setLeaving({ rows, told, faded: false });
    else setShown({ rows, asked, told });
  }

  useEffect(() => {
    if (!leaving || leaving.faded) return;
    const stay = new Set(leaving.rows.map((r) => r.key));
    const less = prefersLessMotion();
    const fades = drawn(box.current)
      .filter((el) => !stay.has(el.dataset["key"]!) && typeof el.animate === "function")
      .map((el) =>
        el.animate(
          less
            ? [{ opacity: 1 }, { opacity: 0 }]
            : [
                { opacity: 1, scale: 1 },
                { opacity: 0, scale: 0.98 },
              ],
          { duration: MOTION.fast, easing: MOTION.easeOut, fill: "forwards" },
        ),
      );
    let live = true;
    void Promise.all(fades.map((a) => a.finished.catch(() => {}))).then(() => {
      if (live) setLeaving({ ...leaving, faded: true });
    });
    return () => void (live = false);
  }, [leaving, box]);

  /** Where the rows stood before one of them left. */
  const before = useRef<Map<string, DOMRect> | null>(null);
  useEffect(() => {
    if (!leaving?.faded || pressed) return;
    const frame = requestAnimationFrame(() => {
      before.current = new Map(
        drawn(box.current).map((el) => [el.dataset["key"]!, el.getBoundingClientRect()]),
      );
      setShown({ rows: leaving.rows, asked, told: leaving.told });
      setLeaving(null);
      setActed(null);
    });
    return () => cancelAnimationFrame(frame);
  }, [leaving, pressed, asked, box]);

  useLayoutEffect(() => {
    const was = before.current;
    before.current = null;
    if (!was) return;
    for (const el of drawn(box.current)) {
      const from = was.get(el.dataset["key"]!);
      if (from && (inSight(from) || inSight(el.getBoundingClientRect())))
        flipFrom(el, from, { duration: MOTION.base, easing: MOTION.easeInOut });
    }
  }, [shown, box]);

  // The click comes after the finger is up, so the rows wait for it too.
  const release = useRef(() => {});
  const press = useCallback(() => {
    release.current();
    setPressed(true);
    let timer = 0;
    const up = () => (timer = window.setTimeout(() => setPressed(false), 0));
    window.addEventListener("pointerup", up, { once: true });
    window.addEventListener("pointercancel", up, { once: true });
    release.current = () => {
      window.clearTimeout(timer);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, []);
  useEffect(() => () => release.current(), []);

  return {
    rows: shown.rows,
    /** What these rows were asked for with. */
    asked: shown.asked,
    began,
    press,
    /** Something was done to this word on its card. */
    act: useCallback((key: string) => setActed(lemmaOf(key)), []),
  };
}
