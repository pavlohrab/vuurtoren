/** Today: the page the app opens on, with the day's lesson first. */
import { useQuery } from "@tanstack/react-query";
import { Fragment, type ReactNode, useEffect } from "react";
import { NoticeLine, PageHead, useNativeMode, useNativeModeKnown } from "@app/ui";
import { useServices } from "../../services/context.js";
import type { TodayView } from "../../services/types.js";
import { writeLocal } from "../../storage/local.js";
import { NEW_TEXTS } from "../../texts050.js";
import { Coast } from "./Coast.js";
import { ContinueReading } from "./ContinueReading.js";
import { DoneCard } from "./DoneCard.js";
import { LessonPlate } from "./LessonPlate.js";
import { MoveWords } from "./MoveWords.js";
import { NothingToday } from "./NothingToday.js";
import { Optional } from "./Optional.js";
import { Bar } from "./PlateRows.js";
import { Postcard } from "./Postcard.js";
import { SetupCard } from "./SetupCard.js";
import { TodayNotes } from "./TodayNotes.js";
import { TodaySkeleton } from "./TodaySkeleton.js";
import { WeekMarks } from "./WeekMarks.js";
import { useEnterStarts } from "./useEnterStarts.js";
import { useFirstWeek } from "./useMoreToday.js";
import { NONE_KEY, useHadNoList } from "./useHadNoList.js";
import { useTodayView } from "./useTodayView.js";
import "./today.css";

type CardName = "LessonPlate" | "DoneCard" | "NothingToday" | "SetupCard";
type SectionName = "TodayNotes" | CardName | "ContinueReading" | "MoveWords" | "Coast" | "Optional";

function cardOf(view: TodayView | null): CardName {
  if (!view) return "SetupCard";
  // A list that is still made can be empty for now, which is not a day with nothing to do.
  if (view.next || view.counting) return "LessonPlate";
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
  const today = useTodayView();
  const view = today.view ?? null;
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
    !view && !today.failed && ((known && !native) || (hadNone && (today.loading || !known)));
  // Without a list (words in Anki, or a day that can't be read) the way comes from the route.
  const route = useQuery({
    queryKey: ["route"],
    queryFn: () => services.route(),
    enabled: today.view === null || today.failed,
  });
  useEnterStarts(anki);
  const stop = view?.plan.stop ?? route.data?.state.place;

  const sections = sectionsOf(today.first ?? "lesson", view, anki);
  const lessonFirst = today.first !== "reading";
  // One filled button: the lesson's, else the book's, also with words in Anki.
  const lessonFilled = lessonFirst && (today.loading || sections.includes("LessonPlate"));

  const card = (part: ReactNode): ReactNode => {
    if (today.failed)
      return (
        <NoticeLine tone="problem" action={{ label: "Try again", onAct: today.retry }}>
          {NEW_TEXTS.todayFailed}
        </NoticeLine>
      );
    return today.loading || today.first === null ? <TodaySkeleton /> : part;
  };
  const parts: Record<SectionName, () => ReactNode> = {
    TodayNotes: () => (
      <>
        <TodayNotes />
        <Postcard view={view} />
      </>
    ),
    LessonPlate: () => card(view && <LessonPlate view={view} quiet={!lessonFirst} />),
    DoneCard: () => card(view && <DoneCard view={view} />),
    NothingToday: () => card(<NothingToday />),
    SetupCard: () => card(<SetupCard view={view} />),
    ContinueReading: () => (
      <ContinueReading main={anki || !lessonFilled} waiting={!anki && today.first === null} />
    ),
    MoveWords: () => <MoveWords />,
    Coast: () => <Coast view={view} />,
    Optional: () => <Optional view={view} known={!today.loading} />,
  };
  return (
    <div className="page td-page" data-look="0.5">
      <PageHead
        title="Today"
        // The app opens here: the first Tab is the link to the page's content.
        focusOnOpen={false}
        // A bar says the line is coming; when nothing can tell it any more, the line stays out.
        line={stop ? `On your way to ${stop}` : route.isError ? undefined : <Bar width="132px" />}
        action={<WeekMarks view={today.view} />}
      />
      <div className="td-cols">
        <div>
          {sections.map((name) =>
            name === "Optional" ? null : <Fragment key={name}>{parts[name]()}</Fragment>,
          )}
        </div>
        <div>{parts.Optional()}</div>
      </div>
    </div>
  );
}
