/** Today: the page the app opens on, with the day's lesson first. */
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { Fragment, type ReactNode, useContext, useEffect, useState } from "react";
import {
  ComputerFrameContext,
  NoticeLine,
  PageSheet,
  useNativeMode,
  useNativeModeKnown,
} from "@app/ui";
import { useServices } from "../../services/context.js";
import type { TodayView } from "../../services/types.js";
import { writeLocal } from "../../storage/local.js";
import { previousHref } from "../../shell/viewTransition.js";
import { NEW_TEXTS } from "../../texts050.js";
import { GoalsDoneSheet } from "../route/GoalsDoneSheet.js";
import { Coast } from "./Coast.js";
import { ContinueReading } from "./ContinueReading.js";
import { DoneCard } from "./DoneCard.js";
import { LessonPlate } from "./LessonPlate.js";
import { MoveWords } from "./MoveWords.js";
import { NothingToday } from "./NothingToday.js";
import { LastUsed, Optional } from "./Optional.js";
import { Bar } from "./PlateRows.js";
import { SetupCard } from "./SetupCard.js";
import { playOf } from "./beamPlay.js";
import { useMinutesNotice } from "./notes.js";
import { LateNotes, TodayNotes, WeekCard, useLateNotes, useOneNote } from "./TodayNotes.js";
import { TodayCoast, TodayGoals } from "./TodayRoute.js";
import { TodaySkeleton, WeekWait } from "./TodaySkeleton.js";
import { WeekMarks } from "./WeekMarks.js";
import { useEnterStarts } from "./useEnterStarts.js";
import { useFirstWeek, useMoreToday } from "./useMoreToday.js";
import { NONE_KEY, useHadNoList } from "./useHadNoList.js";
import { useWeekPostcard } from "./usePostcard.js";
import { useRoute } from "./useRoute.js";
import { useStartAhead } from "./useStartAhead.js";
import { hasLesson, useTodayView } from "./useTodayView.js";
import { useWeatherToday } from "./useWeather.js";
import { WeatherNote } from "./WeatherNote.js";
import "./today.css";

type CardName = "LessonPlate" | "DoneCard" | "NothingToday" | "SetupCard";
type SectionName = "TodayNotes" | CardName | "ContinueReading" | "MoveWords" | "Coast" | "Optional";

function cardOf(view: TodayView | null): CardName {
  if (!view) return "SetupCard";
  if (hasLesson(view)) return "LessonPlate";
  return view.progress.total > 0 ? "DoneCard" : "NothingToday";
}

/** The parts under the head, in the order of the phone and of a screen reader. */
export function sectionsOf(
  first: "lesson" | "reading",
  view: TodayView | null,
  anki: boolean,
): SectionName[] {
  if (anki) return ["TodayNotes", "ContinueReading", "MoveWords", "Coast", "Optional"];
  const card = cardOf(view);
  const work: SectionName[] =
    first === "reading" ? ["ContinueReading", card] : [card, "ContinueReading"];
  return ["TodayNotes", ...work, "Coast", "Optional"];
}

