/**
 * Words: the words a person has. The goal of the level, then what there is to do with them, then
 * the list and the levels. Until the whole page is built it shows at /words?next=1 only.
 */
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { starterLevelOf } from "@app/anki";
import { useState } from "react";
import { Meter, NoticeLine, PageHead, RowLink, useNativeMode, useNativeModeKnown } from "@app/ui";
import { currentDevice } from "../../platform/index.js";
import { useServices } from "../../services/context.js";
import { useStoppedSync } from "../../shell/DegradedIndicator.js";
import { useIsComputer } from "../../shell/isComputer.js";
import { useHadNoList } from "../today/useHadNoList.js";
import { currentLevel } from "./levels.js";
import { WordFilters } from "./WordFilters.js";
import { CheckLevel, WordLevels, WordTexts } from "./WordLevels.js";
import { WordList } from "./WordList.js";
import { WordMenu } from "./WordMenu.js";
import { useToSort } from "./wordPiles.js";
import type { WordsSearch } from "./Words.js";
import { WordsColumns } from "./WordsColumns.js";
import { useLevelProgress } from "./WordsRoom.js";
import { readColumns, type WordRow } from "./wordsList.js";
import { useChoosing, WordSelection } from "./WordSelection.js";
import "./wordsPage.css";

/** What the page gives each of its parts. */
export interface WordsPageProps {
  params: WordsSearch;
  setSearch: (patch: Partial<Record<keyof WordsSearch, string | undefined>>) => void;
  native: boolean;
}

/** At most this many words met while reading are counted ("100+"). */
const MET_CAP = 100;

const EMPTY =
  "You have no words yet. A word appears here when you tap it in a text or practice it in a lesson.";
const IN_ANKI = "You study your cards in Anki. Words you add go to your Anki deck.";
const ON_THE_COMPUTER =
  "Your words are in Anki on your computer. The words you saved on this phone are kept, and you see them again if you move your Anki words to Vuurtoren. On your computer, open Settings → Your words and press Move from Anki to Vuurtoren.";

const num = new Intl.NumberFormat("en");
const counted = (n: number, one: string, many: string) =>
  `${num.format(n)} ${n === 1 ? one : many}`;
/** Holds the height of a line that is still read. */
const HELD = "\u00a0";

export function WordsPage() {
  const services = useServices();
  const navigate = useNavigate();
  const params: WordsSearch = useSearch({ strict: false });
  const native = useNativeMode();
  const known = useNativeModeKnown();
  // Until the profile is read, the last visit says whether the rows are to be there.
  const hadNone = useHadNoList();
  const anki = known ? !native : hadNone;
  const stopped = useStoppedSync();
  const computer = useIsComputer(false);

  const [columns, setColumns] = useState(readColumns);
  const [selected, setSelected] = useState<ReadonlySet<string> | null>(null);
  const [rows, setRows] = useState<WordRow[]>([]);
  const choosing = useChoosing(rows, selected);
  const setSearch: WordsPageProps["setSearch"] = (patch) =>
    void navigate({
      to: "/words",
      search: { ...params, ...patch } as Record<string, string>,
      replace: true,
    });
  const parts: WordsPageProps = { params, setSearch, native };

  const none = useQuery({
    queryKey: ["words", "none"],
    queryFn: async () =>
      (await services.words({ limit: 1 })).length === 0 &&
      (await services.wordsToDecide({ limit: 1, countOnly: true })).length === 0,
  });
  // A phone without Anki of its own, beside a computer that has it: its own cards are kept.
  const keptHere = useQuery({
    queryKey: ["words", "kept-on-phone"],
    queryFn: async () =>
      (await services.ankiStatus()).state === "not-running" &&
      // The starter words are cards too, and no one saved them.
      (await services.nativeDecks()).some((d) => d.total > 0 && starterLevelOf(d.name) === null),
    enabled: known && !native && currentDevice().kind === "android",
  });

  if (none.data) return <NoWords stopped={stopped} />;

  return (
    <div className="page wp" data-look="0.5">
      <PageHead
        title="Words"
        line={known && !native ? (keptHere.data ? ON_THE_COMPUTER : IN_ANKI) : undefined}
      />
      <Stopped stopped={stopped} />
      <div className="wp-top">{anki ? null : <Work read={known} />}</div>
      <WordsColumns>
        <WordFilters {...parts} />
        <CheckLevel {...parts} />
        {/* A person has thousands of words, so on a phone the levels stand over them. */}
        {computer ? null : <WordLevels {...parts} as="folds" />}
        <WordMenu
          {...parts}
          rows={rows}
          columns={columns}
          onColumns={setColumns}
          chosenItems={selected ? choosing.items : null}
          onSelect={() => setSelected(new Set())}
          onSelectAll={() =>
            setSelected((now) => new Set([...(now ?? []), ...rows.map((r) => r.key)]))
          }
        />
        <WordList
          {...parts}
          columns={columns}
          selected={selected}
          onSelect={(key, on) =>
            setSelected((now) => {
              const next = new Set(now);
              if (on) next.add(key);
              else next.delete(key);
              return next;
            })
          }
          onOpen={(word) => setSearch({ word })}
          onRows={setRows}
        />
        {computer ? <WordLevels {...parts} as="folds" /> : null}
        <WordTexts {...parts} as="folds" />
        {selected ? (
          <WordSelection
            chosen={choosing.chosen}
            deck={choosing.deck}
            onDone={() => setSelected(null)}
          />
        ) : null}
      </WordsColumns>
    </div>
  );
}

