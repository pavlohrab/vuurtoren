import { type ComponentProps, useLayoutEffect, useRef } from "react";
import { inSight } from "../../shell/inSight.js";

/**
 * A row or a grid of covers. On the first visit the covers in sight come in a short wave
 * (index.css, data-first). The others, and a cover that comes later, are left out of it.
 */
export function Covers({
  first,
  className = "lib-row",
  ...props
}: ComponentProps<"ul"> & { first: boolean }) {
  const list = useRef<HTMLUListElement>(null);
  const known = useRef<WeakSet<Element> | null>(null);
  useLayoutEffect(() => {
    if (!first) return;
    const covers = [...list.current!.children];
    const before = known.current;
    const fresh = before ? covers.filter((el) => !before.has(el)) : covers;
    // Read all boxes first, then write: one layout for the whole row.
    const still = before ? fresh : fresh.filter((el) => !inSight(el.getBoundingClientRect()));
    for (const el of still) el.setAttribute("data-still", "");
    known.current = new WeakSet(covers);
  });
  return <ul ref={list} className={className} data-first={first ? "" : undefined} {...props} />;
}