export function Today() {
  const services = useServices();
  const desk = useContext(ComputerFrameContext);
  const { history } = useRouter();
  // The app opens here: then the first Tab is the link to the page's content.
  const [fromAnother] = useState(() => previousHref(history) !== undefined);
  const today = useTodayView();
  // Without a language profile there is no day yet, only the way back to setup.
  const unset =
    useQuery({
      queryKey: ["languageProfile"],
      queryFn: () => services.languageProfile(),
      staleTime: Infinity,
    }).data === null;
  const view = unset ? null : (today.view ?? null);
  const { weather, waiting, settled } = useWeatherToday(view !== null);
  const postcard = useWeekPostcard(!today.loading && !unset, unset, { weather, settled });
  // Asked on every kind of day, so that the first done day knows it already.
  useFirstWeek(view !== null);
  const native = useNativeMode();
  const known = useNativeModeKnown();
  // A list from today() says the words are here, whatever the count of them said.
  // After a day without a list, no lesson card stands here while this one is read.
  const hadNone = useHadNoList();
  // No list means words in Anki only when the mode says so: before the profile is there, today()
  // has none either, and that is not kept.
  useEffect(() => {
    if (today.view === null) {
      if (known) writeLocal(NONE_KEY, native ? null : "1");
    } else if (today.view !== undefined) writeLocal(NONE_KEY, null);
  }, [today.view, known, native]);
  const anki =
    !unset &&
    !view &&
    !today.failed &&
    ((known && !native) || (hadNone && (today.loading || !known)));
  // Without a list (words in Anki, or a day that can't be read) the way comes from the route.
  const route = useRoute();
  useEnterStarts(anki);
  // The card comes after the notes are known, so that no note pushes it down.
  const notesKnown = useMinutesNotice().isFetched && postcard.known;
  const stop = route.data?.state.place ?? view?.plan.stop;
  const stands = !today.loading && notesKnown && today.first !== null;
  const late = useLateNotes(stands);
  const note = useOneNote(postcard, desk);
  // On a computer no book stands under the line and then goes to the sheet, as with words in Anki,
  // and none is pushed down by the postcard over it.
  const bookWaits =
    today.first === null ||
    (desk && ((!view && !unset && !today.failed && !known) || !postcard.known));
  useStartAhead(view, stands);

  const sections = sectionsOf(today.first ?? "lesson", view, anki);
  // The card of a done day needs these: asked while the card itself still waits.
  useMoreToday(sections.includes("DoneCard"));
  const under = sections[1];
  const lessonFirst = today.first !== "reading";
  // One filled button: the lesson's, else the book's, also with words in Anki.
  const lessonFilled = lessonFirst && (today.loading || sections.includes("LessonPlate"));

  /** `wait`: the card may have to say that the lighthouse is lit again, from its first moment. */
  const card = (part: ReactNode, wait = false): ReactNode => {
    if (today.failed)
      return (
        <NoticeLine tone="problem" action={{ label: "Try again", onAct: today.retry }}>
          {NEW_TEXTS.todayFailed}
        </NoticeLine>
      );
    return today.loading || !notesKnown || today.first === null || (wait && waiting) ? (
      <TodaySkeleton />
    ) : (
      part
    );
  };
  // One lesson or text before the lamp comes on, as this page knew it last.
  const lastLayer = weather?.stage === 0 && !weather.lit;
  // After a lesson the beam lights in the weather as it is now.
  const lights = playOf(view) !== null;
  const parts: Record<SectionName, () => ReactNode> = {
    TodayNotes: () => <TodayNotes late={late} note={note} desk={desk} stands={stands} />,
    LessonPlate: () =>
      card(view && <LessonPlate view={view} quiet={!lessonFirst} />, lastLayer || lights),
    DoneCard: () => card(view && <DoneCard view={view} />, true),
    NothingToday: () => card(<NothingToday />),
    SetupCard: () => card(<SetupCard view={view} />),
    ContinueReading: () => (
      <ContinueReading main={anki || !lessonFilled} waiting={!anki && bookWaits} />
    ),
    MoveWords: () => <MoveWords />,
    Coast: () => <Coast />,
    Optional: () => <Optional view={view} known={!today.loading} desk={desk} />,
  };
  const lateNotes = <LateNotes late={late} />;
  // On a computer the notes and the first card stand on the sheet, and the coast beside them.
  const rest = desk ? sections.slice(2).filter((name) => name !== "Coast") : sections;
  return (
    <div className="page td-page" data-look="0.5">
      <PageSheet
        title="Today"
        focusOnOpen={fromAnother}
        // A bar says the line is coming; when nothing can tell it any more, the line stays out. The
        // sheet of a computer keeps its room.
        line={
          stop ? (
            `On your way to ${stop}`
          ) : !route.isError ? (
            <Bar width="132px" />
          ) : desk ? (
            "\u00a0"
          ) : undefined
        }
        action={today.loading ? <WeekWait /> : <WeekMarks view={today.view} />}
        next={
          <>
            {parts.TodayNotes()}
            {parts[under!]()}
          </>
        }
        aside={<TodayCoast />}
      >
        {desk ? <TodayGoals /> : null}
        <WeatherNote weather={weather} />
        <div className="td-cols">
          <div>
            {desk ? lateNotes : null}
            {desk ? <WeekCard note={note} /> : null}
            {rest.map((name) =>
              name === "Optional" ? null : (
                <Fragment key={name}>
                  {parts[name]()}
                  {name === under ? lateNotes : null}
                </Fragment>
              ),
            )}
            {desk ? <LastUsed /> : null}
          </div>
          <div>{parts.Optional()}</div>
        </div>
        <GoalsDoneSheet route={route.data} ready={stands && settled} />
      </PageSheet>
    </div>
  );
}
