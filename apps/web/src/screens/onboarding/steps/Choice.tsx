import { PageHead, Radio } from "@app/ui";
import type { StepProps } from "../unfinished.js";
import { StepForm } from "./StepForm.js";

const WAYS = [
  [
    true,
    "Move them into Vuurtoren",
    "Your decks and their review history are copied once. Anki stays as it is.",
  ],
  [
    false,
    "Keep using Anki",
    "You review in Anki, so Vuurtoren has no daily lessons and no words goal. Keep Anki open to send it new words.",
  ],
] as const;

/** Where the reviews happen from now on. */
export function Choice({ draft, set, next }: StepProps) {
  return (
    <StepForm onSubmit={next}>
      <PageHead title="Your Anki cards" />
      <fieldset className="ob-picks">
        <legend className="k-sr">Who schedules your reviews</legend>
        {WAYS.map(([move, title, line]) => (
          <label key={title} className="ob-pick">
            <Radio name="move" checked={draft.move === move} onChange={() => set({ move })} />
            <span>
              {title}
              <span className="ob-pick-meta">{line}</span>
            </span>
          </label>
        ))}
      </fieldset>
    </StepForm>
  );
}
