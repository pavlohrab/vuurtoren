import * as RTabs from "@radix-ui/react-tabs";
import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { cn } from "./cn.js";

export interface TabItem {
  value: string;
  label: string;
  /** A shorter label for narrow screens (below 900px); the tab's name stays `label`. */
  short?: string;
  /** A count after the label (Highlights 3); none when 0 or absent. It is part of the tab's name. */
  count?: number;
  /** Panel content; omit to use the tabs purely as a segmented control. */
  content?: ReactNode;
  /** The panel stays, hidden, while another tab shows: what was typed in it is still there. */
  keep?: boolean;
}

export interface TabsProps {
  items: readonly TabItem[];
  value: string;
  onValueChange: (value: string) => void;
  "aria-label"?: string;
  /** Equal columns over a line: the sides of one card or page. */
  ruled?: boolean;
}

/** Tabs (Radix) rendered as a quiet segmented control. */
export function Tabs({ items, value, onValueChange, "aria-label": ariaLabel, ruled }: TabsProps) {
  // The chosen tab is always in view: a strip wider than a phone scrolls to it (Write with AI,
  // opened from a link, was mostly cut off). Only the strip scrolls, never the page.
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = listRef.current;
    const tab = list?.querySelector<HTMLElement>('[data-state="active"]');
    if (!list || !tab || list.scrollWidth <= list.clientWidth) return;
    const left = tab.offsetLeft - list.offsetLeft;
    if (left < list.scrollLeft) list.scrollLeft = left;
    else if (left + tab.offsetWidth > list.scrollLeft + list.clientWidth)
      list.scrollLeft = left + tab.offsetWidth - list.clientWidth;
  }, [value]);
  return (
    <RTabs.Root value={value} onValueChange={onValueChange}>
      <RTabs.List
        ref={listRef}
        className={cn("k-tabs-list", ruled && "k-tabs-list--ruled")}
        aria-label={ariaLabel}
      >
        {items.map((t) => (
          <RTabs.Trigger
            key={t.value}
            value={t.value}
            className="k-tabs-trigger"
            {...(t.short ? { "aria-label": t.label } : {})}
            // A plain switch (no content): no aria-controls to a panel that isn't drawn.
            {...(t.content === undefined ? { "aria-controls": undefined } : {})}
          >
            {t.short ? (
              <>
                <span className="k-tabs-long">{t.label}</span>
                <span className="k-tabs-short" aria-hidden>
                  {t.short}
                </span>
              </>
            ) : (
              t.label
            )}
            {t.count ? (
              <>
                {" "}
                <span className="k-tabs-count">{t.count}</span>
              </>
            ) : null}
          </RTabs.Trigger>
        ))}
      </RTabs.List>
      {items.map((t) =>
        t.content !== undefined ? (
          <RTabs.Content
            key={t.value}
            value={t.value}
            className="k-tabs-content"
            {...(t.keep ? { forceMount: true, hidden: t.value !== value } : {})}
          >
            {t.content}
          </RTabs.Content>
        ) : null,
      )}
    </RTabs.Root>
  );
}
