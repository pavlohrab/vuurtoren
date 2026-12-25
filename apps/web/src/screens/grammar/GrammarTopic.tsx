import { useBrowserAppState } from "../../platform/canAddTexts.js";
import { useContext, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, Check, X } from "lucide-react";
import { type GrammarTopic, curriculum, grammarTopic } from "@app/content";
import {
  ComputerFrameContext,
  EmptyState,
  PageSheet,
  RowLink,
  SectionHead,
  Skeleton,
} from "@app/ui";
import { WriteStoryLink, useAIReady } from "../StoryForm.js";
import { useServices } from "../../services/context.js";
import { rememberPart } from "../../services/todayFacts.js";
import type { TopicExamples } from "../../services/types.js";
import { usePageHeader } from "../../shell/ShellContext.js";
import { Markdown, inline } from "../Markdown.js";
import {
  MarkedSentence,
  topicCount,
  topicLine,
  topicName,
  topicState,
  frequent,
  useGrammarScores,
  PracticeNotReady,
  practiceOffer,
  useGrammarOverview,
  useTopicReady,
} from "./GrammarCommon.js";
import { plural } from "../../format.js";
import { ErrorNotice } from "../../shell/ErrorNotice.js";
import { readerReturnFor } from "../reader/readerReturn.js";
import { practiceReturnFor } from "../practiceReturn.js";
import { sheetExample } from "./topicExample.js";
import { TopicNext } from "./TopicNext.js";
import "./grammar.css";
import "./topicComputer.css";
import { UpLink } from "../../shell/UpLink.js";

/** The Explanation before and after its `### Pattern` subsection (shown as a box instead). */
function aroundPattern(md: string): [string, string] {
  const [before = "", after = ""] = md.split(/^### Pattern[^\n]*\n[\s\S]*?(?=^### |(?![\s\S]))/m);
  return [before.trim(), after.trim()];
}

/**
 * One "Common mistakes" bullet as a ✗/✓ pair: the mistake is everything up to the first
 * sentence end (outside or right after an italic example), the fix is the rest. A bullet with
 * a single sentence has no fix part.
 */
export function splitMistake(line: string): { wrong: string; right: string } {
  const word = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);
  let italic = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    // An underscore opens emphasis at a word start and closes it at a word end (not snake_case).
    if (c === "_" && !(word(line[i - 1]) && word(line[i + 1]))) italic = !italic;
    if (!".?!…".includes(c)) continue;
    let j = i + 1;
    if (italic && line[j] === "_") {
      italic = false;
      j++;
    }
    if (italic || !/\s/.test(line[j] ?? "")) continue;
    const right = line.slice(j).trim();
    if (right) return { wrong: line.slice(0, j).trim(), right };
  }
  return { wrong: line.trim(), right: "" };
}

/** Bullets of a Markdown list (continuation lines joined). */
function bullets(md: string): string[] {
  const out: string[] = [];
  for (const raw of md.split("\n")) {
    const l = raw.trim();
    if (!l) continue;
    if (/^[-*]\s+/.test(l)) out.push(l.replace(/^[-*]\s+/, ""));
    else if (out.length) out[out.length - 1] += ` ${l}`;
  }
  return out;
}

/** Route component for /grammar/$topic. */
export function GrammarTopicRoute() {
  const { topic } = useParams({ from: "/grammar/$topic" });
  return <GrammarTopicPage key={topic} topicId={topic} />;
}

/**
 * One topic: explanation, pattern, examples (yours, then Tatoeba), mistakes, related topics,
 * its sources (e-ANS, Taaladvies), the path.
 */
