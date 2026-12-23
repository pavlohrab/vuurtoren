import { type DropdownMenuItem, ItemMenu } from "@app/ui";
import { MoreHorizontal } from "lucide-react";
import type { ReactNode } from "react";
import "./menuButton.css";

export type MenuItem = DropdownMenuItem;

/** A quiet "…" button with a small menu, a sheet on a phone. Used on Your texts covers and shelf
 * headers, OCR review and Courses. */
export function MenuButton({
  label,
  items,
  className,
  title,
}: {
  /** Accessible name of the button, e.g. "Menu of Het weer". */
  label: string;
  items: MenuItem[];
  className?: string;
  /** What the menu acts on, at the top of the phone's sheet. */
  title?: ReactNode;
}) {
  return (
    <ItemMenu
      label={label}
      items={items}
      title={title}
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
