/** A day with nothing to do: new words, the common words again, or the way to Practice. */
import { STARTER_LEVELS, starterBand } from "@app/anki";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { useId } from "react";
import { Plate, RowLink } from "@app/ui";
import { errorText } from "../../services/errors.js";
import { useServices } from "../../services/context.js";
import { TODAY_KEY } from "../../todayQuery.js";
import { Lighthouse } from "./Lighthouse.js";
import { MoreWords } from "./MoreWords.js";
import { NextLevel } from "./NextLevel.js";
import { useWeather } from "./useWeather.js";

export function NothingToday() {
  const services = useServices();
  const id = useId();
  const { weather } = useWeather(true);
  const again = useQuery({
    queryKey: ["commonWordsAgain"],
    // With the level the words are added from, which names them. The day's plan can be further on.
    queryFn: async () =>
      (await services.commonWordsAgain())
        ? { from: (await services.languageProfile())?.starterFrom ?? 1 }
        : null,
    refetchOnMount: "always",
  });
  return (
    <section className="td-plate" aria-labelledby={id}>
      <Plate as="div">
        <div className="td-beam" aria-hidden="true">
          <Lighthouse weather={weather} lit />
        </div>
        <h2 className="td-title" id={id}>
          No exercises today
        </h2>
        <NextLevel />
        <div className="td-act">
          {again.data ? (
            <CommonWords from={again.data.from} />
          ) : (
            <MoreWords
              finished={false}
              waiting={again.isPending}
              last={
                <ul className="k-list td-on">
                  <li>
                    <RowLink label="Practice" link={<Link to="/practice" />} />
                  </li>
                </ul>
              }
            />
          )}
        </div>
      </Plate>
    </section>
  );
}

/** Adds the common words, as the first setup does, and opens their lesson. */
function CommonWords({ from }: { from: number }) {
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
      if (read) await navigate({ to: "/lesson", search: { from: "today", next: "1" } });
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
