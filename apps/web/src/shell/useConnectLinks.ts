import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { currentDevice } from "../platform/index.js";
import type { AppServices } from "../services/types.js";

/** Listen during onboarding too. A new learner confirms on the Connect your phone step. */
export function useConnectLinks(
  services: AppServices,
  loading: boolean,
  onboarding: boolean,
): void {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  useEffect(() => {
    if (loading) return;
    const links = currentDevice().links;
    if (!links) return;
    let live = true;
    const check = async () => {
      const pending = await services.pendingConnectLink();
      if (!pending || !live) return;
      queryClient.setQueryData(["sync", "pending-link"], pending);
      if (!onboarding) await navigate({ to: "/settings", search: { section: "devices" } });
    };
    void check();
    const off = links.onArrive(() => void check());
    return () => {
      live = false;
      off();
    };
  }, [services, queryClient, navigate, loading, onboarding]);
}
