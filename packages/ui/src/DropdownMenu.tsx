import * as RMenu from "@radix-ui/react-dropdown-menu";
import { type ReactElement, type ReactNode, useRef, useState } from "react";
import { cn } from "./cn.js";

export interface DropdownMenuItem {
  label: string;
  icon?: ReactNode;
  onSelect(): void;
  danger?: boolean;
}

/**
 * A short list of actions that opens from a button (element 18): arrow keys, Home, End, type to
 * find, Esc, and the focus back to the button. The page stays usable while it is open. A mouse
 * opens it as it presses down; a finger or a pen opens it as it taps, so a scroll that starts
 * on the button opens nothing.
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
  const [open, setOpen] = useState(false);
  // Whether the menu was open as a finger came down; null for a mouse or a key. Read then,
  // since the press outside has closed the menu again by the click.
  const touched = useRef<boolean | null>(null);
  return (
    <RMenu.Root modal={false} open={open} onOpenChange={setOpen}>
      <RMenu.Trigger
        asChild
        onPointerDown={(e) => {
          touched.current = null;
          if (e.pointerType === "mouse") return;
          touched.current = open;
          e.preventDefault(); // Radix then leaves this press alone
        }}
        onClick={() => {
          if (touched.current !== null) setOpen(!touched.current);
          touched.current = null;
        }}
      >
        {trigger}
      </RMenu.Trigger>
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
