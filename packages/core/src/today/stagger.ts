import type { StopLevel } from "./types.js";

/**
 * What the words goal of each stop asks (spec S33): the stop's own words at Understand, and the
 * words of the two levels before it one and two rungs further.
 */
export const STAGGER: Record<StopLevel, readonly { level: StopLevel; rung: 1 | 2 | 3 }[]> = {
  A1: [{ level: "A1", rung: 1 }],
  A2: [
    { level: "A2", rung: 1 },
    { level: "A1", rung: 2 },
  ],
  B1: [
    { level: "B1", rung: 1 },
    { level: "A2", rung: 2 },
    { level: "A1", rung: 3 },
  ],
  B2: [
    { level: "B2", rung: 1 },
    { level: "B1", rung: 2 },
    { level: "A2", rung: 3 },
  ],
};
