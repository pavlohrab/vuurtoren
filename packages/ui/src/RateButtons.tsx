import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from "lucide-react";
import { ArmedButton } from "./ArmedButton.js";

export type Rate = "again" | "hard" | "good" | "easy";

export interface RateButtonsProps {
  /** When the card comes back for each answer, "5 days"; `spoken` where the word says less. */
  rates: Record<Rate, { interval: string; spoken?: string }>;
  onRate: (r: Rate) => void;
  /** The keys 1 to 4 answer: with a mouse each button shows its key in place of its arrow. */
  keys: boolean;
  /** The answer that a swiped card leans to. */
  lean?: Rate;
  /** When the answer side started to come in, a `performance.now()` time. */
  arrivedAt: number;
  /** A press would do nothing now: the buttons look and say so, and keep the focus. */
  off?: boolean;
}

const RATES = [
  { rate: "again", label: "Again", Arrow: ArrowLeft },
  { rate: "hard", label: "Hard", Arrow: ArrowDown },
  { rate: "good", label: "Good", Arrow: ArrowRight },
  { rate: "easy", label: "Easy", Arrow: ArrowUp },
] as const;

/** Review's answer side comes in over 200 ms. */
const ARRIVES = 200;

/** Review's four answers, each in its color with the arrow of its swipe (decision 206). */
export function RateButtons({ rates, onRate, keys, lean, arrivedAt, off }: RateButtonsProps) {
  return (
    <div className="k-rates" role="group" aria-label="How well did you know it?">
      {RATES.map(({ rate, label, Arrow }, i) => (
        <ArmedButton
          key={rate}
          className="k-rate"
          data-rate={rate}
          data-lean={lean === rate ? "" : undefined}
          aria-keyshortcuts={keys ? String(i + 1) : undefined}
          arrivedAt={arrivedAt}
          wait={ARRIVES}
          aria-disabled={off || undefined}
          onClick={() => {
            if (!off) onRate(rate);
          }}
        >
          <span className="k-rate-name">
            {keys ? (
              <kbd className="k-key" aria-hidden>
                {i + 1}
              </kbd>
            ) : null}
            <Arrow size={16} strokeWidth={1.5} aria-hidden />
            {label}
          </span>{" "}
          <span className="k-rate-interval" aria-hidden={rates[rate].spoken ? true : undefined}>
            {rates[rate].interval}
          </span>
          {rates[rate].spoken ? <span className="k-sr">{rates[rate].spoken}</span> : null}
        </ArmedButton>
      ))}
    </div>
  );
}
