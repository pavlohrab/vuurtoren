/** What this start of the app has shown of the levels whose goals are done. */
import type { StopLevel } from "@app/core";
import { useEffect, useState } from "react";
import { useServices } from "../../services/context.js";
import type { AppServices, RouteView } from "../../services/types.js";

const kept = new WeakMap<AppServices, { shown: Set<StopLevel>; lit: Set<StopLevel> }>();

/** The levels whose sheet was shown, and those whose lighthouse was seen to light. */
export function goalsDoneIn(services: AppServices) {
  let own = kept.get(services);
  if (!own) kept.set(services, (own = { shown: new Set(), lit: new Set() }));
  return own;
}

/** The stop whose lighthouse lights on this visit: the first after its goals were done. */
export function useLighting(route: RouteView | undefined): StopLevel | undefined {
  const { shown, lit } = goalsDoneIn(useServices());
  const [lighting, setLighting] = useState<StopLevel>();
  const due = [route?.sheet, ...(route ? shown : [])].find((s) => s && !lit.has(s));
  if (due && due !== lighting) setLighting(due);
  useEffect(() => {
    if (lighting) lit.add(lighting);
  }, [lighting, lit]);
  return lighting;
}
