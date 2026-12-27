/** The route, asked in one way by every part of Today that shows it. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServices } from "../../services/context.js";
import type { RouteView } from "../../services/types.js";

export function useRoute(enabled = true) {
  const services = useServices();
  return useQuery({ queryKey: ["route"], queryFn: () => services.route(), enabled });
}

/**
 * The same with the times of the goals, for Your route only. What marks the route old marks this
 * too. Until the times are read it gives the route that is already there, as placeholder data.
 */
export function useRouteTimes() {
  const services = useServices();
  const qc = useQueryClient();
  return useQuery({
    queryKey: ["route", "times"],
    queryFn: () => services.route({ times: true }),
    placeholderData: () => qc.getQueryData<RouteView>(["route"]),
  });
}
