/** What this start of the app has shown of the levels whose goals are done. */
import type { StopLevel } from "@app/core";
import { useEffect, useState } from "react";
import { useServices } from "../../services/context.js";
import type { AppServices, RouteView } from "../../services/types.js";
import { usePageFree } from "../../shell/backStack.js";

const kept = new WeakMap<AppServices, { shown: Set<StopLevel>; lit: Set<StopLevel> }>();

/** The levels whose sheet was shown, and those whose lighthouse was seen to light. */
export function goalsDoneIn(services: AppServices) {
  let own = kept.get(services);
  if (!own) kept.set(services, (own = { shown: new Set(), lit: new Set() }));
  return own;
}

/**
 * The stop whose lighthouse lights on this visit, once the sheet about it is closed. Until then
 * it `waits`, not lit yet. Without motion nothing waits: it is lit.
 */
export function useLighting(
  route: RouteView | undefined,
  moves: boolean,
): { lighting?: StopLevel; waits?: StopLevel } {
  const { shown, lit } = goalsDoneIn(useServices());
  const [lighting, setLighting] = useState<StopLevel>();
  const next = route && (shown.size > 0 ? [...shown].find((s) => !lit.has(s)) : route.sheet);
  const waits = moves && next && next !== lighting ? next : undefined;
  // Free again only when the sheet is off the page.
  const free = usePageFree(waits !== undefined);
  if (waits && free && shown.has(waits)) setLighting(waits);
  useEffect(() => {
    if (lighting) lit.add(lighting);
  }, [lighting, lit]);
  return { ...(lighting ? { lighting } : {}), ...(waits ? { waits } : {}) };
}
