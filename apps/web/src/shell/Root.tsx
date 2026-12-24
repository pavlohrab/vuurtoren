/**
 * Root route: the app shell, or a full page without it, which is the intro or the onboarding at
 * /welcome. A learner with no language profile, or with an onboarding they started and didn't
 * finish, is sent to onboarding (never in ?demo). Onboarding can't be skipped. A new person gets the
 * intro first (screens/intro/due.ts).
 */
import { useQuery } from "@tanstack/react-query";
import { Outlet, useNavigate, useRouterState } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServices } from "../services/context.js";
import { NOTE_050 } from "../screens/today/notes.js";
import { introAtStart, introSeen, profileAtStart } from "../screens/intro/due.js";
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
  // The same for the intro, when it was not opened from Settings.
  const drawsIntro = useRouterState({
    select: (s) =>
      s.matches.some(
        (m) => m.routeId === "/intro" && (m.search as { from?: string }).from !== "settings",
      ),
  });
  const profile = useQuery({
    queryKey: ["languageProfile"],
    // The start may have read it already, or still be reading it.
    queryFn: () => profileAtStart(services).pending ?? services.languageProfile(),
    initialData: () => profileAtStart(services).data,
    enabled: !demo,
    staleTime: Infinity,
  });
  const needsSetup = !demo && (profile.data === null || onboardingUnfinished());
  // A new install (and the demo) has nothing to hear about the update, also after its setup.
  useEffect(() => {
    if ((demo || needsSetup) && readLocal(NOTE_050) === null) writeLocal(NOTE_050, "new");
  }, [demo, needsSetup]);
  // Whether this start shows the intro. Undefined until it is known.
  const [intro, setIntro] = useState<boolean>();
  const firstIntro = path === "/intro" && !fromSettings && !demo;
  const asksIntro = firstIntro || (needsSetup && !starting);
  useEffect(() => {
    if (asksIntro) void introAtStart(services, false).then(setIntro);
  }, [asksIntro, services]);
  const noIntro = firstIntro && (intro === false || (!!profile.data && !needsSetup));
  useEffect(() => {
    if (needsSetup && !starting) {
      if (intro === undefined) return;
      void navigate({ to: intro && !introSeen() ? "/intro" : "/welcome", replace: true });
    } else if (noIntro) void navigate({ to: needsSetup ? "/welcome" : "/", replace: true });
  }, [needsSetup, starting, intro, noIntro, navigate]);

  // Here, not in the shell: the welcome steps have no shell, and with no listener Tauri's
  // fallback finished the activity on Android 11 and lower, and the process crashed in exit().
  useSystemBack();
  useConnectLinks(services, !demo && profile.isPending, needsSetup || (starting && !fromSettings));
  // The address alone does not open the intro: its file may not load.
  if (drawsIntro && !demo && !intro) return null;
  if (bare) return <Outlet />;
  return <AppShell />;
}
