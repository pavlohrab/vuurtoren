import { pct, plural } from "../../format.js";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, ChevronRight, Sparkles } from "lucide-react";
import { grammarTopic } from "@app/content";
import { splitMeaningKey } from "@app/core";
import { type ReactNode, useContext, useEffect, useState } from "react";
import {
  AnkiStatusChip,
  Button,
  Chip,
  ComputerFrameContext,
  Lemma,
  Meter,
  NextUp,
  PageSheet,
  Skeleton,
  Tabs,
  Tooltip,
  WordStateChip,
  useNativeMode,
  useToast,
} from "@app/ui";
import { storySearch, useAIReady } from "../StoryForm.js";
import { type WordInspectorHandle, useWordInspector } from "../useWordInspector.js";
import { useAddTextHidden } from "../../platform/canAddTexts.js";
import { useServices } from "../../services/context.js";
import { errorText } from "../../services/errors.js";
import { usePageHeader } from "../../shell/ShellContext.js";
import type { UnitGrammarTopic, UnitView, UnitWordView } from "../../services/courseTypes.js";
import { AddWordsDialog } from "./AddWordsDialog.js";
import { BookExercise } from "./BookExercise.js";
import { ErrorNotice } from "../../shell/ErrorNotice.js";
import "./courses.css";
import "./coursesComputer.css";
import { rememberUnit } from "./lastUnit.js";
import { useUnitSentences, exercisesDone, wordsKnown } from "./unitLine.js";
import { usePlace } from "../practice/usePlace.js";
import { NextWaits } from "../practice/PracticeNext.js";
import { UpLink } from "../../shell/UpLink.js";
import { PracticeWait, practiceOffer, useTopicReady } from "../grammar/GrammarCommon.js";
import { OPENED } from "../../shell/pages.js";

/** Word state, or the card status for unit words that have no card at all. */
function UnitWordState({ state }: { state: UnitWordView["state"] }) {
  return state === "absent" ? <AnkiStatusChip status="absent" /> : <WordStateChip state={state} />;
}

const LEARN_NEXT_HINT = {
  anki: "Puts the unit's new words first among your new cards in Anki.",
  native: "Puts the unit's new words first among your new cards.",
};

/** On a computer the start of the unit's first text, and the way into it. */
function TextStart({ unit }: { unit: UnitView }) {
  const computer = useContext(ComputerFrameContext);
  const textId = unit.texts.find((t) => t.textId)?.textId;
  const { data, isPending } = useUnitSentences(unit.course.id, unit.unit.n, computer && !!textId);
  const [first, ...more] = data ?? [];
  if (!computer || !textId) return null;
  if (isPending) return <Skeleton className="cs-start" style={{ height: 200 }} />;
  if (!first) return null;
  return (
    <div className="cs-start">
      <p className="cs-start-first" lang="nl">
        {first}
      </p>
      {more.length > 0 ? (
        <p className="cs-start-more" lang="nl">
          {more.join(" ")}
        </p>
      ) : null}
      <Link to="/read/$textId" params={{ textId }} className="k-link">
        Read the text <ArrowRight size={14} aria-hidden />
      </Link>
    </div>
  );
}

function ReadTab({ unit }: { unit: UnitView }) {
  if (unit.texts.length === 0) {
    return <p className="cs-note">No reading texts were found in this unit.</p>;
  }
  return (
    <ul className="cs-words cs-texts" style={{ gridTemplateColumns: "1fr" }}>
      {unit.texts.map((t, i) => (
        <li key={i}>
          <span lang="nl">{t.label}</span>
          <Chip>{t.kind === "transcript" ? "listening transcript" : "reading text"}</Chip>
          <span className="cs-gloss">
            page {t.page}, {plural(t.words, "word")}
          </span>
          {t.textId ? (
            <>
              <Link to="/read/$textId" params={{ textId: t.textId }}>
                Read
              </Link>
              <Link to="/read/$textId/words" params={{ textId: t.textId }}>
                Words
              </Link>
            </>
          ) : (
            <span className="cs-gloss">not in your texts</span>
          )}
        </li>
      ))}
    </ul>
  );
}