type Stop = ReturnType<typeof useStoppedSync>;

function Stopped({ stopped }: { stopped: Stop }) {
  return stopped ? (
    <NoticeLine action={{ label: "Open Your devices", onAct: stopped.open }}>
      {stopped.message}
    </NoticeLine>
  ) : null;
}

/** The goal, Review, Sort new words and the saved words. `read` is false before the profile is. */
function Work({ read }: { read: boolean }) {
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
      <Goal />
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

function Goal() {
  const services = useServices();
  const goal = useQuery({ queryKey: ["words", "goal"], queryFn: () => services.wordsGoal() }).data;
  const met = useQuery({
    queryKey: ["words", "to-decide-count"],
    queryFn: async () => (await services.wordsToDecide({ limit: MET_CAP, countOnly: true })).length,
  }).data;
  return (
    <Link to="/progress" className="wp-goal">
      <span className="wp-goal-line">
        <span className="wp-goal-name">{goal?.label ?? HELD}</span>{" "}
        {goal ? (
          <b>
            {num.format(goal.have)} of {num.format(goal.need)}
          </b>
        ) : null}
      </span>{" "}
      <Meter value={goal ? (100 * goal.have) / Math.max(1, goal.need) : 0} />{" "}
      {met === 0 ? null : (
        <span className="wp-meta">
          {met === undefined
            ? HELD
            : `${met >= MET_CAP ? `${MET_CAP}+` : num.format(met)} met while reading`}
        </span>
      )}
    </Link>
  );
}

function ReviewRow() {
  const services = useServices();
  const now = useQuery({
    queryKey: ["review", "overview"],
    queryFn: () => services.reviewOverview(),
  }).data;
  let line = HELD;
  if (now) {
    const cards = now.due + (now.waiting ?? 0);
    line =
      [
        cards ? counted(cards, "card", "cards") : null,
        now.fresh ? counted(now.fresh, "new word", "new words") : null,
      ]
        .filter(Boolean)
        .join(" and ") || "No cards are due now.";
  }
  return (
    <RowLink label="Review" line={line} link={<Link to="/review" search={{ from: "words" }} />} />
  );
}

function SortRow() {
  const sort = useToSort();
  const line = !sort
    ? HELD
    : sort.count
      ? `${counted(sort.count, "new word", "new words")} to sort`
      : "All new words are sorted.";
  return (
    <RowLink
      label="Sort new words"
      line={line}
      link={<Link to="/words/all" search={{ layout: "cards" }} />}
    />
  );
}

function Waiting() {
  const services = useServices();
  const saved = useQuery({
    queryKey: ["words", "saved-waiting"],
    queryFn: () => services.savedWaiting(),
  }).data;
  if (!saved?.waiting) return null;
  return (
    <p className="wp-meta wp-waiting">
      {counted(saved.waiting, "saved word waits", "saved words wait")} for a lesson. Your lessons
      take {num.format(saved.aDay)} a day, the newest first.
    </p>
  );
}

/** The page of a person without words: one sentence and one button. */
function NoWords({ stopped }: { stopped: Stop }) {
  const progress = useLevelProgress();
  const level = progress.data ? currentLevel(progress.data) : null;
  return (
    <div className="page wp wp-none" data-look="0.5">
      <PageHead title="Words" />
      <Stopped stopped={stopped} />
      <p className="wp-lone">{EMPTY}</p>
      <Link
        to="/words/all"
        search={level ? { layout: "cards", level: String(level.level) } : { layout: "cards" }}
        className="k-btn k-btn--primary"
      >
        Check your level
      </Link>
    </div>
  );
}
