/**
 * What floats over the foot of the reader's page: the notes, and under them Show grammar's chip.
 * It takes no room, so no line moves. A toast stands above it (--reader-bottom), above the
 * reader's foot (--reader-foot) and above a word card that is a sheet (--reader-card).
 */
import { useEffect, useRef } from "react";
import type { ReaderMode } from "@app/ui";
import type { GrammarTopic } from "@app/content";
import { FocusChip, useLeaving } from "./ReaderGrammar.js";
import { ClozeEmpty, HardTextNote } from "./ReaderStates.js";
import type { useReaderGrammar } from "./useReaderGrammar.js";

export function ReaderBottom({
  help,
  cloze,
  topic,
  grammar,
  onStep,
  onPick,
}: {
  /** The note over a hard text, when it shows. */
  help: { onMode: (mode: ReaderMode) => void; onClose: () => void } | null;
  /** The note of Cloze in a text with no blanks, when it shows. */
  cloze: { onClose: () => void } | null;
  /** The topic shown all through the text. */
  topic: GrammarTopic | null;
  grammar: ReturnType<typeof useReaderGrammar>;
  onStep: (dir: 1 | -1) => void;
  /** Opens the picker. */
  onPick: () => void;
}) {
  const current = grammar.hitOnScreen < 0 ? null : grammar.hitOnScreen;
  const count = grammar.screenHits.length;
  const canStep = grammar.focusHits.length > 0;
  const chip = useLeaving(topic ? { topic, count, current, canStep } : null);
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = body.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const root = document.documentElement;
    const foot = el.closest(".reader-page")?.querySelector<HTMLElement>(".book-chrome");
    /** How far the top of `e` is from the window's bottom. */
    const reach = (e: HTMLElement | null | undefined) =>
      e?.offsetHeight
        ? `${Math.ceil(Math.max(0, window.innerHeight - e.getBoundingClientRect().top))}px`
        : "0px";
    const measure = () => {
      root.style.setProperty("--reader-bottom", reach(el));
      root.style.setProperty("--reader-foot", reach(foot));
    };
    const seen = new ResizeObserver(measure);
    seen.observe(el);
    if (foot) seen.observe(foot);
    window.addEventListener("resize", measure);
    return () => {
      seen.disconnect();
      window.removeEventListener("resize", measure);
      root.style.removeProperty("--reader-bottom");
      root.style.removeProperty("--reader-foot");
    };
  }, []);
  useEffect(() => {
    const shell = body.current?.closest<HTMLElement>(".shell");
    const card = shell?.querySelector<HTMLElement>(".inspector-panel");
    if (!shell || !card) return;
    const root = document.documentElement;
    const measure = () => {
      // Its peek is written when the finger lets go.
      if (card.dataset["dragging"] !== undefined) return;
      const sheet =
        shell.dataset["inspector"] === "open" && window.matchMedia("(max-width: 899px)").matches;
      const peek = card.style.getPropertyValue("--sheet-peek") || "30dvh";
      const height = card.dataset["sheet"] === "full" ? `${card.offsetHeight}px` : peek;
      root.style.setProperty("--reader-card", sheet ? height : "0px");
    };
    measure();
    const seen = new MutationObserver(measure);
    seen.observe(shell, { attributeFilter: ["data-inspector"] });
    seen.observe(card, { attributeFilter: ["style", "data-sheet", "data-dragging"] });
    window.addEventListener("resize", measure);
    return () => {
      seen.disconnect();
      window.removeEventListener("resize", measure);
      root.style.removeProperty("--reader-card");
    };
  }, []);
  return (
    <div className="reader-bottom">
      <div ref={body} className="reader-bottom-body">
        {help || cloze ? (
          <div className="reader-notes" data-look="0.5">
            {help ? <HardTextNote {...help} /> : null}
            {cloze ? <ClozeEmpty {...cloze} /> : null}
          </div>
        ) : null}
        {chip.shown ? (
          <FocusChip
            leaving={chip.gone}
            {...chip.shown}
            onStep={onStep}
            onClear={() => grammar.chooseFocus(null)}
            onChange={onPick}
          />
        ) : null}
      </div>
    </div>
  );
}
