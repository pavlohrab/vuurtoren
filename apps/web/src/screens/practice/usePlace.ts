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
): { ref: RefObject<HTMLDivElement | null>; height: number } {
  const key = `vuurtoren.practice.place.${name}`;
  const ref = useRef<HTMLDivElement>(null);
  const [height] = useState(() => {
    const kept = Number(readLocal(key) ?? usual);
    return Number.isFinite(kept) && kept >= 0 ? kept : usual;
  });
  useLayoutEffect(() => {
    if (!there) return;
    const now = none ? 0 : Math.round(ref.current?.getBoundingClientRect().height ?? 0);
    if (none || now > 0) writeLocal(key, String(now));
  }, [key, there, none]);
  return { ref, height };
}
