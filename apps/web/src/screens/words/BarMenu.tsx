/** A menu in a row of filters on a computer, as Levels over the words. */
import { ChevronDown } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Popover } from "@app/ui";
import "./wordsBar.css";

export function BarMenu({
  label,
  shown,
  on,
  children,
}: {
  label: string;
  /** What is chosen in it, where nothing else on the page says it. */
  shown?: string | undefined;
  /** Something of it narrows the list. */
  on: boolean;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      label={label}
      className="wb-pop"
      trigger={
        <button type="button" className="wb-menu" data-on={on ? "" : undefined}>
          {label}
          {shown ? <b>{shown}</b> : null}
          <ChevronDown size={14} aria-hidden />
        </button>
      }
    >
      {children(() => setOpen(false))}
    </Popover>
  );
}
