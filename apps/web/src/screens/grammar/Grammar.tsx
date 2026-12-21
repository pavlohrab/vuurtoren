import { NO_LANGUAGE_SERVER_SAID } from "../../services/errors.js";
import { useBrowserAppState } from "../../platform/canAddTexts.js";
import { Link } from "@tanstack/react-router";
import { ChevronRight, Search } from "lucide-react";
import { useMemo, useState } from "react";
import {
  CEFR_LEVELS,
  type GrammarTopic,
  curriculum,
  grammarTopic,
  topicsByGroup,
} from "@app/content";
import { Button, Chip, Tabs } from "@app/ui";
import { PageHeader } from "../../shell/PageHeader.js";
import type { GrammarOverview } from "../../services/types.js";
import { FREQUENT } from "../../services/grammarLevels.js";
import { inline } from "../Markdown.js";
import {
  LEVEL_LABEL,
  LEVEL_LINE,
  topicCount,
  useFirstReady,
  useGrammarOverview,
  usePractisedTopics,
} from "./GrammarCommon.js";
import { plural } from "../../format.js";
import "./grammar.css";
import { readLocal, writeLocal } from "../../storage/local.js";

export { LEVEL_LABEL, MarkedSentence, topicCount } from "./GrammarCommon.js";
export { GrammarTopicPage, GrammarTopicRoute } from "./GrammarTopic.js";
import { practiceOffer } from "./GrammarTopic.js";

type View = "path" | "topic";
const VIEW_KEY = "vuurtoren.grammar.view";
const VIEWS = [
  { value: "path", label: "Learning path" },
  { value: "topic", label: "By topic" },
] as const;

function readView(): View {
  return readLocal(VIEW_KEY) === "topic" ? "topic" : "path";
}
function writeView(v: View) {
  writeLocal(VIEW_KEY, v);
}

/** Lower-case, accent- and Markdown-free text for search. */
const fold = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").replace(/[*_`]/g, "").toLowerCase();

/** True when the topic's title or summary contains every word of `query`. */
export function matchTopic(topic: GrammarTopic, query: string): boolean {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = fold(`${topic.title} ${topic.summary}`);
  return words.every((w) => hay.includes(w));
}

interface Shelf {
  id: string;
  title: string;
  code?: string;
  line?: string;
  topics: GrammarTopic[];
}

/**
 * The topics "Practise grammar" may open, best first: of the topics with their own exercises,
 * those seen in the learner's texts (most first), then the rest in learning-path order. Topics
 * found in nearly every sentence (FREQUENT) would always be the one seen most, so the count
 * passes over them.
 */
export function topicsToPractise(
  path: readonly GrammarTopic[],
  overview: GrammarOverview | undefined,
): GrammarTopic[] {
  const practisable = path.filter((t) => practiceOffer(t, false) === "practise");
  const hitsOf = (t: GrammarTopic) =>
    t.detects.every((d) => FREQUENT.has(d)) ? 0 : (topicCount(t, overview)?.hits ?? 0);
  const seen = practisable.filter((t) => hitsOf(t) > 0).sort((a, b) => hitsOf(b) - hitsOf(a));
  return [...seen, ...practisable.filter((t) => hitsOf(t) === 0)];
}

/** The topic "Practise grammar" opens when every topic is ready: the first of `topicsToPractise`. */
export function topicToPractise(
  path: readonly GrammarTopic[],
  overview: GrammarOverview | undefined,
): GrammarTopic | undefined {
  return topicsToPractise(path, overview)[0];
}

