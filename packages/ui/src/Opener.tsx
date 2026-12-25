import { cloneElement, type ReactElement, type ReactNode } from "react";

/** A link of the caller's router, without children: `<Link to="/practice" />`. */
export type LinkElement = ReactElement<{ className?: string; children?: ReactNode }>;

/**
 * What a slip or a row is: a button that calls `onOpen`, or the caller's own `link` with the same
 * content, so a middle click and "open in a new tab" work. A button that is busy or disabled
 * keeps the focus and takes no press. Without both it is neither: its content in the same place.
 */
export function Opener({
  className,
  children,
  link,
  onOpen,
  busy = false,
  disabled = false,
}: {
  className: string;
  children: ReactNode;
  link?: LinkElement | undefined;
  onOpen?: (() => void) | undefined;
  busy?: boolean | undefined;
  disabled?: boolean | undefined;
}) {
  if (!link && !onOpen) return <div className={className}>{children}</div>;
  if (link) return cloneElement(link, { className }, children);
  const off = busy || disabled;
  return (
    <button
      type="button"
      className={className}
      aria-busy={busy || undefined}
      aria-disabled={off || undefined}
      onClick={() => {
        if (!off) onOpen?.();
      }}
    >
      {children}
    </button>
  );
}
