/** The small line that asks again about the common words, on a day without words. */
import { STARTER_LEVELS, starterBand } from "@app/anki";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { errorText } from "../../services/errors.js";
import { useServices } from "../../services/context.js";
import { hasWords } from "../../services/todayFacts.js";
import type { TodayView } from "../../services/types.js";
import { TODAY_KEY } from "../../todayQuery.js";
import { learnNewWords } from "../learnNewWords.js";

/** Null when there is nothing to ask. */
export function useCommonWordsAgain(enabled = true) {
  const services = useServices();
  return useQuery({
    queryKey: ["commonWordsAgain"],
    // With the level the words are added from, which names them. The day's plan can be further on.
    queryFn: async () =>
      (await services.commonWordsAgain())
        ? { from: (await services.languageProfile())?.starterFrom ?? 1 }
        : null,
    refetchOnMount: "always",
    enabled,
  });
}

/** On the card of a day whose list has only grammar. */
export function CommonWordsLine({ view }: { view: TodayView }) {
  const none = !hasWords(view.plan);
  const again = useCommonWordsAgain(none);
  return none && again.data ? <CommonWords from={again.data.from} listed /> : null;
}

/**
 * Adds the common words, as the first setup does, and opens their lesson. `listed`: the day has a
 * list without words. It stays as it is, and the lesson is that of more words.
 */
export function CommonWords({ from, listed = false }: { from: number; listed?: boolean }) {
  const services = useServices();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const add = useMutation({
    mutationFn: async () => {
      await services.addStarterLevels({
        levels: Array.from({ length: STARTER_LEVELS }, (_, i) => i + 1),
        from,
      });
      // The day's list was empty. A look of Today makes it anew; Start alone would keep it.
      // The words are added also when this read fails: then Today reads again and makes the list.
      return services.today().then(
        () => true,
        () => false,
      );
    },
    onSuccess: async (read) => {
      if (read)
        await navigate(
          listed ? learnNewWords("today") : { to: "/lesson", search: { from: "today", next: "1" } },
        );
      for (const queryKey of [TODAY_KEY, ["review"], ["words"], ["learner"], ["home"]])
        void qc.invalidateQueries({ queryKey });
    },
  });
  return (
    <>
      <button
        type="button"
        className="k-link k-link--sm td-common"
        disabled={add.isPending || add.isSuccess}
        aria-busy={add.isPending || undefined}
        onClick={() => add.mutate()}
      >
        {add.isPending ? <span className="k-spinner" aria-hidden="true" /> : null}
        Start with the most common {starterBand(from)} words
        {add.isPending ? null : <ArrowRight size={14} aria-hidden />}
      </button>
      {add.isError ? (
        <p role="alert" className="td-hint">
          Could not change the words. {errorText(add.error)}
        </p>
      ) : null}
    </>
  );
}
