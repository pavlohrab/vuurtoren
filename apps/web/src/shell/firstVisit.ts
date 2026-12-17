import { useEffect, useState } from "react";

/**
 * Screens that cascade their list in once per app run (E9, E10). A screen reads the answer once,
 * `useState(() => isFirstVisit(key))`, and marks it in an effect, so StrictMode's second render
 * and second effect read the same answer.
 */
const visited = new Set<string>();

/** True until `markVisited(key)` was called in this app run. Only reads. */
export function isFirstVisit(key: string): boolean {
  return !visited.has(key);
}

/** The screen was seen. Calling it again changes nothing. */
export function markVisited(key: string): void {
  visited.add(key);
}

/**
 * Whether the screen `key` shows its first visit of this app run. It turns false for good once
 * `filters` (the screen's filter, search and sort, as one string) differs from the first value, so
 * a list that changes under a filter or a keystroke shows at once.
 */
export function useFirstVisit(key: string, filters: string): boolean {
  const [first, setFirst] = useState(() => isFirstVisit(key));
  const [start] = useState(filters);
  useEffect(() => markVisited(key), [key]);
  if (first && filters !== start) setFirst(false);
  return first;
}

/** For tests: every screen is new again. */
export function forgetVisits(): void {
  visited.clear();
}
