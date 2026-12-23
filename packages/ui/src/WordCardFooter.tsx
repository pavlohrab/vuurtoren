import { type ReactNode, useState } from "react";
import { Button } from "./Button.js";
import { useMotion } from "./motion.js";
import type { CardAct, CardFooterState } from "./wordCardState.js";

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

const HELD = TALLEST.map(({ line, acts, under }) => (
  <div key={line} className="k-card-cell k-card-held" aria-hidden="true">
    <p className="k-card-state" data-text={line} />
    <div className="k-card-acts">
      {acts.map((label) => (
        <span key={label} className="k-btn k-btn--secondary k-btn--lg" data-text={label} />
      ))}
    </div>
    {under ? <div className="k-card-under" data-text={under} /> : null}
  </div>
));

/**
 * The foot of the word card: the word's state in words and what you can do with it. `stateKey`
 * names the word, and `deck` is the control that takes the place of the line about the deck.
 */
export function WordCardFooter({
  state,
  stateKey,
  onAct,
  deck,
}: {
  state: CardFooterState;
  stateKey: string;
  onAct: (act: CardAct) => void;
  deck?: ReactNode;
}) {
  const { line, word, acts, hint } = state;
  const motion = useMotion();
  // The state word pops only when the same word is shown with a new state.
  const [seen, setSeen] = useState({ stateKey, line, pending: state.pending, pop: false });
  if (seen.stateKey !== stateKey || seen.line !== line) {
    const pop = seen.stateKey === stateKey && !seen.pending;
    setSeen({ stateKey, line, pending: state.pending, pop });
  }
  return (
    <div className="k-card-foot" aria-busy={state.busy || undefined}>
      {HELD}
      <div className="k-card-cell">
        <p className="k-card-state" role="status">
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
        {acts.length ? (
          <div className="k-card-acts">
            {acts.map((a) => (
              <Button
                key={a.act}
                size="lg"
                variant={a.main ? "primary" : "secondary"}
                data-act={a.act}
                disabled={state.disabled}
                onClick={() => onAct(a.act)}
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
