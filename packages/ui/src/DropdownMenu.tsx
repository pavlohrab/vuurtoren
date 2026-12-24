import * as RMenu from "@radix-ui/react-dropdown-menu";
import { Check } from "lucide-react";
import { type ReactElement, type ReactNode, useRef, useState } from "react";
import { cn } from "./cn.js";
import { Switch } from "./Switch.js";

export interface DropdownMenuItem {
  label: string;
  /** A line under the label, for what the action does. */
  line?: string;
  icon?: ReactNode;
  onSelect(): void;
  danger?: boolean;
  disabled?: boolean;
}

/** A row of a menu: an action, a switch, or a value picked out of a few. */
export type DropdownMenuEntry =
  | DropdownMenuItem
  | { label: string; checked: boolean; onChange(on: boolean): void }
  | {
      label: string;
      value: string;
      options: { value: string; label: string }[];
      onPick(v: string): void;
    };

/** The dangerous rows stand last; the others keep their order. */
export function dangerLast(items: DropdownMenuEntry[]): DropdownMenuEntry[] {
  const danger = (it: DropdownMenuEntry) => ("danger" in it && it.danger ? 1 : 0);
  return [...items].sort((a, b) => danger(a) - danger(b));
}

/** An action's name, with the line under it when it has one. */
export function MenuItemLabel({ item }: { item: DropdownMenuItem }) {
  if (!item.line) return <span>{item.label}</span>;
  return (
    <span>
      {item.label} <span className="k-menu-line">{item.line}</span>
    </span>
  );
}

/** A switch row's knob, as a picture: the row itself says whether it is on. */
export function SwitchMark({ checked }: { checked: boolean }) {
  return (
    <span className="k-menu-switch" aria-hidden="true" inert>
      <Switch checked={checked} onCheckedChange={() => {}} />
    </span>
  );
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
  items: DropdownMenuEntry[];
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
          {dangerLast(items).map((it) =>
            "options" in it ? (
              <RMenu.RadioGroup
                key={it.label}
                value={it.value}
                onValueChange={it.onPick}
                aria-label={it.label}
              >
                <div className="k-menu-label" aria-hidden="true">
                  {it.label}
                </div>
                {it.options.map((o) => (
                  <RMenu.RadioItem key={o.value} value={o.value} asChild>
                    <button type="button" className="k-menu-item">
                      <span>{o.label}</span>
                      {o.value === it.value ? (
                        <Check size={16} className="k-menu-tick" aria-hidden />
                      ) : null}
                    </button>
                  </RMenu.RadioItem>
                ))}
              </RMenu.RadioGroup>
            ) : "checked" in it ? (
              <RMenu.CheckboxItem
                key={it.label}
                asChild
                checked={it.checked}
                onCheckedChange={it.onChange}
                // It stays open, so the switch is seen to turn.
                onSelect={(e) => e.preventDefault()}
              >
                <button type="button" className="k-menu-item">
                  <span>{it.label}</span>
                  <SwitchMark checked={it.checked} />
                </button>
              </RMenu.CheckboxItem>
            ) : (
              <RMenu.Item
                key={it.label}
                asChild
                disabled={it.disabled ?? false}
                onSelect={() => it.onSelect()}
              >
                <button
                  type="button"
                  className="k-menu-item"
                  data-danger={it.danger ? "" : undefined}
                >
                  {it.icon}
                  <MenuItemLabel item={it} />
                </button>
              </RMenu.Item>
            ),
          )}
        </RMenu.Content>
      </RMenu.Portal>
    </RMenu.Root>
  );
}
