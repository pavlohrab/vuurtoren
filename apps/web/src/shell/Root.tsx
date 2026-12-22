/**
 * Root route: the app shell, or the full-page onboarding at /welcome. A learner with no language
 * profile, or with an onboarding they started and didn't finish, is sent to onboarding (never in
 * ?demo). Onboarding can't be skipped. A phone that finished it before its computer's data came in
 * has no profile until a sync brings it, and stays in the app.
 */
import { useQuery } from "@tanstack/react-query";
import { Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect } from "react";
import { useServices } from "../services/context.js";
import { onboardingUnfinished, profileAwaited } from "../screens/onboarding/unfinished.js";
import { AppShell } from "./AppShell.js";
import { useConnectLinks } from "./useConnectLinks.js";
import { useAppInfo } from "./AppInfo.js";
import { useSystemBack } from "./backStack.js";

export function Root() {
  const services = useServices();
  const { demo } = useAppInfo();
  const navigate = useNavigate();
  const path = useRouterState({ select: (s) => s.location.pathname });
  // Choose shell or no shell by the route actually rendered, not by the location: while a
  // navigation to /welcome is pending (its screen is code-split), the location is already
  // /welcome but the Outlet still renders the previous screen, which needs the shell.
  const welcomeShown = useRouterState({
    select: (s) => s.matches.some((m) => m.routeId === "/welcome"),
  });
  const profile = useQuery({
    queryKey: ["languageProfile"],
    queryFn: () => services.languageProfile(),
    enabled: !demo,
    staleTime: Infinity,
  });
  const needsSetup =
    !demo && ((profile.data === null && !profileAwaited()) || onboardingUnfinished());
  useEffect(() => {
    if (needsSetup && path !== "/welcome") void navigate({ to: "/welcome", replace: true });
  }, [needsSetup, path, navigate]);

  // Here, not in the shell: the welcome steps have no shell, and with no listener Tauri's
  // fallback finished the activity on Android 11 and lower, and the process crashed in exit().
  useSystemBack();
  useConnectLinks(services, !demo && profile.isPending, needsSetup || path === "/welcome");
  if (welcomeShown) return <Outlet />;
  return <AppShell />;
}