export function GrammarTopicPage({ topicId }: { topicId: string }) {
  const services = useServices();
  const topic = grammarTopic(topicId);
  usePageHeader(topic?.title ?? "Grammar");
  useEffect(() => rememberPart({ kind: "grammar", topic: topicId }), [topicId]);
  const examples = useQuery({
    queryKey: ["grammar", "examples", topicId],
    queryFn: () => services.grammarExamples(topic?.detects ?? [], { limit: 8 }),
    enabled: !!topic && topic.detects.length > 0,
    staleTime: 60_000,
  });
  const overview = useGrammarOverview();
  const scoresRead = useGrammarScores();
  const scores = scoresRead.data;
  const computer = useContext(ComputerFrameContext);
  const aiReady = useAIReady();
  const offer = topic ? practiceOffer(topic, aiReady) : null;
  // Practice only when the session would have its five exercises (the AI offer is unchanged).
  const ready = useTopicReady(offer === "practise" ? topic : undefined);

  if (!topic) {
    return (
      <div className="page page--narrow" data-look="0.5">
        <PageSheet title="Grammar">
          <EmptyState
            title="This topic was not found"
            description="It may have been renamed."
            action={
              <Link to="/grammar" className="k-btn k-btn--primary">
                All grammar topics
              </Link>
            }
          />
        </PageSheet>
      </div>
    );
  }
  const section = (id: string) => topic.sections.find((s) => s.id === id);
  const [before, after] = aroundPattern(section("explanation")?.markdown ?? "");
  // The pattern comes last on a phone, and where the text has it on a computer.
  const parts = computer ? [before, after] : [[before, after].filter(Boolean).join("\n\n"), ""];
  const mistakes = bullets(section("common-mistakes")?.markdown ?? "").map(splitMistake);
  const count = topicCount(topic, overview.data);
  const seen =
    count && count.hits > 0 && !frequent(topic)
      ? `Seen ${plural(count.hits, "time")} in ${plural(count.texts, "text")} of yours`
      : "";
  // The one on a computer's sheet is not in the list again.
  const onSheet = computer ? sheetExample(topic)?.at : undefined;
  const listed = topic.examples.filter((_, i) => i !== onSheet);
  const related = topic.related.map((id) => grammarTopic(id)).filter((t): t is GrammarTopic => !!t);
  // Opened from the reader: its back link returns to the text.
  const fromReader = readerReturnFor(topic.id);
  // Opened from a lesson: its back link returns to the lesson, at the same exercise.
  const fromPractice = fromReader ? null : practiceReturnFor(topic.id);
  const path = curriculum();
  const at = path.findIndex((t) => t.id === topic.id);
  const prev = at > 0 ? path[at - 1] : undefined;
  const next = at >= 0 ? path[at + 1] : undefined;

  const back = fromReader ? (
    <UpLink to="/read/$textId" params={{ textId: fromReader.textId }}>
      <ArrowLeft size={16} aria-hidden /> Back to the text
    </UpLink>
  ) : fromPractice ? (
    <UpLink to={fromPractice.to} search={fromPractice.search as never}>
      <ArrowLeft size={16} aria-hidden /> Back to Practice
    </UpLink>
  ) : (
    <UpLink to="/grammar">
      <ArrowLeft size={16} aria-hidden /> Grammar
    </UpLink>
  );
  const explained = (
    <>
      <p className="grammar-summary">{inline(topic.summary)}</p>

      {before || topic.pattern.length ? (
        <section className="grammar-section grammar-prose" aria-labelledby="g-explanation">
          <h2 id="g-explanation" className="sr-only">
            Explanation
          </h2>
          <Markdown source={parts[0]!} />
          {topic.pattern.length ? <PatternBox lines={topic.pattern} /> : null}
          {parts[1] ? <Markdown source={parts[1]} /> : null}
        </section>
      ) : null}
    </>
  );
  const more = (
    <>
      {listed.length ? (
        <section className="grammar-section" aria-labelledby="g-examples">
          <SectionHead id="g-examples" title="Examples" />
          <ul className="grammar-examples">
            {listed.map((ex, i) => (
              <li key={i}>
                <span className="grammar-example-nl" lang="nl">
                  {inline(ex.nl)}
                </span>
                <span className="grammar-example-en">{ex.en}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {topic.detects.length ? (
        <TopicExamplesSection
          loading={examples.isPending}
          error={examples.isError ? examples.error : null}
          data={examples.data}
          onRetry={() => void examples.refetch()}
        />
      ) : null}

      {mistakes.length ? (
        <section className="grammar-section" aria-labelledby="g-mistakes">
          <SectionHead id="g-mistakes" title="Common mistakes" />
          <ul className="grammar-mistakes">
            {mistakes.map((m, i) => (
              <li key={i}>
                <p
                  className={`grammar-mistake ${m.right ? "grammar-mistake--wrong" : "grammar-mistake--note"}`}
                >
                  <X size={16} aria-hidden className="grammar-mistake-icon" />
                  <span className="sr-only">Mistake: </span>
                  <span>{inline(m.wrong, `w${i}-`)}</span>
                </p>
                {m.right ? (
                  <p className="grammar-mistake grammar-mistake--right">
                    <Check size={16} aria-hidden className="grammar-mistake-icon" />
                    <span className="sr-only">Instead: </span>
                    <span>{inline(m.right, `r${i}-`)}</span>
                  </p>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {related.length ? (
        <section className="grammar-section" aria-labelledby="g-related">
          <SectionHead id="g-related" title="Related topics" />
          <ul className="k-list">
            {related.map((r) => {
              const state = topicState(r, scores);
              return (
                <li key={r.id}>
                  <RowLink
                    label={<span className="grammar-row-title">{topicName(r.title)}</span>}
                    line={topicLine({ level: r.level, state })}
                    link={<Link to="/grammar/$topic" params={{ topic: r.id }} />}
                  />
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      <p className="grammar-story">
        <WriteStoryLink preset={{ grammarTopic: topic.id }} variant="link" />
      </p>

      {topic.sources.length ? (
        <p className="k-hint grammar-sources">
          Sources:{" "}
          {topic.sources.map((src, i) => (
            <span key={src.url}>
              {i > 0 ? ", " : null}
              <a href={src.url} target="_blank" rel="noreferrer">
                {src.label}
              </a>
            </span>
          ))}
        </p>
      ) : null}
    </>
  );

  return (
    <div
      className={`page page--list grammar grammar-topic${computer ? " grammar-topic--wide" : ""}`}
      data-look="0.5"
    >
      <PageSheet
        back={back}
        title={topicName(topic.title)}
        line={
          computer
            ? undefined
            : topicLine({
                level: topic.level,
                group: topic.group,
                state: topicState(topic, scores),
              })
        }
        notice={
          computer && scoresRead.isError ? (
            <ErrorNotice
              error={scoresRead.error}
              title="Your grammar scores could not be loaded."
              onRetry={() => void scoresRead.refetch()}
            />
          ) : undefined
        }
        next={
          computer ? (
            <TopicNext
              topic={topic}
              scores={scores}
              seen={seen}
              practice={offer === "practise" ? ready : null}
            />
          ) : null
        }
      >
        {computer ? (
          <div className="topic-cols">
            <div>{explained}</div>
            <div>{more}</div>
          </div>
        ) : (
          <>
            {seen ? <p className="grammar-seen">{seen}</p> : null}
            {explained}
            {/* One Practice: AI sentences fill it when the topic needs them. */}
            {offer ? (
              <div className="grammar-practice-slot">
                {offer === "practise" && ready.data !== true ? (
                  <PracticeNotReady check={ready} label="Practice" variant="primary" />
                ) : (
                  <Link
                    to="/grammar/$topic/practice"
                    params={{ topic: topic.id }}
                    className="k-btn k-btn--primary"
                  >
                    Practice
                  </Link>
                )}
              </div>
            ) : null}
            {more}
          </>
        )}

        {prev || next ? (
          <nav className="grammar-pager" aria-label="Learning path">
            {prev ? (
              <Link
                to="/grammar/$topic"
                params={{ topic: prev.id }}
                className="grammar-pager-link"
                rel="prev"
              >
                <span className="grammar-pager-dir">
                  <ArrowLeft size={14} aria-hidden /> Previous
                </span>
                <span className="grammar-pager-title">{topicName(prev.title)}</span>
              </Link>
            ) : (
              <span />
            )}
            {next ? (
              <Link
                to="/grammar/$topic"
                params={{ topic: next.id }}
                className="grammar-pager-link grammar-pager-link--next"
                rel="next"
              >
                <span className="grammar-pager-dir">
                  Next <ArrowRight size={14} aria-hidden />
                </span>
                <span className="grammar-pager-title">{topicName(next.title)}</span>
              </Link>
            ) : null}
          </nav>
        ) : null}
      </PageSheet>
    </div>
  );
}

/** The `### Pattern` lines as a box: rule on the left, the Dutch example after the arrow. */
function PatternBox({ lines }: { lines: string[] }) {
  return (
    <figure className="grammar-pattern" aria-labelledby="g-pattern">
      <figcaption id="g-pattern" className="k-section-title">
        Pattern
      </figcaption>
      <ul>
        {lines.map((line, i) => {
          const arrow = line.indexOf("→");
          const rule = arrow < 0 ? line : line.slice(0, arrow).trim();
          const eg = arrow < 0 ? "" : line.slice(arrow + 1).trim();
          return (
            <li key={i} className={eg ? undefined : "grammar-pattern-solo"}>
              <span className="grammar-pattern-rule">{inline(rule, `p${i}-`)}</span>
              {eg ? (
                <span className="grammar-pattern-eg">
                  <span aria-hidden className="grammar-pattern-arrow">
                    →{" "}
                  </span>
                  {inline(eg, `e${i}-`)}
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </figure>
  );
}

function TopicExamplesSection({
  loading,
  error,
  data,
  onRetry,
}: {
  loading: boolean;
  /** The load error, or null. */
  error: unknown;
  data: TopicExamples | undefined;
  onRetry: () => void;
}) {
  const state = useBrowserAppState();
  const quiet = state === "alone" || state === "unknown";
  return (
    <>
      {/* Examples from your reading only when there are some. */}
      {!loading && !error && !data?.library.length ? null : (
        <section className="grammar-section" aria-labelledby="g-yours" aria-busy={loading}>
          <SectionHead id="g-yours" title="Examples from your reading" />
          {loading ? (
            <div className="stack" style={{ gap: 8 }}>
              <Skeleton style={{ height: 20 }} />
              <Skeleton style={{ height: 20, width: "80%" }} />
            </div>
          ) : error ? (
            <ErrorNotice
              title="The examples could not be loaded."
              error={error}
              onRetry={onRetry}
            />
          ) : data && data.library.length ? (
            <ul className="grammar-found">
              {data.library.map((ex, i) => (
                <li key={`${ex.textId}-${i}`}>
                  <p className="grammar-found-sentence" lang="nl">
                    <MarkedSentence text={ex.sentence} marks={ex.marks} />
                  </p>
                  <p className="grammar-found-meta">
                    <span>{ex.note}</span>
                    <Link to="/read/$textId" params={{ textId: ex.textId }}>
                      {ex.title}
                    </Link>
                  </p>
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      )}

      {!loading && !error && data ? (
        <section className="grammar-section" aria-labelledby="g-tatoeba">
          <SectionHead id="g-tatoeba" title="More examples" />
          {data.tatoeba.length ? (
            <>
              <ul className="grammar-found">
                {data.tatoeba.map((ex, i) => (
                  <li key={i}>
                    <p className="grammar-found-sentence" lang="nl">
                      <MarkedSentence text={ex.text} marks={ex.marks} />
                    </p>
                    <p className="grammar-found-meta">{ex.translation}</p>
                  </li>
                ))}
              </ul>
              <p className="k-hint grammar-credit">
                Sentences from{" "}
                <a href="https://tatoeba.org" target="_blank" rel="noreferrer">
                  Tatoeba
                </a>{" "}
                (CC BY 2.0 FR).
              </p>
            </>
          ) : (
            <p className="k-hint">
              {data.tatoebaUnavailable && !quiet
                ? "Example sentences are unavailable."
                : "No example sentences found yet."}
            </p>
          )}
        </section>
      ) : null}
    </>
  );
}
