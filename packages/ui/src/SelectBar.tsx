import type { KeyboardEvent, ReactNode } from "react";
import { Button } from "./Button.js";

/**
 * The bar that stays at the bottom while things are selected: how many, Cancel and what can be
 * done with them. Esc in it cancels.
 */
export function SelectBar({
  count,
  onCancel,
  children,
}: {
  count: ReactNode;
  onCancel(): void;
  children: ReactNode;
}) {
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    // An Esc that closed a menu or a dialog of the bar's own is not for the bar.
    if (e.key === "Escape" && !e.defaultPrevented && e.currentTarget.contains(e.target as Node))
      onCancel();
  };
  return (
    <div className="k-selectbar" role="region" aria-label="Selection" onKeyDown={onKeyDown}>
      <span className="k-selectbar-count" role="status">
        {count}
      </span>
      <span className="k-selectbar-actions">
        <Button variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        {children}
      </span>
    </div>
  );
}
