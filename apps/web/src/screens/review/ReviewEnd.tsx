/** Review without a card: the page when nothing is due, and the end after the last card. */
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronLeft } from "lucide-react";
import { studyDayStart } from "@app/core";
import { Button, PageHead } from "@app/ui";
import { plural } from "../../format.js";
import { useServices } from "../../services/context.js";
import { NEW_TEXTS } from "../../texts050.js";

/** Where the × and the end go: back to Today, else to Words. */
export function reviewHome(from: string | undefined) {
  return from === "today"
    ? ({ to: "/", label: "Back to Today", short: "Today" } as const)
    : ({ to: "/words", label: "Back to Words", short: "Words" } as const);
}

/** When the next card comes, said from `now`; nothing when none is to come. */
export function dueLine(at: number | null, now: number): string | null {
  if (at === null || at <= now) return null;
  // Whole study days apart: a day of 23 or 25 hours rounds to one.
  const days = Math.round((studyDayStart(at) - studyDayStart(now)) / 86_400_000);
  if (days === 0) {
    const time = new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    return `The next one is due at ${time}.`;
  }
  // A card of 2:00 on Friday belongs to Thursday's study day.
  const day = new Date(studyDayStart(at));
  return NEW_TEXTS.nextDueOn(
    days < 7
      ? day.toLocaleDateString("en-GB", { weekday: "long" })
      : day.toLocaleDateString("en-GB", { day: "numeric", month: "long" }),
  );
}

interface Ways {
  from: string | undefined;
  /** Changes with every reading of the queue, so the due words are asked again. */
  readAt: number;
  onDue: (ids: number[]) => void;
  onNew: () => void;
  onLearning: () => void;
}

/**
 * The way back, then more cards: words that are due after Today's list, and only when none is left
 * new words. The page does not wait for the question.
 */
function Actions({ from, readAt, onDue, onNew, onLearning }: Ways) {
  const services = useServices();
  const due = useQuery({
    queryKey: ["review", "moreDue", readAt],
    queryFn: () => services.moreDueCards(),
    gcTime: 0,
    retry: false,
  });
  const home = reviewHome(from);
  const search = (more: "new" | "learning" | "due") => ({ more, ...(from ? { from } : {}) });
  const ids = due.data ?? [];
  return (
    <div className="review-end-actions">
      <Link to={home.to} className="k-btn k-btn--primary k-btn--lg">
        {home.label}
      </Link>
      {ids.length > 0 ? (
        <>
          <Link
            to="/review"
            search={search("due")}
            className="k-btn k-btn--secondary k-btn--lg"
            onClick={() => onDue(ids)}
          >
            {NEW_TEXTS.moreDue(ids.length)}
          </Link>
          <p className="review-end-hint">{NEW_TEXTS.moreDueHint}</p>
        </>
      ) : due.isPending ? null : (
        <Link
          to="/review"
          search={search("new")}
          className="k-btn k-btn--secondary k-btn--lg"
          onClick={onNew}
        >
          Continue with new words
        </Link>
      )}
      <Link
        to="/review"
        search={search("learning")}
        className="k-btn k-btn--secondary k-btn--lg"
        onClick={onLearning}
      >
        Continue with learning words
      </Link>
    </div>
  );
}

/** Nothing due: a page of its own, with the app around it. */
export function EmptyReview({
  nextDue,
  onUndo,
  ...ways
}: Ways & { nextDue: number | null; onUndo: (() => void) | undefined }) {
  const home = reviewHome(ways.from);
  const next = dueLine(nextDue, ways.readAt);
  return (
    <div className="page review-none" data-look="0.5">
      <PageHead
        title="Review"
        back={
          <Link to={home.to}>
            <ChevronLeft size={14} aria-hidden /> {home.short}
          </Link>
        }
        action={
          onUndo ? (
            <Button variant="ghost" onClick={onUndo}>
              Undo
            </Button>
          ) : undefined
        }
      />
      <p className="review-none-line">No cards are due now.{next ? ` ${next}` : ""}</p>
      <Actions {...ways} />
    </div>
  );
}

/** After the last card. */
export function ReviewEnd({
  answers,
  waiting,
  ...ways
}: Ways & { answers: number; waiting: number }) {
  return (
    <section className="review-end" aria-labelledby="review-end-title">
      <h1 id="review-end-title" className="review-end-title">
        {waiting > 0 ? "Almost done" : "Done for today"}
      </h1>
      <p className="review-end-lede">
        {answers ? `${plural(answers, "answer")} this session. ` : null}
        {waiting > 0
          ? `${plural(waiting, "card")} you missed ${waiting === 1 ? "comes" : "come"} back in a few minutes.`
          : "More cards are optional."}
      </p>
      <Actions {...ways} />
    </section>
  );
}
