import { DropdownMenu, type DropdownMenuItem } from "@app/ui";
import { MoreHorizontal } from "lucide-react";
import "./menuButton.css";

export type MenuItem = DropdownMenuItem;

/** A quiet "…" button with a small menu. Used on Your texts covers and shelf headers, OCR review
 * and Courses. */
export function MenuButton({
  label,
  items,
  className,
}: {
  /** Accessible name of the button, e.g. "Menu of Het weer". */
  label: string;
  items: MenuItem[];
  className?: string;
}) {
  return (
    <DropdownMenu
      align="end"
      className="lib-menu"
      items={items}
      trigger={
        <button
          type="button"
          className={className ? `lib-menu-btn ${className}` : "lib-menu-btn"}
          aria-label={label}
          title="More"
        >
          <MoreHorizontal size={16} aria-hidden />
        </button>
      }
    />
  );
}
