import type { Device } from "./device.js";

/** Marks the page of the Android app on the root element (`data-app`), for the styles. */
export function markApp(kind: Device["kind"], root = document.documentElement): void {
  if (kind === "android") root.dataset.app = kind;
}