/**
 * The unit's words: each opens the word inspector here; the card actions for the unit and the
 * ways on (Practice, Words) sit above the list.
 */
function WordsTab({
  unit,
  courseId,
  n,
  inspector,
  anki,
}: {
  unit: UnitView;
  courseId: string;
  n: number;
  inspector: WordInspectorHandle;
  anki: ReactNode;
}) {
  const native = useNativeMode();
  if (unit.words.length === 0) {
    return (
      <p className="cs-note">
        This unit has no word list yet.
        {native ? null : " Map it to an Anki deck and its notes become the unit\u2019s words."}
      </p>
    );
  }
  const keys = unit.words.map((w) => w.key);
  const toLearn = unit.words.filter((w) => w.state !== "known").map((w) => w.key);
  return (
    <>
      <div className="cs-actions" style={{ marginBottom: 12 }}>
        {anki}
        <Link
          to="/practice"
          search={{ words: (toLearn.length ? toLearn : keys).slice(0, 60).join(",") }}
          className="k-btn k-btn--secondary k-btn--sm"
        >
          Practice these words
        </Link>
        <Link
          to="/words"
          search={{ source: `unit:${courseId}/${n}` }}
          state={OPENED}
          className="k-btn k-btn--ghost k-btn--sm"
        >
          Open in Words
        </Link>
      </div>
      <ul className="cs-words">
        {unit.words.map((w) => (
          <li key={w.key}>
            <button
              type="button"
              className="cs-word-link"
              aria-pressed={inspector.current === w.key}
              onClick={(e) => inspector.openKey(w.key, e.currentTarget)}
            >
              <Lemma lemma={splitMeaningKey(w.lemma).lemma} article={w.article} />
            </button>
            <UnitWordState state={w.state} />
            {w.gloss ? <span className="cs-gloss">{w.gloss}</span> : null}
          </li>
        ))}
      </ul>
    </>
  );
}

/** Grammar the unit's texts show (linked to the topic pages), then the book's own notes. */
/**
 * A unit topic's Practice: only when its session would have its five exercises, the same rule as
 * the topic page. Until then, and when it would not, an invisible copy keeps the row's size.
 */
function UnitTopicPractice({ topicId }: { topicId: string }) {
  const topic = grammarTopic(topicId);
  const practisable = !!topic && practiceOffer(topic, false) === "practise";
  const ready = useTopicReady(practisable ? topic : undefined);
  if (!practisable) return null;
  if (ready.data !== true) return <PracticeWait label="Practice" variant="secondary" size="sm" />;
  return (
    <Link
      to="/grammar/$topic/practice"
      params={{ topic: topicId }}
      className="k-btn k-btn--secondary k-btn--sm"
    >
      Practice
    </Link>
  );
}

