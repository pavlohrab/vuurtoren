/** The goal of the level, the tiles, Sort new words and the saved words that wait. */
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { Meter, RowLink } from "@app/ui";
import { useServices } from "../../services/context.js";
import { useToSort } from "./wordPiles.js";
import { WordTiles } from "./WordTiles.js";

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
        <WordTiles anki={false} wide={false} read={false} />
        <ul className="k-list wp-rows" aria-hidden>
          <li />
        </ul>
      </>
    );
  return (
    <>
      <Goal to="/progress" />
      <WordTiles anki={false} wide={false} read />
      <ul className="k-list wp-rows">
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
  const sort = useSortLine();
  return (
    <>
      <Goal to="/words/map" />
      <Link to="/words/sort" search={sort.search} className="wh-go">
        <span>Sort new words</span> <b>{sort.line}</b> <ArrowRight size={16} aria-hidden />
      </Link>
    </>
  );
}

function Goal({ to }: { to: "/progress" | "/words/map" }) {
  const services = useServices();
  const goal = useQuery({ queryKey: ["words", "goal"], queryFn: () => services.wordsGoal() }).data;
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
      <Meter value={goal ? (100 * goal.have) / Math.max(1, goal.need) : 0} />
    </Link>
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
      {saved.waiting === 1
        ? "1 saved word waits to become a flashcard."
        : `${num.format(saved.waiting)} saved words wait to become flashcards.`}{" "}
      The words of your level come first, then the newest ones.
    </p>
  );
}
