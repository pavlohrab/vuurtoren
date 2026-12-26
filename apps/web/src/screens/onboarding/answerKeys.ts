/**
 * The first questions by the keyboard, on a computer. A new question has the focus on its title:
 * an arrow goes from there to the first answer and between the answers, and Enter presses the
 * button that goes on. Radios, the slider and the three questions of a lesson have keys of their own.
 */
import type { KeyboardEvent } from "react";

const ANSWERS = ":is(.ob-acts, .ob-levels, .ob-level-buttons) > button:not(:disabled)";
const OWN =
  "input, textarea, select, [role=slider], [role=radio], [role=dialog], [role=alertdialog], .ob-practice";
const STEP: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

export function answerKeys(on: boolean) {
  if (!on) return {};
  return {
    onKeyDown(e: KeyboardEvent<HTMLElement>) {
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const at = e.target as HTMLElement;
      if (at.closest(OWN)) return;
      const step = STEP[e.key];
      if (step) {
        const answers = [...e.currentTarget.querySelectorAll<HTMLElement>(ANSWERS)];
        const from = answers.indexOf(at);
        // From another button the arrows stay the page's.
        if (!answers.length || (from < 0 && at.closest("button, a"))) return;
        e.preventDefault();
        answers[from < 0 ? 0 : (from + step + answers.length) % answers.length]!.focus();
      } else if (e.key === "Enter" && !e.repeat && at.matches("h1")) {
        const go = e.currentTarget.querySelector<HTMLElement>(
          ".ob-form > button[type=submit]:not(:disabled), [data-enter]:not(:disabled)",
        );
        if (!go) return;
        e.preventDefault();
        go.click();
      }
    },
  };
}
