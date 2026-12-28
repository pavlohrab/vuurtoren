import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { ToastProvider, TooltipProvider } from "@app/ui";
import { planChanged, watchLearner } from "./learnerData.js";
import { createAppRouter } from "./router.js";
import { sameStart } from "./screens/intro/due.js";
import { AppInfoProvider, type AppInfo } from "./shell/AppInfo.js";
import { ServicesProvider } from "./services/context.js";
import { onPlanWritten } from "./services/studyWrites.js";
import type { AppServices } from "./services/types.js";
import type { RouterHistory } from "@tanstack/react-router";
import { UpdateBanner } from "./pwa/PwaControls.js";
import { installOwnVoice } from "./platform/ownVoice.js";
import { installShare } from "./platform/share.js";
import { useFileGuard } from "./shell/fileGuard.js";
import { useFollowTextOrigin } from "./shell/textOrigin.js";
import { useFollowHistory } from "./shell/viewTransition.js";

export interface AppProps extends AppInfo {
  services: AppServices;
  /** Override the router history (tests use an in-memory one). */
  history?: RouterHistory;
}

/** Root component: wires services, async state, toasts and the router. */
export function App({
  services: given,
  history,
  notice,
  demo,
  onLeaveDemo,
  data,
  desktop,
}: AppProps) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          // Local first: the data is on this device, so a query runs whether or not the phone
          // is online. React Query's default ("online") paused every query when the network
          // dropped while the app was open: the reader then waited forever in airplane mode.
          // Calls that need the network fail on their own and say why.
          // The data is local and every change refreshes what it touches (mutations, and sync
          // when changes came in), so answers stay good for a while and a window getting focus
          // doesn't refetch every screen (each refetch is many database calls).
          queries: {
            retry: false,
            staleTime: 30_000,
            refetchOnWindowFocus: false,
            networkMode: "always",
          },
          mutations: { networkMode: "always" },
        },
      }),
  );
  const services = useMemo(() => {
    const watched = watchLearner(given, queryClient);
    sameStart(given, watched);
    return watched;
  }, [given, queryClient]);
  // Also one that is made in the background.
  useEffect(() => onPlanWritten(() => void planChanged(queryClient)), [queryClient]);
  const [router] = useState(() => createAppRouter(history));
  // A replace's screen change knows it is a replace (shell/viewTransition.ts).
  useFollowHistory(router.history);
  useFollowTextOrigin(router.history);
  useFileGuard();
  // Android: a text or link shared to Vuurtoren opens Add text with it (platform/share.ts).
  useEffect(
    () =>
      installShare((shared, id) => {
        // The intro of a first start goes on: the questions come next, and Add text is not open
        // to a person who has not answered them.
        const at = router.state.location;
        const from = (at.search as { from?: string }).from;
        if (at.pathname === "/intro" && from !== "settings" && !demo) return;
        void router.navigate({
          to: "/import",
          // A new id each time, so a second share while Add text is open fills it again.
          search: { tab: shared.kind === "url" ? "web" : "paste", shared: id },
        });
      }),
    [router, demo],
  );
  // A computer without a Dutch voice (most Linux desktops) speaks with the language server's.
  useEffect(() => {
    void installOwnVoice(services.ownVoice, {
      onReady: () => void queryClient.invalidateQueries({ queryKey: ["dutch-voice"] }),
    });
  }, [services, queryClient]);
  const info: AppInfo = { notice, demo, onLeaveDemo, data, desktop };
  return (
    <AppInfoProvider value={info}>
      <ServicesProvider services={services}>
        <QueryClientProvider client={queryClient}>
          <TooltipProvider>
            <ToastProvider>
              <RouterProvider router={router} />
              <UpdateBanner />
            </ToastProvider>
          </TooltipProvider>
        </QueryClientProvider>
      </ServicesProvider>
    </AppInfoProvider>
  );
}
