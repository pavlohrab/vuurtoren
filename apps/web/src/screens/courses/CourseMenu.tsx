import { useRef, useState } from "react";
import { MoreHorizontal } from "lucide-react";
import { RowLink, Sheet } from "@app/ui";
import { useIsComputer } from "../../shell/isComputer.js";
import { type MenuItem, MenuButton } from "../library/MenuButton.js";

/** A course's menu: a small menu on a computer, on a phone the sheet with the course's name. */
export function CourseMenu({ title, items }: { title: string; items: MenuItem[] }) {
  const computer = useIsComputer(false);
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const label = `Menu of ${title}`;
  if (computer) return <MenuButton label={label} items={items} />;
  return (
    <>
      <button
        ref={button}
        type="button"
        className="lib-menu-btn"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        title="More"
        onClick={() => setOpen(true)}
      >
        <MoreHorizontal size={16} aria-hidden />
      </button>
      <Sheet kind="menu" open={open} onOpenChange={setOpen} title={<span dir="auto">{title}</span>}>
        <ul className="k-list cs-menu" data-look="0.5">
          {items.map((i) => (
            <li key={i.label} className={i.danger ? "cs-menu-danger" : undefined}>
              <RowLink
                icon={i.icon}
                label={i.label}
                end={null}
                onOpen={() => {
                  setOpen(false);
                  // What the row opens gives the focus back to the menu's button.
                  button.current?.focus();
                  i.onSelect();
                }}
              />
            </li>
          ))}
        </ul>
      </Sheet>
    </>
  );
}
