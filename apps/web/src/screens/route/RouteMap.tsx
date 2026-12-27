/** The map on the right half of Your route on a computer. */
import { type CSSProperties, useLayoutEffect, useRef, useState } from "react";
import { CoastMap, type CoastGroundProps } from "@app/ui";
import "@app/ui/coast-map.css";

/** As high as the part of the page in view, so it stands still while the stops scroll. */
export function RouteMap(props: CoastGroundProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<number>();
  useLayoutEffect(() => {
    const page = ref.current!.closest<HTMLElement>("#content");
    if (!page) return;
    const measure = () => setView(page.clientHeight || undefined);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const seen = new ResizeObserver(measure);
    seen.observe(page);
    return () => seen.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      className="rt-map"
      role="group"
      aria-label="Your route along the coast"
      style={view ? ({ "--view": `${view}px` } as CSSProperties) : undefined}
    >
      <CoastMap ground beams {...props} />
    </div>
  );
}
