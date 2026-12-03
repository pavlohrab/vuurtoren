/**
 * The dictionary pack this device keeps: the phone app's (`dictionary.rs`, through the bridge),
 * else the browser's (BD2), else none (a computer uses its bundled language server).
 */
import { useSyncExternalStore } from "react";
import { DEMO_SITE } from "../platform/demoSite.js";
import { currentDevice } from "../platform/index.js";
import { degradedEntries, subscribeDegraded } from "../services/degraded.js";
import { browserDictionary, type BrowserDictionary } from "./browserDictionary.js";

export type DevicePack = BrowserDictionary;

export function deviceDictionary(): DevicePack | null {
  const bridge = currentDevice().bridge;
  if (bridge) return (bridge.dictionary as DevicePack | undefined) ?? null;
  return browserDictionary();
}

/**
 * Does this device want its pack now? The phone app always (it has no language server of its
 * own). A browser only while its language server is away (app.vuurtoren.app has none): with
 * one, the server's dictionary is better (it knows compounds) and nothing downloads.
 */
export function usePackWanted(): boolean {
  const away = useSyncExternalStore(subscribeDegraded, () =>
    degradedEntries().some((e) => e.source === "nlp"),
  );
  return currentDevice().bridge !== null || DEMO_SITE || away;
}

/** Where the pack is, in the words of Settings and the word card. */
export function packPlace(): string {
  return currentDevice().kind === "android" ? "on this phone" : "in this browser";
}
