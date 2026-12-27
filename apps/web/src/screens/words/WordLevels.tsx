/**
 * The levels and the texts, and the row Check your level. On a phone each is a fold at the end of
 * the list; in a menu of the computer they are open lists.
 */
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight, ChevronRight } from "lucide-react";
import { type FunctionComponent, type ReactNode, useId, useState } from "react";
import { RowLink } from "@app/ui";
import { readPracticeAgain } from "../../lastPractice.js";
import { useServices } from "../../services/context.js";
import { type LevelProgress, bandName, currentLevel, parseLevel } from "./levels.js";
import { useListName } from "./useListName.js";
import { OWN_LEVEL } from "./wordPiles.js";
import type { WordsPageProps } from "./WordsPage.js";
import { loadStarterIndex, useLevelProgress, useRarerWords } from "./levelData.js";
import "./wordLevels.css";

type Shape = WordsPageProps & {
  as: "folds" | "column";
};

const num = new Intl.NumberFormat("en");
/** At most this many texts stand under From texts. */
const TEXTS = 6;

const share = (n: number, of: number) => ({ width: `${(100 * n) / Math.max(1, of)}%` });

/** A part of the page: a fold that opens, or in a column a list under its heading. */
function Part({
  as,
  kind,
  title,
  line,
  act,
  startOpen = false,
  children,
}: {
  as: Shape["as"];
  kind: string;
  title: string;
  line: string;
  /** Beside the heading of a column. */
  act?: ReactNode;
  startOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(startOpen);
  const id = useId();
  return (
    <section className={`lv-part ${kind}`} aria-labelledby={`${id}h`}>
      {as === "column" ? (
        <div className="lv-head">
          <h2 id={`${id}h`} className="k-section-title">
            {title}
          </h2>
          {act}
        </div>
      ) : (
        <h2 id={`${id}h`} className="lv-h" aria-label={title}>
          <button
            type="button"
            className="lv-fold"
            aria-expanded={open}
            aria-controls={id}
            onClick={() => setOpen(!open)}
          >
            <ChevronRight size={16} aria-hidden />
            {title} <span className="lv-meta">{line}</span>
          </button>
        </h2>
      )}
      <div id={id} className="lv-body" hidden={as === "folds" && !open}>
        {children}
      </div>
    </section>
  );
}

/**
 * The level that the learner is working on, as the cards are asked for it. Before the levels are
 * read the cards find it themselves.
 */
export function useCardsSearch(): Record<string, string> {
  const progress = useLevelProgress().data;
  const current = progress ? currentLevel(progress) : null;
  return { pile: current ? `level:${current.level}` : OWN_LEVEL, check: "1" };
}

export const WordLevels: FunctionComponent<
  Shape & {
    /** Only the levels, where one of them is picked as a set of words to sort. */
    bandsOnly?: boolean;
  }
> = ({ params, setSearch, as, bandsOnly = false }) => {
  const index = useQuery({
    queryKey: ["starter-index"],
    queryFn: loadStarterIndex,
    staleTime: Infinity,
  }).data;
  const progress = useLevelProgress().data;
  const rarer = useRarerWords().data;
  const cards = useCardsSearch();
  const on = parseLevel(params.level, index);
  // The head of the fold keeps its place while the levels are read.
  const read = index && progress?.length ? progress : [];
  const anki = read.some((p) => p.fromAnki);
  const known = read.reduce((sum, p) => sum + p.known, 0);
  const most = Math.max(1, ...(rarer ?? []).map((g) => g.count));
  const link = (
    <Link to="/words/sort" search={cards} className="k-link k-link--sm">
      Check your level <ArrowRight size={14} aria-hidden />
    </Link>
  );
  return (
    <Part
      as={as}
      kind="lv-levels"
      title="Levels"
      line={read.length ? `${num.format(known)} known in all` : ""}
      // A filter from the address has its band in sight.
      startOpen={typeof on === "number"}
      act={bandsOnly ? undefined : link}
    >
      <ul className="lv-list">
        {read.map((p) => (
          <li key={p.level}>
            <Band
              p={p}
              name={bandName(index, p.level)}
              on={on === p.level}
              onTap={() => setSearch({ level: on === p.level ? undefined : String(p.level) })}
            />
          </li>
        ))}
      </ul>
      {!bandsOnly && index && rarer?.length ? (
        <>
          <h3 className="lv-sub">Rarer words</h3>
          <ul className="lv-list">
            {rarer.map((g) => (
              <li key={g.label} className="lv-band">
                <span className="lv-name">{g.label}</span>{" "}
                <span className="lv-bar" aria-hidden>
                  <i className="lv-anki" style={share(g.count, most)} />
                </span>{" "}
                <span className="lv-count">{num.format(g.count)}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {as === "column" && !bandsOnly ? (
        <button
          type="button"
          className="lv-text"
          aria-pressed={on === "other"}
          onClick={() => setSearch({ level: on === "other" ? undefined : "other" })}
        >
          Other words
        </button>
      ) : null}
      {anki ? (
        <p className="lv-legend">
          <span>
            <i className="lv-anki" aria-hidden /> from Anki
          </span>
          <span>
            <i className="lv-known" aria-hidden /> learned in Vuurtoren
          </span>
        </p>
      ) : null}
    </Part>
  );
};

function Band({
  p,
  name,
  on,
  onTap,
}: {
  p: LevelProgress;
  name: string;
  on: boolean;
  onTap: () => void;
}) {
  const [level, ...words] = name.split(" ");
  const fromAnki = p.fromAnki ?? 0;
  return (
    <button type="button" className="lv-band" aria-pressed={on} onClick={onTap}>
      <span className="lv-name">
        <b>{level}</b> {words.join(" ")}
      </span>{" "}
      <span className="lv-bar" aria-hidden>
        {fromAnki ? <i className="lv-anki" style={share(fromAnki, p.size)} /> : null}
        <i className="lv-known" style={share(p.known - fromAnki, p.size)} />
        <i className="lv-learning" style={share(p.learning, p.size)} />
      </span>{" "}
      <span className="lv-count">
        {num.format(p.known)} of {num.format(p.size)}
      </span>
    </button>
  );
}

/** The words of one text, of a unit of a course or of the last lesson. */
interface Source {
  source: string;
  title: string;
  lang?: string;
  fresh?: number;
}

/** The newest texts that have new words. In a menu the other texts and the last lesson follow. */
function useSources(params: WordsPageProps["params"], every: boolean): Source[] {
  const services = useServices();
  const texts = useQuery({ queryKey: ["texts"], queryFn: () => services.listTexts() }).data ?? [];
  const { source, sourceName } = useListName(params);
  const newest = texts
    .map((t) => ({ t, fresh: t.newTypes ?? 0 }))
    .sort((a, b) => b.t.createdAt - a.t.createdAt)
    .map(({ t, fresh }) => ({ source: `text:${t.id}`, title: t.title, lang: t.lang, fresh }));
  const some = newest.filter((t) => t.fresh > 0);
  if (!every) return some.slice(0, TEXTS);
  return [
    ...(readPracticeAgain().length || source?.kind === "practice-again"
      ? [{ source: "practice-again", title: "Last lesson" }]
      : []),
    ...(source?.kind === "unit" ? [{ source: params.source!, title: sourceName! }] : []),
    ...some,
    ...newest.filter((t) => !t.fresh),
  ];
}
export const useHasTexts = (params: WordsPageProps["params"]) =>
  useSources(params, true).length > 0;

/** Each one narrows the list to its words. */
export const WordTexts: FunctionComponent<Shape> = ({ params, setSearch, as }) => {
  const sources = useSources(params, as === "column");
  if (!sources.length) return null;
  return (
    <Part
      as={as}
      kind="lv-texts"
      title="From texts"
      line={sources.length === 1 ? "1 text" : `${sources.length} texts`}
    >
      <ul className="lv-list">
        {sources.map(({ source, title, lang, fresh }) => {
          const on = params.source === source;
          return (
            <li key={source}>
              <button
                type="button"
                className="lv-text"
                aria-pressed={on}
                onClick={() => setSearch({ source: on ? undefined : source })}
              >
                <span className="lv-title" dir="auto" lang={lang}>
                  {title}
                </span>{" "}
                <span className="lv-count">{fresh ? num.format(fresh) : null}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </Part>
  );
};

/** The row over the list. */
export const CheckLevel: FunctionComponent<WordsPageProps> = () => {
  const cards = useCardsSearch();
  return (
    <ul className="k-list lv-check">
      <li>
        <RowLink
          label="Check your level"
          line="Say which common words you know already, one by one."
          link={<Link to="/words/sort" search={cards} />}
        />
      </li>
    </ul>
  );
};
