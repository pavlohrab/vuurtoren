import { Check } from "lucide-react";
import {
  cloneElement,
  type KeyboardEvent,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import {
  dangerLast,
  DropdownMenu,
  type DropdownMenuEntry,
  MenuItemLabel,
  SwitchMark,
} from "./DropdownMenu.js";
import { Sheet } from "./Sheet.js";

export type ItemMenuEntry = DropdownMenuEntry;

const PHONE = "(max-width: 699px)";

/** Under 700 px. False where there is no `matchMedia` (tests, old engines). */
function usePhone(): boolean {
  return useSyncExternalStore(
    (changed) => {
      if (typeof matchMedia !== "function") return () => {};
      const query = matchMedia(PHONE);
      query.addEventListener?.("change", changed);
      return () => query.removeEventListener?.("change", changed);
    },
    () => typeof matchMedia === "function" && matchMedia(PHONE).matches,
  );
}

type Trigger = ReactElement<{
  onClick?: (e: MouseEvent<HTMLElement>) => void;
  "aria-haspopup"?: "dialog";
  "aria-expanded"?: boolean;
}>;

/** Arrow keys, Home and End in the sheet's rows, as the popover has them. */
function arrows(e: KeyboardEvent<HTMLElement>) {
  const rows = [
    ...e.currentTarget.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)'),
  ];
  const at = rows.indexOf(document.activeElement as HTMLElement);
  const to = {
    ArrowDown: at + 1,
    ArrowUp: at - 1,
    Home: 0,
    End: rows.length - 1,
  }[e.key];
  if (to === undefined) return;
  e.preventDefault();
  rows[(to + rows.length) % rows.length]?.focus();
}

/**
 * The menu of one thing (element 18): a menu sheet under 700 px, a popover at its button from
 * 700 px. The dangerous rows stand last in both.
 */
export function ItemMenu({
  label,
  title,
  items,
  trigger,
}: {
  /** The sheet's accessible name; the popover is named by its button. */
  label: string;
  /** What the sheet acts on; a Dutch title in an element with `lang="nl"`. */
  title?: ReactNode;
  items: ItemMenuEntry[];
  trigger: ReactElement;
}) {
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  // A phone turned wide shows the popover. The sheet must not be open when it is turned back.
  if (!phone && open) setOpen(false);
  if (!phone) return <DropdownMenu align="end" items={items} trigger={trigger} />;

  const button = trigger as Trigger;
  // The sheet is gone and the focus is back on the button before the row runs: what it opens
  // then gives the focus back there, as from the popover.
  const close = () => flushSync(() => setOpen(false));
  return (
    <>
      {cloneElement(button, {
        "aria-haspopup": "dialog",
        "aria-expanded": open,
        onClick: (e: MouseEvent<HTMLElement>) => {
          button.props.onClick?.(e);
          // Not every browser focuses a pressed button, and the focus comes back to it.
          e.currentTarget.focus({ preventScroll: true });
          setOpen(true);
        },
      })}
      <Sheet kind="menu" open={open} onOpenChange={setOpen} label={label} title={title}>
        <div role="menu" aria-label={label} className="k-item-list" onKeyDown={arrows}>
          {dangerLast(items).map((it) =>
            "options" in it ? (
              <div key={it.label} role="group" aria-label={it.label}>
                <div className="k-menu-label" aria-hidden="true">
                  {it.label}
                </div>
                {it.options.map((o) => (
                  <button
                    key={o.value}
                    type="button"
                    role="menuitemradio"
                    aria-checked={o.value === it.value}
                    className="k-item-row"
                    onClick={() => {
                      close();
                      it.onPick(o.value);
                    }}
                  >
                    <span>{o.label}</span>
                    {o.value === it.value ? (
                      <Check size={16} className="k-menu-tick" aria-hidden />
                    ) : null}
                  </button>
                ))}
              </div>
            ) : "checked" in it ? (
              <button
                key={it.label}
                type="button"
                role="menuitemcheckbox"
                aria-checked={it.checked}
                className="k-item-row"
                onClick={() => it.onChange(!it.checked)}
              >
                <span>{it.label}</span>
                <SwitchMark checked={it.checked} />
              </button>
            ) : (
              <button
                key={it.label}
                type="button"
                role="menuitem"
                className="k-item-row"
                disabled={it.disabled}
                data-danger={it.danger ? "" : undefined}
                onClick={() => {
                  close();
                  it.onSelect();
                }}
              >
                {it.icon}
                <MenuItemLabel item={it} />
              </button>
            ),
          )}
        </div>
      </Sheet>
    </>
  );
}
