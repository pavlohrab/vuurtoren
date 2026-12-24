/** The reader's place, to the word: saved a little after the reader stops, and on leaving. */
import { useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { SegmentPlan } from "@app/core";
import { useServices } from "../../services/context.js";
import type { ReadingView } from "../../services/types.js";
import { type FlowAnchor, segmentAtChar } from "./flowAnchor.js";

/** How long the place waits before it is saved, so quick turns make one event. */
const PLACE_DELAY = 1500;
type Place = NonNullable<ReadingView["text"]["place"]>;
/**
 * The newest place asked for per text, kept across visits. A load of the text can bring an
 * older place into the cache, so the save after a pass reads it from here.
 */
const newestPlace = new Map<string, Place>();

export function usePlaceSave(
  textId: string,
  plans: readonly SegmentPlan[] | undefined,
  current: number,
) {
  const services = useServices();
  const qc = useQueryClient();
  const placeSave = useRef<{
    key: string;
    timer: number;
    run: (() => void) | null;
    /** A pass is being recorded. */
    passing: boolean;
    /** The place saved while a pass was being recorded. */
    duringPass: Place | null;
  }>({ key: "", timer: 0, run: null, passing: false, duringPass: null });
  const writePlace = ({ segment, char }: Place) => {
    services.savePlace?.(textId, segment, char).catch((e: unknown) => {
      console.warn("Could not save the place:", e);
    });
  };
  /** The flow has opened: the first place of a visit is where it opened, nothing new to save. */
  const onOpen = (a: FlowAnchor) => {
    placeSave.current.key ||= String(a.char);
  };
  /** Save the place at `char` after the pause. */
  const savePlaceSoon = (char: number) => {
    if (!services.savePlace) return;
    const ps = placeSave.current;
    const key = String(char);
    if (key === ps.key) return;
    ps.key = key;
    window.clearTimeout(ps.timer);
    // The page that holds the word: `current` is behind while a pass is being recorded.
    const seg = segmentAtChar(plans ?? [], char);
    const place = { segment: seg >= 0 ? seg : current, char };
    ps.run = () => {
      ps.run = null;
      newestPlace.set(textId, place);
      // The text opened again soon comes from the cache, so the place goes there too.
      qc.setQueryData<ReadingView | null>(["reading", textId], (d) =>
        d ? { ...d, text: { ...d.text, place } } : d,
      );
      // Saved at once, because the app can close before the pass is done.
      ps.duringPass = ps.passing ? place : null;
      writePlace(place);
    };
    ps.timer = window.setTimeout(() => ps.run?.(), PLACE_DELAY);
  };
  /**
   * A pass started or ended recording. A place saved during the pass is older than the pages
   * recorded after it, so it is saved again. The newest place is saved, also when the text was
   * left and opened again since.
   */
  const onPass = (recording: boolean) => {
    const ps = placeSave.current;
    ps.passing = recording;
    if (recording) return;
    const place = ps.duringPass && newestPlace.get(textId);
    ps.duringPass = null;
    if (place) writePlace(place);
  };
  /** Mark as not read: no place is saved after it, also not by a pass that is running. */
  const forgetPlace = () => {
    const ps = placeSave.current;
    window.clearTimeout(ps.timer);
    ps.run = null;
    ps.duringPass = null;
    newestPlace.delete(textId);
  };
  useEffect(() => {
    const saveNow = () => {
      const ps = placeSave.current;
      window.clearTimeout(ps.timer);
      ps.run?.();
    };
    // A phone can stop a hidden page without a word; a page that is closed gets `pagehide`.
    const onHidden = () => {
      if (document.visibilityState === "hidden") saveNow();
    };
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", saveNow);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", saveNow);
      saveNow();
    };
  }, []);
  return { onOpen, savePlaceSoon, onPass, forgetPlace };
}
