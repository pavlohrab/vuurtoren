/** Which one-line notes stand above Today's card (spec 5, decision 249). */
import { useQuery } from "@tanstack/react-query";
import { useServices } from "../../services/context.js";
import type { Minutes } from "../../services/types.js";

/** Set once the line about the update is closed, and at once on a new install (Root). */
export const NOTE_050 = "vuurtoren.note050";

export type NoteName = "stopped" | "newer" | "upgrade" | "minutes" | "postcard" | "iphone";

/** The sync line, the newer line, then one of the others for each open. */
export function notesOf(s: {
  stoppedAt: number | null;
  newer: boolean;
  upgrade: boolean;
  minutes: Minutes | null;
  postcard: boolean;
  iphone: boolean;
}): NoteName[] {
  const one = s.upgrade
    ? "upgrade"
    : s.minutes !== null
      ? "minutes"
      : s.postcard
        ? "postcard"
        : s.iphone
          ? "iphone"
          : null;
  const names: NoteName[] = [];
  if (s.stoppedAt !== null) names.push("stopped");
  if (s.newer) names.push("newer");
  if (one) names.push(one);
  return names;
}

export function useMinutesNotice() {
  const services = useServices();
  return useQuery({ queryKey: ["minutesNotice"], queryFn: () => services.minutesNotice() });
}
