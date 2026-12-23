/**
 * The bookmark ribbon: outlined without a bookmark, filled with one. It stands right of ⋯ in the
 * reader bar and in the bars-down float, the size of ⋯ and on its center line.
 */
import type { MouseEvent, Ref } from "react";

const W = 14;
const H = 24;

export function Ribbon({
  ref,
  marked,
  label,
  onToggle,
  className,
  tabIndex,
  title,
  plain,
}: {
  ref?: Ref<HTMLButtonElement>;
  marked: boolean;
  /** "Bookmark this page" (Book) or "Bookmark this paragraph" (Scroll); pressed says marked. */
  label: string;
  onToggle(e: MouseEvent<HTMLButtonElement>): void;
  className?: string;
  tabIndex?: number;
  /** The tooltip, where the B key does not apply (a row in Contents). */
  title?: string;
  /** A plain button that only removes (a row in Contents), not a toggle: no pressed state. */
  plain?: boolean;
}) {
  return (
    <button
      ref={ref}
      type="button"
      className={className ? `ribbon ${className}` : "ribbon"}
      aria-label={label}
      aria-pressed={plain ? undefined : marked}
      title={title ?? (marked ? "Remove the bookmark (B)" : `${label} (B)`)}
      tabIndex={tabIndex}
      onClick={onToggle}
    >
      <svg className="ribbon-icon" width={W} height={H} viewBox={`0 0 ${W} ${H}`} aria-hidden>
        <path className="ribbon-fill" d={`M0 0H${W}V${H}L${W / 2} ${H - 5}L0 ${H}Z`} />
        <path
          className="ribbon-line"
          d={`M.75 .75H${W - 0.75}V${H - 1.5}L${W / 2} ${H - 5.6}L.75 ${H - 1.5}Z`}
        />
      </svg>
    </button>
  );
}
