/**
 * Can this device add a new text? A computer analyses texts itself; a phone needs its server or
 * the computer it is paired with (a phone alone has no language server). Without one, "Add text"
 * is not offered on the phone: its texts come from the computer through sync. A phone paired with
 * its computer adds texts through it, and Add text says what is needed while the computer is away.
 * Not while a phone's server can't be reached: a text added then would wait without an analysis.
 * Nor in the browser app without a server. Add text itself stays offered on a phone then
 * (`useAddTextOffered`): a scan is kept there and finished once the server answers. The browser
 * app never offers it: a person's own server with the standard settings refuses the text.
 */
import { useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { degradedEntries, subscribeDegraded } from "../services/degraded.js";
import { useServices } from "../services/context.js";
import { ADD_COURSE_ELSEWHERE, ADD_COURSE_ELSEWHERE_PHONE } from "../services/errors.js";
import { currentDevice } from "./index.js";
import { DEFAULT_NLP_URL, standsAloneAt } from "../services/liveSettings.js";
import { DEMO_SITE } from "./demoSite.js";

/**
 * The browser app (app.vuurtoren.app) with no server of its own: no address in Settings and no
 * server to sync with. It stands on its own, and says where adding texts works instead.
 * "unknown" while that is being read: nothing is said or hidden yet.
 */
export function useBrowserAppState(): "alone" | "server" | "unknown" | "elsewhere" {
  const services = useServices();
  const settings = useQuery({
    queryKey: ["settings"],
    queryFn: () => services.getSettings(),
    enabled: DEMO_SITE,
  });
  const sync = useQuery({
    queryKey: ["sync", "status"],
    queryFn: () => services.syncStatus(),
    enabled: DEMO_SITE,
  });
  if (!DEMO_SITE) return "elsewhere";
  if (settings.isPending || sync.isPending) return "unknown";
  const own = settings.isSuccess && !standsAloneAt(settings.data.nlpUrl);
  const synced = sync.isSuccess && sync.data.place?.kind === "server";
  return own || synced ? "server" : "alone";
}

/**
 * Whether someone set up a server for this device: an address of their own in Settings, or a server
 * it syncs with, or the desktop app, which brings its own. False until that is known. Only then is
 * a server that does not answer missed.
 */
export function useServerSetUp(): boolean {
  const services = useServices();
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => services.getSettings() });
  const sync = useQuery({ queryKey: ["sync", "status"], queryFn: () => services.syncStatus() });
  const url = settings.data?.nlpUrl.trim() ?? "";
  const own = url !== "" && url !== DEFAULT_NLP_URL && !standsAloneAt(url);
  // The desktop app runs its own language server, so that one is always missed.
  return own || sync.data?.place?.kind === "server" || currentDevice().kind === "desktop";
}

/** The browser app with a person's own server: Add text and the links into it are hidden. */
export function useAddTextHidden(): boolean {
  return useBrowserAppState() === "server";
}

/** What to say where a textbook can't be read. */
export function addCourseElsewhere(): string {
  return currentDevice().kind === "android" ? ADD_COURSE_ELSEWHERE_PHONE : ADD_COURSE_ELSEWHERE;
}

/** Where a new text can be prepared now, and whether Add text is offered at all. */
function useAddTexts(): { offered: boolean; now: boolean } {
  const services = useServices();
  const state = useBrowserAppState();
  const phone = currentDevice().kind === "android";
  const sync = useQuery({
    queryKey: ["sync", "status"],
    queryFn: () => services.syncStatus(),
    enabled: phone,
  });
  const away = useSyncExternalStore(subscribeDegraded, () =>
    degradedEntries().some((e) => e.source === "nlp"),
  );
  // The browser app alone has no language server to prepare a text: its stories only.
  if (state === "alone" || state === "unknown") return { offered: false, now: false };
  // What syncs in is still prepared by the server.
  if (state === "server") return { offered: false, now: true };
  if (!phone) return { offered: true, now: true };
  const place = sync.isSuccess ? sync.data.place : null;
  if (place?.kind !== "server") return { offered: false, now: false };
  return { offered: true, now: place.computer === true || !away };
}

export function useCanAddTexts(): boolean {
  return useAddTexts().now;
}

/**
 * Whether Add text is offered. A phone synced with its server keeps it while the server can't be
 * reached: a scan then waits on the phone as a draft, and the tabs that need the server say so.
 */
export function useAddTextOffered(): boolean {
  return useAddTexts().offered;
}

/**
 * Whether a textbook or web pages can be read here: a phone needs a server for it, and the browser
 * app never can, as with Add text. "unknown" while that is being read.
 */
export function useCanAddCourse(): "yes" | "no" | "unknown" {
  const services = useServices();
  const state = useBrowserAppState();
  const phone = currentDevice().kind === "android";
  const settings = useQuery({
    queryKey: ["settings"],
    queryFn: () => services.getSettings(),
    enabled: phone,
  });
  const sync = useQuery({
    queryKey: ["sync", "status"],
    queryFn: () => services.syncStatus(),
    enabled: phone,
  });
  if (state === "unknown") return "unknown";
  if (state === "alone" || state === "server") return "no";
  if (!phone) return "yes";
  if (settings.isPending || sync.isPending) return "unknown";
  const own = settings.isSuccess && settings.data.nlpUrl !== DEFAULT_NLP_URL;
  const synced = sync.isSuccess && sync.data.place?.kind === "server";
  return own || synced ? "yes" : "no";
}
