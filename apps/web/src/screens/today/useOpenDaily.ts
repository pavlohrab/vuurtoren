import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useSyncExternalStore } from "react";
import { useToast } from "@app/ui";
import { localDate } from "../../services/activity.js";
import { useServices } from "../../services/context.js";
import { errorText } from "../../services/errors.js";

/** Open a daily item: it joins Your texts on the Daily shelf (once) and the reader opens it. */
export function useOpenDaily() {
  const services = useServices();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ date, slug }: { date: string; slug: string }) => services.openNews(date, slug),
    onSuccess: async (textId) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["texts"] }),
        qc.invalidateQueries({ queryKey: ["news"] }),
      ]);
      void navigate({ to: "/read/$textId", params: { textId } });
    },
    onError: (e) => toast("Could not open it", errorText(e)),
  });
}

// The clock as a store: read at each draw, and checked every minute and when the page shows
// again, so a page left open past midnight dates the same day.
const subscribeClock = (onChange: () => void) => {
  const timer = setInterval(onChange, 60_000);
  document.addEventListener("visibilitychange", onChange);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onChange);
  };
};
const todayNow = () => localDate(Date.now());

/** Today's local date, "YYYY-MM-DD". */
export function useLocalDay(): string {
  return useSyncExternalStore(subscribeClock, todayNow);
}
