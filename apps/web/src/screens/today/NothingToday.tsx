/** A day with nothing to do: new words, the common words again, or the way to Practice. */
import { STARTER_LEVELS } from "@app/anki";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { useId } from "react";
import { Plate, RowLink } from "@app/ui";
import { errorText } from "../../services/errors.js";
import { useServices } from "../../services/context.js";
import { TODAY_KEY } from "../../todayQuery.js";
import { Tower } from "./Beam.js";
import { MoreWords } from "./MoreWords.js";

export function NothingToday() {
  const services = useServices();
  const id = useId();
  const again = useQuery({
    queryKey: ["commonWordsAgain"],
    queryFn: () => services.commonWordsAgain(),
    refetchOnMount: "always",
  });
  return (
    <section className="td-plate" aria-labelledby={id}>
      <Plate as="div">
        <div className="td-beam" aria-hidden="true">
          <Tower lit />
        </div>
        <h2 className="td-title" id={id}>
          No exercises today
        </h2>
        <div className="td-act">
          {again.data ? (
            <CommonWords />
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
function CommonWords() {
  const services = useServices();
  const qc = useQueryClient();
  const navigate = useNavigate();
  const add = useMutation({
    mutationFn: async () => {
      const profile = await services.languageProfile();
      await services.addStarterLevels({
        levels: Array.from({ length: STARTER_LEVELS }, (_, i) => i + 1),
        from: profile?.starterFrom ?? 1,
      });
      // The day's list was empty. A look of Today makes it anew; Start alone would keep it.
      await services.today();
    },
    onSuccess: async () => {
      await navigate({ to: "/lesson", search: { from: "today", next: "1" } });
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
        Start with the most common A1 words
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