function GrammarTab({ unit, topics }: { unit: UnitView; topics: UnitGrammarTopic[] | undefined }) {
  return (
    <>
      {topics === undefined ? (
        <Skeleton style={{ height: 60, borderRadius: 8 }} />
      ) : topics.length > 0 ? (
        <section aria-label="Grammar in this unit">
          <ul className="cs-grammar-list">
            {topics.map((t) => (
              <li key={t.topicId}>
                <div>
                  <Link
                    to="/grammar/$topic"
                    params={{ topic: t.topicId }}
                    className="cs-unit-title"
                  >
                    {t.title}
                  </Link>{" "}
                  <Chip>{t.level}</Chip>
                  <p className="cs-meta">{t.summary}</p>
                  {t.example ? (
                    <p className="cs-example" lang="nl">
                      {t.example}
                    </p>
                  ) : null}
                </div>
                <span className="cs-meta">{plural(t.count, "sentence")}</span>
                <UnitTopicPractice topicId={t.topicId} />
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <p className="cs-note">No grammar topics were found in this unit&rsquo;s texts.</p>
      )}
      {unit.grammar.length > 0 ? (
        <details className="k-disclosure cs-booknotes" open={unit.unit.kind === "grammar"}>
          <summary>
            <ChevronRight size={16} className="k-disclosure-icon" aria-hidden />
            Grammar notes from your book
          </summary>
          {unit.grammar.map((g) => (
            <section key={g.title}>
              <h3>{g.title}</h3>
              {g.topicId ? (
                <p className="cs-meta">
                  <Link to="/grammar/$topic" params={{ topic: g.topicId }}>
                    Vuurtoren&rsquo;s page on this topic
                  </Link>
                </p>
              ) : null}
              <pre className="cs-raw" lang="nl">
                {g.text}
              </pre>
            </section>
          ))}
        </details>
      ) : null}
    </>
  );
}

/** "Generate exercises like this unit" (only with a configured AI provider). */
function GenerateButton({
  courseId,
  n,
  onDone,
}: {
  courseId: string;
  n: number;
  onDone: () => void;
}) {
  const services = useServices();
  const toast = useToast();
  const ready = useAIReady();
  const [progress, setProgress] = useState<string | null>(null);
  const gen = useMutation({
    mutationFn: () => services.generateUnitExercises(courseId, n, setProgress),
    onSuccess: (r) => {
      setProgress(null);
      toast(
        r.added > 0
          ? `${plural(r.added, "new exercise")} for this unit`
          : "No new exercises were good enough to keep",
        [
          r.grammarTopic ? `With ${r.grammarTopic}.` : "",
          r.rejected
            ? `${plural(r.rejected, "sentence")} ${r.rejected === 1 ? "was" : "were"} left out after checking.`
            : "",
        ]
          .filter(Boolean)
          .join(" ") || undefined,
      );
      onDone();
    },
    onError: (e) => {
      setProgress(null);
      toast("Could not make exercises", errorText(e));
    },
  });
  if (!ready) return null;
  return (
    <div className="cs-actions">
      <Button busy={gen.isPending} onClick={() => gen.mutate()}>
        <Sparkles size={16} aria-hidden />
        {gen.isPending ? (progress ?? "Working…") : "Generate exercises like this unit"}
      </Button>
    </div>
  );
}

const TABS = ["read", "words", "exercises", "grammar"];

/** One unit: reading, book exercises, words and grammar. `asked` is the tab in the address. */
export function UnitRoute({
  courseId,
  n,
  asked,
}: {
  courseId: string;
  n: number;
  asked: string | undefined;
}) {
  const services = useServices();
  const qc = useQueryClient();
  const toast = useToast();
  const aiReady = useAIReady();
  const noStories = useAddTextHidden();
  const inspector = useWordInspector("course");
  const computer = useContext(ComputerFrameContext);
  const native = useNativeMode();
  const where = native ? "" : " in Anki";
  const learnNextHint = native ? LEARN_NEXT_HINT.native : LEARN_NEXT_HINT.anki;
  const navigate = useNavigate();
  // In the address, so the way back to the unit leads to the tab that was open.
  const setTab = (to: string) =>
    void navigate({
      to: "/courses/$courseId/$unit",
      params: { courseId, unit: String(n) },
      search: { tab: to },
      replace: true,
      state: true,
    });
  const [adding, setAdding] = useState(false);
  const key = ["unit", courseId, n];
  const unit = useQuery({ queryKey: key, queryFn: () => services.unit(courseId, n) });
  const grammar = useQuery({
    queryKey: ["unit-grammar", courseId, n],
    queryFn: () => services.unitGrammar(courseId, n),
  });
  const found = !!unit.data;
  const [place, height] = usePlace("unit", 146, computer && found);
  // The start of the tab Text.
  useUnitSentences(courseId, n, computer && found && !!unit.data?.texts.some((t) => t.textId));
  useEffect(() => {
    if (found) rememberUnit(courseId, n);
  }, [found, courseId, n]);
  usePageHeader(unit.data?.unit.title ?? "Unit", {
    parent: { label: unit.data?.course.title ?? "Courses", to: `/courses/${courseId}` },
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: key });
    void qc.invalidateQueries({ queryKey: ["course", courseId] });
  };

  const learn = useMutation({
    mutationFn: () => services.learnNextForUnit(courseId, n),
    onSuccess: (r) => {
      toast(
        r.moved > 0
          ? `${plural(r.moved, "word")} marked to learn next${where}`
          : `No words were marked to learn next${where}`,
        r.skipped > 0
          ? `${plural(r.skipped, "word")} ${r.skipped === 1 ? "has" : "have"} no new card.`
          : undefined,
      );
      refresh();
    },
    onError: (e) => toast(`The words could not be marked to learn next${where}`, errorText(e)),
  });
  if (unit.isPending) {
    return (
      <div className="page page--list courses" data-look="0.5">
        {/* Its title comes with the unit. The sheet has its height before that. */}
        <PageSheet
          key="wait"
          title={<Skeleton style={{ height: "1em", width: "min(420px, 80%)" }} />}
          focusOnOpen={false}
          line={computer ? undefined : <>&nbsp;</>}
          phone={<Skeleton style={{ height: 80 }} />}
          back={
            <UpLink to="/courses/$courseId" params={{ courseId }}>
              <ArrowLeft size={16} aria-hidden /> Courses
            </UpLink>
          }
          waiting={<NextWaits height={height} />}
        >
          <Skeleton style={{ height: computer ? 240 : 120 }} />
        </PageSheet>
      </div>
    );
  }
  const u = unit.data;
  if (unit.isError)
    return (
      <div className="page page--list courses" data-look="0.5">
        <PageSheet
          key="failed"
          title="Courses"
          back={
            <UpLink to="/courses/$courseId" params={{ courseId }}>
              <ArrowLeft size={16} aria-hidden /> Back to the course
            </UpLink>
          }
          notice={
            <ErrorNotice
              title="The courses could not be loaded."
              error={unit.error}
              onRetry={() => void unit.refetch()}
            />
          }
        />
      </div>
    );
  if (!u) {
    return (
      <div className="page page--list courses" data-look="0.5">
        <PageSheet
          title="Unit not found"
          back={
            <UpLink to="/courses/$courseId" params={{ courseId }}>
              <ArrowLeft size={16} aria-hidden /> Back to the course
            </UpLink>
          }
        />
      </div>
    );
  }
  // A unit without a text has nothing to read first.
  const tab = asked && TABS.includes(asked) ? asked : u.texts.length > 0 ? "read" : "exercises";
  const s = u.status;
  const fresh = s.newInAnki + s.missing;
  // "Continue the unit": its first text in the reader (which resumes where you were), else
  // the exercises.
  const firstText = u.texts.find((t) => t.textId)?.textId;
  const talkWords = u.words
    .filter((w) => w.state !== "known")
    .slice(0, 6)
    .map((w) => w.key)
    .join(",");
  // The unit's card actions live with its words; adding them shows first.
  const anki =
    s.total > 0 ? (
      <>
        {s.missing > 0 ? (
          <Button size="sm" onClick={() => setAdding(true)}>
            Add this unit&apos;s new words
          </Button>
        ) : null}
        {s.newInAnki > 0 ? (
          <Tooltip content={learnNextHint}>
            <Button
              size="sm"
              busy={learn.isPending}
              title={learnNextHint}
              onClick={() => learn.mutate()}
            >
              {learn.isPending ? "Working…" : `Learn next${where} (${s.newInAnki})`}
            </Button>
          </Tooltip>
        ) : null}
      </>
    ) : null;
  const pages = `Pages ${u.unit.pages[0]}–${u.unit.pages[1]}`;
  const doing = `${s.learning} learning, ${fresh} new`;
  const done = s.exercisesTotal > 0 ? exercisesDone(s) : null;
  const goOn = `k-btn k-btn--primary${computer ? " k-btn--lg" : ""}`;
  const go = firstText ? (
    <Link to="/read/$textId" params={{ textId: firstText }} className={goOn}>
      Continue the unit
    </Link>
  ) : (
    <button type="button" className={goOn} onClick={() => setTab("exercises")}>
      Continue the unit
    </button>
  );
  const links = (
    <p className="cs-links">
      <Link to="/talk" search={{ words: talkWords, topic: u.unit.title }} className="k-link">
        Talk about this unit
      </Link>
      {aiReady && !noStories ? (
        <Link
          to="/import"
          search={storySearch({
            topic: u.unit.title,
            unit: { courseId, unitN: n },
            ...(grammar.data?.[0] ? { grammarTopic: grammar.data[0].topicId } : {}),
          })}
          className="k-link"
        >
          Write a story
        </Link>
      ) : null}
    </p>
  );
  return (
    <div className="page page--list courses" data-look="0.5">
      <PageSheet
        back={
          <UpLink to="/courses/$courseId" params={{ courseId }}>
            <ArrowLeft size={16} aria-hidden /> <span dir="auto">{u.course.title}</span>
          </UpLink>
        }
        title={<span dir="auto">{u.unit.title}</span>}
        line={
          computer ? null : s.total > 0 ? (
            <>
              {pct(s.knownRatio)} of the words known, {doing}.
            </>
          ) : (
            <>{pages}.</>
          )
        }
        next={
          <div ref={place} className="cs-unit-next">
            <NextUp
              name={s.total > 0 ? wordsKnown(s) : (done ?? pages)}
              state={s.total > 0 ? doing : done ? pages : undefined}
              meter={
                s.total > 0 ? (
                  <>
                    <Meter value={s.knownRatio * 100} />
                    {done ? <p className="cs-done">{done}</p> : null}
                  </>
                ) : null
              }
              action={go}
            />
            {links}
          </div>
        }
        phone={
          <>
            {go}
            {links}
          </>
        }
      >
        {adding ? (
          <AddWordsDialog courseId={courseId} scope={n} open={adding} onOpenChange={setAdding} />
        ) : null}
        {/* Another unit starts clean. */}
        <div className="cs-tabs" key={`${courseId}/${n}`}>
          <Tabs
            ruled
            aria-label="Unit sections"
            value={tab}
            onValueChange={setTab}
            items={[
              {
                value: "read",
                label: "Text",
                content: (
                  <div className="cs-tabpanel">
                    <TextStart unit={u} />
                    <ReadTab unit={u} />
                  </div>
                ),
              },
              {
                value: "words",
                label: "Words",
                count: u.words.length,
                content: (
                  <div className="cs-tabpanel">
                    <WordsTab
                      unit={u}
                      courseId={courseId}
                      n={n}
                      inspector={inspector}
                      anki={anki}
                    />
                  </div>
                ),
              },
              {
                value: "exercises",
                label: "Exercises",
                keep: true,
                count: u.exercises.length + u.generated.length,
                content: (
                  <div className="cs-tabpanel">
                    {u.exercises.length === 0 ? (
                      <p className="cs-note">No exercises were recognized in this unit.</p>
                    ) : (
                      u.exercises.map((e) => (
                        <BookExercise
                          key={e.number}
                          courseId={courseId}
                          unitN={n}
                          exercise={e}
                          onChanged={refresh}
                          inspector={inspector}
                        />
                      ))
                    )}
                    {u.generated.length > 0 ? (
                      <section className="cs-made" aria-label="Made for this unit">
                        <h2 className="cs-section-title">Made for this unit</h2>
                        {u.generated.map((e) => (
                          <BookExercise
                            key={e.number}
                            courseId={courseId}
                            unitN={n}
                            exercise={e}
                            onChanged={refresh}
                            generated
                          />
                        ))}
                      </section>
                    ) : null}
                    <GenerateButton courseId={courseId} n={n} onDone={refresh} />
                  </div>
                ),
              },
              {
                value: "grammar",
                label: "Grammar",
                count: grammar.data?.length ?? 0,
                content: (
                  <div className="cs-tabpanel">
                    <GrammarTab unit={u} topics={grammar.data} />
                  </div>
                ),
              },
            ]}
          />
        </div>
      </PageSheet>
      {inspector.portal}
    </div>
  );
}
