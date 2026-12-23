import { useEffect, useRef, useState } from "react";
import { Button } from "../Button.js";
import { cn } from "../cn.js";
import type { ExerciseCardProps } from "../ExerciseCard.js";
import { Mark, shortcutBlocked, useFoot, useTabbed } from "./shared.js";

/** Match pairs: tap a Dutch word, then its meaning. A warm-up, so misses only flash. */
export function Pairs({
  pairs,
  onDone,
  onSay,
  onTick,
  onMiss,
  onFoot,
}: {
  pairs: readonly { nl: string; en: string }[];
  onDone: () => void;
  /** Say a Dutch word when it's tapped. */
  onSay?: ((text: string) => void) | undefined;
  /** A small sound on a match. */
  onTick?: (() => void) | undefined;
  /** The not-quite sound on a pair that doesn't match. */
  onMiss?: (() => void) | undefined;
  onFoot: ExerciseCardProps["onFoot"];
}) {
  // The meanings in a fixed shuffled order (by length, then text), so they don't line up.
  const [meanings] = useState(() =>
    [...pairs].sort((a, b) => a.en.length - b.en.length || a.en.localeCompare(b.en)),
  );
  const [picked, setPicked] = useState<string | null>(null);
  const [done, setDone] = useState<Set<string>>(new Set());
  const [miss, setMiss] = useState<string | null>(null);
  const [missNl, setMissNl] = useState<string | null>(null);
  const all = done.size === pairs.length;
  const boxRef = useRef<HTMLDivElement | null>(null);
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
  const linkTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(linkTimer.current), []);
  /** A match being shown: a thin line joins the two, then they pop away. */
  const [link, setLink] = useState<{ nl: string; line: [number, number, number, number] } | null>(
    null,
  );
  const tryMeaning = (en: string, enEl?: HTMLElement) => {
    if (!picked) return;
    const right = pairs.find((p) => p.nl === picked)?.en === en;
    if (right) {
      const box = boxRef.current?.getBoundingClientRect();
      const nlEl = boxRef.current?.querySelector<HTMLElement>(`[data-nl="${CSS.escape(picked)}"]`);
      const a = nlEl?.getBoundingClientRect();
      const b = enEl?.getBoundingClientRect();
      const nl = picked;
      setPicked(null);
      onTick?.();
      // The match counts at once (the next tap is never held up); the line plays over it.
      setDone((d) => new Set(d).add(nl));
      if (box && a && b) {
        setLink({
          nl,
          line: [
            a.right - box.left,
            a.top + a.height / 2 - box.top,
            b.left - box.left,
            b.top + b.height / 2 - box.top,
          ],
        });
        window.clearTimeout(linkTimer.current);
        linkTimer.current = window.setTimeout(() => setLink(null), 420);
      }
    } else {
      setMiss(en);
      setMissNl(picked);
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
      <Button variant="primary" className="ex-check" disabled={!all} onClick={onDone}>
        Continue{" "}
        <kbd className="ex-key" aria-hidden>
          Enter
        </kbd>
      </Button>
    </div>,
  );
  return (
    <>
      <p className="ex-en">This warm-up is not counted.</p>
      <div className="ex-pairs" ref={boxRef}>
        {link ? (
          <svg className="ex-pair-link" aria-hidden>
            <line x1={link.line[0]} y1={link.line[1]} x2={link.line[2]} y2={link.line[3]} />
          </svg>
        ) : null}
        <div role="group" aria-label="Dutch">
          {pairs.map((p) => (
            <button
              key={p.nl}
              data-nl={p.nl}
              type="button"
              lang="nl"
              className={cn(
                "ex-pair ex-dutch",
                picked === p.nl && "ex-pair--on",
                link?.nl === p.nl && "ex-pair--match",
                done.has(p.nl) && "ex-pair--done",
                missNl === p.nl && "ex-pair--miss",
              )}
              disabled={done.has(p.nl)}
              aria-pressed={picked === p.nl}
              onClick={() => {
                setPicked(p.nl);
                onSay?.(p.nl);
              }}
            >
              {p.nl}
              {done.has(p.nl) ? <Mark right /> : missNl === p.nl ? <Mark right={false} /> : null}
            </button>
          ))}
        </div>
        <div role="group" aria-label="Meanings">
          {meanings.map((p) => (
            <button
              key={p.en}
              type="button"
              className={cn(
                "ex-pair",
                done.has(p.nl) && "ex-pair--done",
                miss === p.en && "ex-pair--miss",
                link && pairs.find((q) => q.nl === link.nl)?.en === p.en && "ex-pair--match",
              )}
              disabled={done.has(p.nl) || !picked}
              onClick={(ev) => tryMeaning(p.en, ev.currentTarget)}
            >
              {p.en}
              {done.has(p.nl) ? <Mark right /> : miss === p.en ? <Mark right={false} /> : null}
            </button>
          ))}
        </div>
      </div>
      {foot}
    </>
  );
}
