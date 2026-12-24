import { type KeyboardEvent, type ReactNode, useLayoutEffect, useRef } from "react";
import { Button } from "./Button.js";

/**
 * The bar that stays at the bottom while things are selected: how many, Cancel and what can be
 * done with them. Esc in it cancels. Its height is `--selectbar-h` on the page, for a message that
 * stands above it.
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
  const bar = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return;
    const page = document.documentElement.style;
    const say = () => page.setProperty("--selectbar-h", `${el.offsetHeight}px`);
    say();
    // It wraps to more lines with large text or a narrow window.
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(say);
    ro?.observe(el);
    return () => {
      ro?.disconnect();
      page.removeProperty("--selectbar-h");
    };
  }, []);
  return (
    <div
      ref={bar}
      className="k-selectbar"
      role="region"
      aria-label="Selection"
      onKeyDown={onKeyDown}
    >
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
