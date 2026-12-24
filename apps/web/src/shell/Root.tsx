/**
 * Root route: the app shell, or a full page without it, which is the intro or the onboarding at
 * /welcome. A learner with no language profile, or with an onboarding they started and didn't
 * finish, is sent to onboarding (never in ?demo). Onboarding can't be skipped.
 */
import { useQuery } from "@tanstack/react-query";
import { Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";
import { useServices } from "../services/context.js";
import { NOTE_050 } from "../screens/today/notes.js";
import { onboardingUnfinished } from "../screens/onboarding/unfinished.js";
import { readLocal, writeLocal } from "../storage/local.js";
import { AppShell } from "./AppShell.js";
import { useConnectLinks } from "./useConnectLinks.js";
import { useAppInfo } from "./AppInfo.js";
import { useSystemBack } from "./backStack.js";

export function Root() {
  const services = useServices();
  const { demo } = useAppInfo();
  const navigate = useNavigate();
  // The pages of the first start: the questions, and the intro before them.
  const path = useRouterState({ select: (s) => s.location.pathname });
  const starting = path === "/welcome" || path === "/intro";
  const fromSettings = useRouterState({
    select: (s) => (s.location.search as { from?: string }).from === "settings",
  });
  // Choose shell or no shell by the route actually rendered, not by the location: while a
  // navigation to /welcome is pending (its screen is code-split), the location is already
  // /welcome but the Outlet still renders the previous screen, which needs the shell.
  const bare = useRouterState({
    select: (s) => s.matches.some((m) => m.routeId === "/welcome" || m.routeId === "/intro"),
  });
  const profile = useQuery({
    queryKey: ["languageProfile"],
    queryFn: () => services.languageProfile(),
    enabled: !demo,
    staleTime: Infinity,
  });
  const needsSetup = !demo && (profile.data === null || onboardingUnfinished());
  // A new install (and the demo) has nothing to hear about the update, also after its setup.
  useEffect(() => {
    if ((demo || needsSetup) && readLocal(NOTE_050) === null) writeLocal(NOTE_050, "new");
  }, [demo, needsSetup]);
  useEffect(() => {
    if (needsSetup && !starting) void navigate({ to: "/welcome", replace: true });
  }, [needsSetup, starting, navigate]);

  // Here, not in the shell: the welcome steps have no shell, and with no listener Tauri's
  // fallback finished the activity on Android 11 and lower, and the process crashed in exit().
  useSystemBack();
  useConnectLinks(services, !demo && profile.isPending, needsSetup || (starting && !fromSettings));
  if (bare) return <Outlet />;
  return <AppShell />;
}
