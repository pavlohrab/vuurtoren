/** The day as Today shows it, and when it is read again. */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useDutchVoice } from "../../practice/speech.js";
import { useServices } from "../../services/context.js";
import { TODAY_KEY, TODAY_KEYS, todayQuery, voiceChanged } from "../../todayQuery.js";

export function useTodayView() {
  const services = useServices();
  const qc = useQueryClient();
  const query = useQuery({ ...todayQuery(services, qc), refetchOnMount: "always" });
  const view = query.data;

  // What a lesson can ask goes by the voice, so another answer about it is another day.
  const voice = useDutchVoice();
  useEffect(() => {
    if (voice !== undefined && voiceChanged(qc)) void qc.invalidateQueries({ queryKey: TODAY_KEY });
  }, [voice, qc]);

  // The numbers that are not known yet come with a new look.
  useEffect(() => {
    if (!view?.counting) return;
    let here = true;
    const again = () => {
      if (here) void qc.invalidateQueries({ queryKey: TODAY_KEY });
    };
    services.todayCounted().then(again, again);
    return () => {
      here = false;
    };
  }, [view, services, qc]);

  const dayEnd = view?.plan.dayEnd;
  useEffect(() => {
    const readAll = () => {
      for (const queryKey of TODAY_KEYS) void qc.invalidateQueries({ queryKey });
    };
    const onShow = () => {
      if (document.visibilityState === "visible") readAll();
    };
    // A window that stayed in view overnight is never hidden.
    const onFocus = () => {
      if (dayEnd !== undefined && Date.now() >= dayEnd) readAll();
    };
    document.addEventListener("visibilitychange", onShow);
    addEventListener("focus", onFocus);
    return () => {
      document.removeEventListener("visibilitychange", onShow);
      removeEventListener("focus", onFocus);
    };
  }, [qc, dayEnd]);

  return query;
}
