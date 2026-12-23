/** Today: the page the app opens on, with the day's lesson first. */
import { useQuery } from "@tanstack/react-query";
import { Fragment, type ReactNode } from "react";
import { NoticeLine, PageHead, useNativeMode, useNativeModeKnown } from "@app/ui";
import { useServices } from "../../services/context.js";
import type { TodayView } from "../../services/types.js";
import { NEW_TEXTS } from "../../texts050.js";
import { Coast } from "./Coast.js";
import { ContinueReading } from "./ContinueReading.js";
import { DoneCard } from "./DoneCard.js";
import { LessonPlate } from "./LessonPlate.js";
import { NothingToday } from "./NothingToday.js";
import { Optional } from "./Optional.js";
import { Bar } from "./PlateRows.js";
import { Postcard } from "./Postcard.js";
import { SetupCard } from "./SetupCard.js";
import { TodayNotes } from "./TodayNotes.js";
import { TodaySkeleton } from "./TodaySkeleton.js";
import { WeekMarks } from "./WeekMarks.js";
import { useTodayView } from "./useTodayView.js";
import "./today.css";

type CardName = "LessonPlate" | "DoneCard" | "NothingToday" | "SetupCard";
type SectionName = "TodayNotes" | CardName | "ContinueReading" | "Coast" | "Optional";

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
  if (anki) return ["TodayNotes", "ContinueReading", "Coast", "Optional"];
  const card = cardOf(view);
  const work: SectionName[] =
    first === "reading" ? ["ContinueReading", card] : [card, "ContinueReading"];
  return ["TodayNotes", ...work, "Coast", "Optional"];
}

export function Today() {
  const services = useServices();
  const today = useTodayView();
  const view = today.data ?? null;
  const native = useNativeMode();
  const anki = useNativeModeKnown() && !native;
  const first =
    useQuery({ queryKey: ["todayFirst"], queryFn: () => services.todayFirst() }).data ?? "lesson";
  // Without a list (words in Anki) the way you are on comes from the route.
  const route = useQuery({
    queryKey: ["route"],
    queryFn: () => services.route(),
    enabled: today.data === null,
  });
  const stop = view?.plan.stop ?? route.data?.state.place;

  const sections = sectionsOf(first, view, anki);
  const failed = today.isError && today.data === undefined;
  const lessonFirst = first === "lesson";
  // One filled button: the lesson's, else the book's.
  const lessonFilled = lessonFirst && (today.isPending || sections.includes("LessonPlate"));

  const card = (part: ReactNode): ReactNode => {
    if (failed)
      return (
        <NoticeLine
          tone="problem"
          action={{ label: "Try again", onAct: () => void today.refetch() }}
        >
          {NEW_TEXTS.todayFailed}
        </NoticeLine>
      );
    return today.isPending ? <TodaySkeleton /> : part;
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
    NothingToday: () => card(<NothingToday view={view} />),
    SetupCard: () => card(<SetupCard view={view} />),
    ContinueReading: () => <ContinueReading quiet={!anki && lessonFilled} />,
    Coast: () => <Coast view={view} />,
    Optional: () => <Optional view={view} />,
  };
  return (
    <div className="page td-page" data-look="0.5">
      <PageHead
        title="Today"
        // The app opens here: the first Tab is the link to the page's content.
        focusOnOpen={false}
        line={stop ? `On your way to ${stop}` : <Bar width="132px" />}
        action={<WeekMarks view={view} />}
      />
      {sections.map((name) => (
        <Fragment key={name}>{parts[name]()}</Fragment>
      ))}
    </div>
  );
}
