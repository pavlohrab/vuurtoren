import { useEffect, useState } from "react";
import { readLocal, writeLocal } from "../../storage/local.js";

/** Set while the last visit of Practice had nothing to practice yet. */
const KEY = "vuurtoren.practice.nothing";

/**
 * Whether there is nothing to practice yet, and before that is known whether the last visit of
 * this device had nothing: read once, so it holds before the first paint.
 */
export function useHadNothing(now: boolean | undefined): boolean {
  const [had] = useState(() => readLocal(KEY) === "1");
  useEffect(() => {
    if (now !== undefined) writeLocal(KEY, now ? "1" : "0");
  }, [now]);
  return now ?? had;
}
