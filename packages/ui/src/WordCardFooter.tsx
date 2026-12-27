import { ChevronUp } from "lucide-react";
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { Button } from "./Button.js";
import { useMotion } from "./motion.js";
import type { CardAct, CardFooterState } from "./wordCardState.js";

/**
 * Opens the card all the way, for the button at the peek; null where the card has no peek. `"held"`:
 * nothing to open yet, so there is no button, and the foot is as tall as with one.
 */
export const WordCardDetails = createContext<(() => void) | "held" | null>(null);

/**
 * The tallest shapes of the footer. They lie unseen in the same cell as the state that shows, so
 * the footer is as tall in every state. Their words are drawn by CSS: they are not text of the page.
 */
const TALLEST = [
  {
    line: "Not in your words",
    acts: ["Learn “to make oneself scarce”", "I know it"],
    under: "New cards go to",
  },
  { line: "Suspended", acts: ["Turn the card on and learn next", "I know it"] },
  {
    line: "This word didn't load because there is no connection. Press Try again.",
    acts: ["Try again"],
  },
];

/** `details`: with the room that Word details takes beside the line. */
const heldShapes = (details: boolean) =>
  TALLEST.map(({ line, acts, under }) => (
    <div key={acts[0]} className="k-card-cell k-card-held" aria-hidden="true">
      <div className="k-card-line">
        <p className="k-card-state" data-text={line} />
        {details ? (
          <span className="k-card-details" data-text="Word details">
            <ChevronUp size={14} />
          </span>
        ) : null}
      </div>
      <div className="k-card-acts">
        {acts.map((label) => (
          <span key={label} className="k-btn k-btn--secondary k-btn--lg" data-text={label} />
        ))}
      </div>
      {under ? <div className="k-card-under" data-text={under} /> : null}
    </div>
  ));
const HELD = heldShapes(false);
const HELD_DETAILS = heldShapes(true);

/**
 * The foot of the word card: the word's state in words and what you can do with it. `stateKey`
 * names the word, and `deck` is the control that takes the place of the line about the deck.
 */
export function WordCardFooter({
  state,
  stateKey,
  onAct,
  deck,
  quiet,
}: {
  state: CardFooterState;
  stateKey: string;
  onAct: (act: CardAct) => void;
  deck?: ReactNode;
  /** The line is not said when it changes: what has the focus says it already. */
  quiet?: boolean;
}) {
  const { line, word, acts, hint } = state;
  const motion = useMotion();
  const details = useContext(WordCardDetails);
  // The state word pops only when the same word is shown with a new state.
  const [seen, setSeen] = useState({ stateKey, line, pending: state.pending, pop: false });
  if (seen.stateKey !== stateKey || seen.line !== line) {
    const pop = seen.stateKey === stateKey && !seen.pending;
    setSeen({ stateKey, line, pending: state.pending, pop });
  }
  // A button may go while it has the focus: then the focus goes to the first one.
  const foot = useRef<HTMLDivElement>(null);
  const pressed = useRef<{ button: HTMLButtonElement; stateKey: string } | null>(null);
  useEffect(() => {
    // Once the person goes somewhere else, the focus is theirs.
    const left = (e: Event) => {
      if (!foot.current?.contains(e.target as Node)) pressed.current = null;
    };
    document.addEventListener("focusin", left);
    document.addEventListener("pointerdown", left);
    return () => {
      document.removeEventListener("focusin", left);
      document.removeEventListener("pointerdown", left);
    };
  }, []);
  useEffect(() => {
    const press = pressed.current;
    // Loading has no buttons yet: wait for them.
    if (!press || state.busy || (state.pending && !acts.length)) return;
    if (press.stateKey !== stateKey) {
      pressed.current = null;
      return;
    }
    const at = document.activeElement;
    // Still on its button: nothing is lost yet.
    if (at === press.button) return;
    pressed.current = null;
    if (!at || at === document.body)
      foot.current?.querySelector<HTMLButtonElement>("button[data-act]:not(:disabled)")?.focus();
  });
  return (
    <div ref={foot} className="k-card-foot" aria-busy={state.busy || undefined}>
      {details ? HELD_DETAILS : HELD}
      <div className="k-card-cell">
        <div className="k-card-line">
          <p className="k-card-state" role="status" aria-live={quiet ? "off" : undefined}>
            {word ? (
              <>
                <span
                  key={line}
                  className="k-card-word"
                  data-state={word}
                  data-pop={seen.pop && motion ? "" : undefined}
                  onAnimationEnd={() => setSeen((s) => ({ ...s, pop: false }))}
                >
                  {word}
                </span>
                {line.slice(word.length)}
              </>
            ) : (
              line
            )}
          </p>
          {typeof details === "function" ? (
            <button type="button" className="k-card-details" onClick={details}>
              Word details <ChevronUp size={14} aria-hidden />
            </button>
          ) : null}
        </div>
        {acts.length ? (
          <div className="k-card-acts">
            {acts.map((a) => (
              <Button
                key={a.act}
                size="lg"
                variant={a.main ? "primary" : "secondary"}
                data-act={a.act}
                disabled={state.disabled}
                // Undo goes by itself when its time is over.
                onFocus={(e) => (pressed.current = { button: e.currentTarget, stateKey })}
                onClick={(e) => {
                  pressed.current = { button: e.currentTarget, stateKey };
                  onAct(a.act);
                }}
              >
                {a.label}
              </Button>
            ))}
          </div>
        ) : null}
        {hint ? <div className="k-card-under">{deck ?? hint}</div> : null}
      </div>
    </div>
  );
}
