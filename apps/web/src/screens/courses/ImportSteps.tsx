import { type CSSProperties } from "react";
import { Spinner } from "@app/ui";
import type { ImportProgress } from "../../services/courseTypes.js";

export type Step = "upload" | "ocr" | "check" | "outline" | "decks" | "analyze" | "done";
const STEPS: [Step, string][] = [
  ["upload", "Book"],
  ["ocr", "Reading"],
  ["check", "Check"],
  ["outline", "Outline"],
  ["decks", "Anki decks"],
  ["analyze", "Exercises"],
];

/**
 * Where an import is: "Step 2 of 6: Reading" and the bar of the first visit. The list is for
 * screen readers. With words in Vuurtoren there are no Anki decks to match, so it counts five.
 */
export function ImportSteps({ step, anki }: { step: Step; anki: boolean }) {
  const steps = anki ? STEPS : STEPS.filter(([s]) => s !== "decks");
  const now = step === "done" ? "analyze" : step;
  const at = steps.findIndex(([s]) => s === now);
  return (
    <div className="cs-progress">
      <p className="cs-meta" tabIndex={-1} data-step-focus={step === "done" ? undefined : ""}>
        Step {at + 1} of {steps.length}: {steps[at]?.[1]}
      </p>
      <i aria-hidden="true">
        <b style={{ "--p": (at + 1) / steps.length } as CSSProperties} />
      </i>
      <ol className="k-sr" aria-label="Import steps">
        {steps.map(([s, label], i) => (
          <li key={s} aria-current={i === at ? "step" : undefined}>
            {label}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function ProgressBar({ p }: { p: ImportProgress | null }) {
  if (!p) return <Spinner label="Starting" />;
  const pct = p.total ? Math.round((p.done / p.total) * 100) : 0;
  return (
    <div>
      <div
        className="cs-bar"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={p.message}
      >
        <span style={{ width: `${pct}%` }} />
      </div>
      <p className="cs-meta" role="status">
        {p.message}
      </p>
    </div>
  );
}
