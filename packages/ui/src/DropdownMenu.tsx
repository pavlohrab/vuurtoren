import * as RMenu from "@radix-ui/react-dropdown-menu";
import { type ReactElement, type ReactNode, useRef, useState } from "react";
import { cn } from "./cn.js";

export interface DropdownMenuItem {
  label: string;
  /** A line under the label, for what the action does. */
  line?: string;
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
  // The press a click ends: "mouse", or for a finger or a pen whether the menu was open as it
  // came down (the press outside has closed it again by the click). Null when a click comes with
  // no press, as a screen reader sends it.
  const press = useRef<"mouse" | { wasOpen: boolean } | null>(null);
  return (
    <RMenu.Root modal={false} open={open} onOpenChange={setOpen}>
      <RMenu.Trigger
        asChild
        onPointerDown={(e) => {
          if (e.pointerType === "mouse") {
            press.current = "mouse";
            return;
          }
          press.current = { wasOpen: open };
          e.preventDefault(); // Radix then leaves this press alone
        }}
        onPointerCancel={() => {
          press.current = null;
        }}
        onClick={() => {
          const p = press.current;
          press.current = null;
          // Radix has answered a mouse as it pressed down.
          if (p !== "mouse") setOpen(p ? !p.wasOpen : !open);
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
                {it.line ? (
                  <span>
                    {it.label} <span className="k-menu-line">{it.line}</span>
                  </span>
                ) : (
                  <span>{it.label}</span>
                )}
              </button>
            </RMenu.Item>
          ))}
        </RMenu.Content>
      </RMenu.Portal>
    </RMenu.Root>
  );
}
