/** The day's list, which the count row opens: its flashcards and lessons, or its rounds. */
import { Check } from "lucide-react";
import { useState } from "react";
import type { TodayView } from "../../services/types.js";
import { lessonsLine, stepLines } from "../../todayText.js";

export function DayList({ view, id, open }: { view: TodayView; id: string; open: boolean }) {
  // Its lines are made at the first opening, and stay for the way it closes.
  const [seen, setSeen] = useState(open);
  if (open && !seen) setSeen(true);
  const line = lessonsLine(view);
  return (
    <div className="td-list" id={id} data-open={open || undefined} inert={!open}>
      <div>
        {seen ? (
          <div className="td-list-in">
            {line ? <p className="td-list-line">{line}</p> : null}
            <ol>
              {stepLines(view).map((step, i) => (
                <li key={i} className="td-step" data-done={step.done || undefined}>
                  <span className="td-step-n" aria-hidden>
                    {step.done ? <Check size={13} /> : i + 1}
                  </span>
                  <div>
                    <b>{step.name}</b>
                    <span>{step.line}</span>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        ) : null}
      </div>
    </div>
  );
}
