/** The route, asked in one way by every part of Today that shows it. */
import { useQuery } from "@tanstack/react-query";
import { useServices } from "../../services/context.js";

export function useRoute(enabled = true) {
  const services = useServices();
  return useQuery({ queryKey: ["route"], queryFn: () => services.route(), enabled });
}
