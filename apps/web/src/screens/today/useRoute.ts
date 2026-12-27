/** The route, asked in one way by every part of Today that shows it. */
import { useQuery } from "@tanstack/react-query";
import { useServices } from "../../services/context.js";

export function useRoute(enabled = true) {
  const services = useServices();
  return useQuery({ queryKey: ["route"], queryFn: () => services.route(), enabled });
}

/** The same with the times of the goals, for Your route only. What marks the route old marks this too. */
export function useRouteTimes() {
  const services = useServices();
  return useQuery({
    queryKey: ["route", "times"],
    queryFn: () => services.route({ times: true }),
  });
}