/** /grammar: the learning path (by level) or the topic shelves, with search. */
export function Grammar() {
  const overview = useGrammarOverview();
  const o = overview.data;
  const state = useBrowserAppState();
  const quiet = state === "alone" || state === "unknown";
  const [view, setView] = useState<View>(readView);
  const [query, setQuery] = useState("");

  const shelves = useMemo<Shelf[]>(() => {
    if (view === "topic") {
      return topicsByGroup().map((g) => ({ id: g.group, title: g.title, topics: g.topics }));
    }
    const path = curriculum();
    return CEFR_LEVELS.map((level) => ({
      id: level,
      code: level,
      title: LEVEL_LABEL[level],
      line: LEVEL_LINE[level],
      topics: path.filter((t) => t.level === level),
    })).filter((s) => s.topics.length > 0);
  }, [view]);
  const shown = shelves
    .map((s) => ({ ...s, topics: s.topics.filter((t) => matchTopic(t, query)) }))
    .filter((s) => s.topics.length > 0);
  const total = shown.reduce((n, s) => n + s.topics.length, 0);
  // Where the learner is on the path: the first topic ready for practice that they have not finished.
  const practisedIds = usePractisedTopics().data;
  const nextCandidates = useMemo(() => {
    if (!practisedIds) return undefined;
    const done = new Set(practisedIds);
    return curriculum().filter((t) => practiceOffer(t, false) === "practise" && !done.has(t.id));
  }, [practisedIds]);
  const nextId = useFirstReady(nextCandidates).data ?? undefined;
  // "Practise grammar": the best topic that is ready, once the hit counts are known.
  const overviewKnown = overview.isSuccess || overview.isError;
  const practiseCandidates = useMemo(
    () => (overviewKnown ? topicsToPractise(curriculum(), o) : undefined),
    [o, overviewKnown],
  );
  const practiseReady = useFirstReady(practiseCandidates);
  const practise = practiseReady.data ? grammarTopic(practiseReady.data) : undefined;

  return (
    <div className="page page--list grammar">
      <PageHeader
        title="Grammar"
        actions={
          !practiseReady.isSuccess ? (
            // Checking: an invisible button keeps the header's height.
            <span
              className="k-btn k-btn--secondary grammar-practice-wait"
              aria-hidden="true"
              style={{ visibility: "hidden" }}
            >
              Practice grammar
            </span>
          ) : practise ? (
            <Link
              to="/grammar/$topic/practice"
              params={{ topic: practise.id }}
              className="k-btn k-btn--secondary"
              title={practise.title}
            >
              Practice grammar
            </Link>
          ) : null
        }
      />
      {o && o.missing > 0 && !quiet ? (
        <p className="k-hint grammar-note" role="status">
          {plural(o.missing, "text")} could not be checked. {NO_LANGUAGE_SERVER_SAID}
        </p>
      ) : null}
      {o && o.texts === 0 && o.missing === 0 ? (
        <p className="k-hint grammar-note">Open one of your texts to see which topics it uses.</p>
      ) : null}

      <div className="grammar-tools">
        <Tabs
          aria-label="Show topics by"
          items={VIEWS}
          value={view}
          onValueChange={(v) => {
            const next = v === "topic" ? "topic" : "path";
            setView(next);
            writeView(next);
          }}
        />
        <label className="grammar-search">
          <Search size={16} aria-hidden className="grammar-search-icon" />
          <input
            className="k-input"
            type="search"
            aria-label="Search topics"
            placeholder="Search topics"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      </div>
      {query.trim() ? (
        <p className="k-hint grammar-count" role="status">
          {plural(total, "topic")}
        </p>
      ) : null}

      {shown.length === 0 ? (
        <div className="grammar-empty">
          <p>No topic matches “{query.trim()}”.</p>
          <Button variant="secondary" onClick={() => setQuery("")}>
            Clear search
          </Button>
        </div>
      ) : (
        shown.map((s) => (
          <section key={s.id} className="grammar-level" aria-labelledby={`shelf-${s.id}`}>
            <h2 id={`shelf-${s.id}`} className="grammar-level-title">
              {s.code ? <span className="grammar-level-code">{s.code}</span> : null} {s.title}
            </h2>
            {s.line ? <p className="grammar-level-line">{s.line}</p> : null}
            <ul className="grammar-list">
              {s.topics.map((t) => (
                <TopicRow
                  key={t.id}
                  topic={t}
                  overview={o}
                  numbered={view === "path"}
                  next={view === "path" && t.id === nextId}
                />
              ))}
            </ul>
          </section>
        ))
      )}
    </div>
  );
}

function TopicRow({
  topic: t,
  overview,
  numbered,
  next,
}: {
  topic: GrammarTopic;
  overview: GrammarOverview | undefined;
  numbered: boolean;
  next: boolean;
}) {
  const count = topicCount(t, overview);
  return (
    <li>
      <Link to="/grammar/$topic" params={{ topic: t.id }} className="grammar-row">
        {numbered && t.order ? (
          <span className="grammar-row-num" aria-hidden>
            {t.order}
          </span>
        ) : null}
        <span className="grammar-row-main">
          <span className="grammar-row-title">{t.title}</span>
          <span className="grammar-row-summary">{inline(t.summary)}</span>
        </span>
        <span className="grammar-row-meta">
          {count && count.hits > 0 ? (
            <span className="grammar-row-seen" title={`In ${plural(count.texts, "text")} of yours`}>
              seen {count.hits}× in your texts
            </span>
          ) : null}
          {next ? <Chip tone="accent">Next</Chip> : null}
          {numbered ? null : <Chip title={LEVEL_LABEL[t.level]}>{t.level}</Chip>}
        </span>
        <ChevronRight size={16} aria-hidden className="grammar-row-chevron" />
      </Link>
    </li>
  );
}
