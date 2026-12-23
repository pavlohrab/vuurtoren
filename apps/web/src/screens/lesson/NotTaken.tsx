/** The panels for an answer that did not count: it was not saved, or the AI could not check it. */
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { Button, ResultSheet } from "@app/ui";
import { AI_CHECK_LEAD, type SettingsPlace } from "../../services/errors.js";
import { SettingsButton } from "../../shell/SettingsButton.js";
import { UNSAVED } from "../practiceSession.js";

const EnterKey = () => (
  <kbd className="ex-key" aria-hidden>
    Enter
  </kbd>
);

/** The field takes the focus back by itself; the panel takes room, so it is scrolled into sight. */
function useFieldKept() {
  useLayoutEffect(() => {
    document
      .querySelector(".practice-card :is(.ex-input, .ex-built)")
      ?.scrollIntoView?.({ block: "end" });
  }, []);
}

/** Nothing was stored. The same answer can go again, and another one can be given in its place. */
export function UnsavedPanel({
  message,
  onTryAgain,
  motion,
  keys,
}: {
  message: string;
  onTryAgain: () => void;
  motion: boolean;
  keys: boolean;
}) {
  const [arrivedAt] = useState(() => performance.now());
  const actions = useRef<HTMLDivElement>(null);
  useFieldKept();
  useLayoutEffect(() => {
    // A field that was typed in keeps the focus: Enter there sends what stands in it.
    if (!document.activeElement?.closest(".practice-card :is(input, textarea)"))
      actions.current?.querySelector("button")?.focus({ preventScroll: true });
  }, []);
  return (
    <ResultSheet
      className="ex-strip"
      data-look="0.5"
      data-testid="not-saved"
      tone="none"
      title={UNSAVED}
      arrivedAt={arrivedAt}
      motion={motion}
      actions={
        <div ref={actions}>
          <Button variant="primary" size="lg" className="k-btn--block" onClick={onTryAgain}>
            Try again {keys ? <EnterKey /> : null}
          </Button>
        </div>
      }
    >
      {message !== UNSAVED ? (
        <p className="ex-line" role="alert">
          {message}
        </p>
      ) : null}
    </ResultSheet>
  );
}

/** The sentence was not graded: the reason, the way on, the AI settings, and Check once more. */
export function UncheckedPanel({
  exerciseId,
  message,
  go,
  continueLabel,
  onContinue,
  onSettings,
  motion,
  keys,
}: {
  exerciseId: string;
  message: string;
  go?: SettingsPlace | undefined;
  continueLabel: ReactNode;
  onContinue: () => void;
  /** The Settings button is pressed: Back comes back to the lesson. */
  onSettings: () => void;
  motion: boolean;
  keys: boolean;
}) {
  const [arrivedAt] = useState(() => performance.now());
  useFieldKept();
  const title = AI_CHECK_LEAD.slice(0, AI_CHECK_LEAD.indexOf(".") + 1);
  return (
    <ResultSheet
      className="ex-strip"
      data-look="0.5"
      data-testid="not-checked"
      tone="none"
      title={title}
      alert
      arrivedAt={arrivedAt}
      motion={motion}
      actions={
        <div className="practice-unchecked">
          <Button variant="secondary" onClick={onContinue}>
            {continueLabel}
          </Button>
          {go ? <SettingsButton go={go} onGo={onSettings} /> : null}
          <Button variant="primary" size="lg" type="submit" form={`ex-form-${exerciseId}`}>
            Check {keys ? <EnterKey /> : null}
          </Button>
        </div>
      }
    >
      <p className="ex-line">{message.slice(title.length).trim()}</p>
    </ResultSheet>
  );
}
