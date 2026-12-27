import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { readLocal, writeLocal } from "../../storage/local.js";

/**
 * The room for a part of Practice that is still read, so that nothing under it moves when it comes:
 * as high as it was on the last visit of this device, or `usual` before the first one.
 * `there` is false while it is read, and `none` when it was read and has nothing.
 */
export function usePlace(
  name: string,
  usual: number,
  there: boolean,
  none = false,
): [ref: RefObject<HTMLDivElement | null>, height: number] {
  const key = `vuurtoren.practice.place.${name}`;
  const ref = useRef<HTMLDivElement>(null);
  const [height] = useState(() => {
    const kept = Number(readLocal(key) ?? usual);
    // No part is near this high: a broken value would push the page far down.
    return kept >= 0 && kept <= 1000 ? kept : usual;
  });
  useLayoutEffect(() => {
    if (!there) return;
    let here = true;
    const read = () => (none ? 0 : (ref.current?.getBoundingClientRect().height ?? 0));
    const keep = (now: number) => {
      if (none || now > 0) writeLocal(key, String(now));
    };
    // Reading the height lays the part out, which is what asks for its fonts.
    const now = read();
    // A height from before the fonts came is another one, so it is read again.
    if (document.fonts?.status === "loading")
      void document.fonts.ready.then(() => {
        if (here) keep(read());
      });
    else keep(now);
    return () => {
      here = false;
    };
  }, [key, there, none]);
  return [ref, height];
}
