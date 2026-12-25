import { Button } from "@app/ui";
import type { ReactNode } from "react";

/** A step with one button at its end. Enter in a field presses it. */
export function StepForm({
  label = "Continue",
  disabled = false,
  busy = false,
  onSubmit,
  children,
}: {
  label?: string;
  disabled?: boolean;
  /** It works on the answer: the button keeps the focus. */
  busy?: boolean;
  onSubmit: () => void;
  children: ReactNode;
}) {
  return (
    <form
      className="ob-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (!disabled && !busy) onSubmit();
      }}
    >
      {children}
      <Button
        className="ob-go"
        type="submit"
        variant="primary"
        size="lg"
        disabled={disabled}
        busy={busy}
      >
        {label}
      </Button>
    </form>
  );
}
