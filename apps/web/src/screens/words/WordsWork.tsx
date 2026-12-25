/** The goal of the level, Review, Sort new words and the saved words that wait. */
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { Meter, RowLink } from "@app/ui";
import { useServices } from "../../services/context.js";
import { useToSort } from "./wordPiles.js";

/** At most this many words met while reading are counted ("100+"). */
const MET_CAP = 100;
const num = new Intl.NumberFormat("en");
const counted = (n: number, one: string, many: string) =>
  `${num.format(n)} ${n === 1 ? one : many}`;
/** Holds the height of a line that is still read. */
const HELD = "\u00a0";

/** On a phone, over the list. `read` is false before the profile is. */
export function Work({ read }: { read: boolean }) {
  if (!read)
    return (
      <>
        <div className="wp-goal" aria-hidden />
        <ul className="k-list wp-rows" aria-hidden>
          <li />
          <li />
        </ul>
      </>
    );
  return (
    <>
      <Goal to="/progress" met />
      <ul className="k-list wp-rows">
        <li>
          <ReviewRow />
        </li>
        <li>
          <SortRow />
        </li>
      </ul>
      <Waiting />
    </>
  );
}

/** On a computer, beside the title. The room is there before the profile is read. */
export function HeadWork({ read }: { read: boolean }) {
  return <div className="wh">{read ? <HeadParts /> : null}</div>;
}

function HeadParts() {
  const review = useReviewLine();
  const sort = useSortLine();
  return (
    <>
      <Goal to="/words/map" />
      <Link to="/review" search={{ from: "words" }} className="wh-go">
        <span>Review</span> <b>{review}</b> <ArrowRight size={16} aria-hidden />
      </Link>
      <Link to="/words/sort" search={sort.search} className="wh-go">
        <span>Sort new words</span> <b>{sort.line}</b> <ArrowRight size={16} aria-hidden />
      </Link>
    </>
  );
}

function Goal({ to, met: withMet = false }: { to: "/progress" | "/words/map"; met?: boolean }) {
  const services = useServices();
  const goal = useQuery({ queryKey: ["words", "goal"], queryFn: () => services.wordsGoal() }).data;
  const met = useQuery({
    queryKey: ["words", "to-decide-count"],
    queryFn: async () => (await services.wordsToDecide({ limit: MET_CAP, countOnly: true })).length,
    enabled: withMet,
  }).data;
  return (
    <Link to={to} className="wp-goal">
      <span className="wp-goal-line">
        <span className="wp-goal-name">{goal?.label ?? HELD}</span>{" "}
        {goal ? (
          <b>
            {num.format(goal.have)} <span>of {num.format(goal.need)}</span>
          </b>
        ) : null}
      </span>{" "}
      <Meter value={goal ? (100 * goal.have) / Math.max(1, goal.need) : 0} />{" "}
      {!withMet || met === 0 ? null : (
        <span className="wp-meta">
          {met === undefined
            ? HELD
            : `${met >= MET_CAP ? `${MET_CAP}+` : num.format(met)} met while reading`}
        </span>
      )}
    </Link>
  );
}

function useReviewLine(): string {
  const services = useServices();
  const now = useQuery({
    queryKey: ["review", "overview"],
    queryFn: () => services.reviewOverview(),
  }).data;
  if (!now) return HELD;
  const cards = now.due + (now.waiting ?? 0);
  return (
    [
      cards ? counted(cards, "card", "cards") : null,
      now.fresh ? counted(now.fresh, "new word", "new words") : null,
    ]
      .filter(Boolean)
      .join(" and ") || "No cards are due now."
  );
}

function ReviewRow() {
  return (
    <RowLink
      label="Review"
      line={useReviewLine()}
      link={<Link to="/review" search={{ from: "words" }} />}
    />
  );
}

function useSortLine() {
  const sort = useToSort();
  return {
    line: !sort
      ? HELD
      : sort.count
        ? `${counted(sort.count, "new word", "new words")} to sort`
        : "All new words are sorted.",
    search: sort ? { pile: sort.pile } : {},
  };
}

function SortRow() {
  const { line, search } = useSortLine();
  return (
    <RowLink label="Sort new words" line={line} link={<Link to="/words/sort" search={search} />} />
  );
}

export function Waiting() {
  const services = useServices();
  const saved = useQuery({
    queryKey: ["words", "saved-waiting"],
    queryFn: () => services.savedWaiting(),
  }).data;
  if (!saved?.waiting) return null;
  return (
    <p className="wp-meta wp-waiting">
      {counted(saved.waiting, "saved word waits", "saved words wait")} for a lesson. Your lessons
      take {num.format(saved.aDay)} a day. The words of your level come first, then the newest ones.
    </p>
  );
}
