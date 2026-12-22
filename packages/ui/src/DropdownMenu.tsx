import * as RMenu from "@radix-ui/react-dropdown-menu";
import type { ReactElement, ReactNode } from "react";
import { cn } from "./cn.js";

export interface DropdownMenuItem {
  label: string;
  icon?: ReactNode;
  onSelect(): void;
  danger?: boolean;
}

/**
 * A short list of actions that opens from a button (element 18): arrow keys, Home, End, type to
 * find, Esc, and the focus back to the button. The page stays usable while it is open.
 */
export function DropdownMenu({
  trigger,
  items,
  align = "start",
  className,
}: {
  /** The button that opens it; its accessible name names the menu too. */
  trigger: ReactElement;
  items: DropdownMenuItem[];
  align?: "start" | "end";
  className?: string;
}) {
  return (
    <RMenu.Root modal={false}>
      <RMenu.Trigger asChild>{trigger}</RMenu.Trigger>
      <RMenu.Portal>
        <RMenu.Content
          className={cn("k-popover k-menu", className)}
          data-rm-fade=""
          align={align}
          sideOffset={6}
          collisionPadding={12}
          loop
        >
          {items.map((it) => (
            <RMenu.Item key={it.label} asChild onSelect={() => it.onSelect()}>
              <button
                type="button"
                className="k-menu-item"
                data-danger={it.danger ? "" : undefined}
              >
                {it.icon}
                <span>{it.label}</span>
              </button>
            </RMenu.Item>
          ))}
        </RMenu.Content>
      </RMenu.Portal>
    </RMenu.Root>
  );
}
