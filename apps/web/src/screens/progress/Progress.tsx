/** Progress: the way to the next level, then what the learner did and knows. */
import { useQuery } from "@tanstack/react-query";
import { ArrowLeft } from "lucide-react";
import { PageHead, Skeleton, useNativeMode, useNativeModeKnown } from "@app/ui";
import { useServices } from "../../services/context.js";
import { useIsComputer } from "../../shell/isComputer.js";
import { UpLink } from "../../shell/UpLink.js";
import { useHadNoList } from "../today/useHadNoList.js";
import { AddedChart, WeekCharts } from "./Charts.js";
import { CountedDays } from "./CountedDays.js";
import { GrammarBoard } from "./GrammarBoard.js";
import { ProgressPlate } from "./ProgressPlate.js";
import { ReadingShelf } from "./ReadingShelf.js";
import { WordSkills } from "./WordSkills.js";
import "./progress.css";

/**
 * The first day: no card known, no answer and no page read. Unknown, it reads as any other day,
 * so no section waits for it. The weeks are the ones the charts ask.
 */
function useFirstDay() {
  const services = useServices();
  const learner = useQuery({ queryKey: ["learner"], queryFn: () => services.learnerSummary() });
  const weeks = useQuery({
    queryKey: ["activity", "weeks"],
    queryFn: () => services.activityWeeks(),
    staleTime: 60_000,
  });
  const firstDay =
    learner.data?.known === 0 &&
    weeks.data?.every((w) => w.reviews + w.exercises + w.pages === 0) === true;
  return { firstDay, learner, weeksPending: weeks.isPending };
}

export function Progress() {
  const computer = useIsComputer(false);
  const native = useNativeMode();
  const nativeKnown = useNativeModeKnown();
  const { firstDay, learner, weeksPending } = useFirstDay();
  // Until the mode is known their room is kept, unless the last visit found the words in Anki.
  const hadNone = useHadNoList();
  return (
    <div className="page progress" data-look="0.5">
      <PageHead
        title="Progress"
        back={
          computer ? undefined : (
            <UpLink to="/">
              <ArrowLeft size={16} aria-hidden /> Today
            </UpLink>
          )
        }
      />
      {/* In the order of a phone and of a screen reader; a computer has two columns. */}
      <div className="progress-cols">
        <div className="progress-col">
          <ProgressPlate />
          {/* With words in Anki there is neither (197). */}
          {!nativeKnown ? (
            hadNone ? null : (
              <div className="progress-room" aria-hidden="true" />
            )
          ) : native ? (
            <>
              <WordSkills />
              <div className="progress-added">
                {learner.isPending || (learner.data?.known === 0 && weeksPending) ? (
                  <Skeleton style={{ height: 145 }} />
                ) : (
                  <AddedChart
                    firstDay={firstDay}
                    known={learner.data?.known ?? 0}
                    learner={
                      learner.isError && !learner.data
                        ? { error: learner.error, retry: () => void learner.refetch() }
                        : undefined
                    }
                  />
                )}
              </div>
            </>
          ) : null}
        </div>
        <div className="progress-col">
          <CountedDays />
          <WeekCharts firstDay={firstDay} native={nativeKnown && native} wait={learner.isPending} />
          <GrammarBoard />
          {firstDay ? null : <ReadingShelf />}
        </div>
      </div>
    </div>
  );
}
