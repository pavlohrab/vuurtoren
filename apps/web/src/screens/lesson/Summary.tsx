import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, ArrowRight, BookOpen, ListChecks, MessagesSquare } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { Skill } from "@app/core";
import { grammarTopic } from "@app/content";
import { Button, shortcutBlocked, useNativeMode } from "@app/ui";
import { plural } from "../../format.js";
import { readLastText } from "../../lastText.js";
import { moving, play as playSound, useFeel } from "../../practice/feel.js";
import { useServices } from "../../services/context.js";
import { PageHeader } from "../../shell/PageHeader.js";
import { UpLink } from "../../shell/UpLink.js";
import { pickContinue } from "../../textPages.js";
import { readToday } from "../lessonToday.js";
import { dueFor, hasDue, Place, practiceForecast } from "../practice/overview.js";
import { usePracticeOverview } from "../practiceOverview.js";
import { SKILLS } from "../practiceOptions.js";
import type { Answered } from "../practiceSession.js";
import type { WordInspectorHandle } from "../useWordInspector.js";

/**
 * The end of a lesson: a ring fills to the share you got right while the number counts up, and
 * the three-note chime (Settings → Cards and new words → Practice; still and silent when those are
 * off).
 */
function DoneRing({ correct, total }: { correct: number; total: number }) {
  const feel = useFeel();
  const move = moving(feel);
  const share = total ? Math.round((correct / total) * 100) : 0;
  const [shown, setShown] = useState(move ? 0 : share);
  useEffect(() => {
    playSound("done", feel);
    if (!move) return;
    let raf = 0;
    const start = performance.now();
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / 900);
      setShown(Math.round(share * (1 - (1 - k) ** 3)));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // Once, when the lesson ends.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="done-ring" aria-hidden>
      {/* The counter counts up with the ring: the animation keeps its counter. */}
      <div className="done-ring-fill" style={{ "--share": `${shown}%` } as React.CSSProperties}>
        <b>
          {share ? Math.round((correct * shown) / share) : 0}/{total}
        </b>
      </div>
    </div>
  );
}

/** The goal: one lesson a day. */
const DAILY_GOAL = 1;

function TodayCount() {
  const n = readToday();
  const share = Math.min(1, n / DAILY_GOAL);
  return (
    <span className="today-count">
      <span
        className="today-ring"
        style={{ "--share": `${share * 100}%` } as React.CSSProperties}
        aria-hidden
      />
      {n >= DAILY_GOAL
        ? `${plural(n, "lesson")} today`
        : `${n} of ${DAILY_GOAL} ${DAILY_GOAL === 1 ? "lesson" : "lessons"} today`}
    </span>
  );
}

/**
 * Where a lesson goes back to, from where it started: a passage (`text:<id>`), the text's word list
 * (`words:<id>`), a finished text's end screen (`done:<id>`), Today (`today`) or Library (`library`).
 */
type BackTo =
  | { to: "/"; label: string }
  | { to: "/library"; label: string }
  | { to: "/read/$textId"; params: { textId: string }; search?: { done: string }; label: string }
  | { to: "/read/$textId/words"; params: { textId: string }; label: string };
export function backFor(origin: string | undefined): BackTo | null {
  if (origin === "today") return { to: "/", label: "Back to Today" };
  if (origin === "library") return { to: "/library", label: "Back to Library" };
  const [kind, textId] = (origin ?? "").split(":");
  if (!textId) return null;
  if (kind === "text")
    return { to: "/read/$textId", params: { textId }, label: "Back to the text" };
  if (kind === "done")
    return {
      to: "/read/$textId",
      params: { textId },
      search: { done: "1" },
      label: "Back to the text",
    };
  if (kind === "words")
    return { to: "/read/$textId/words", params: { textId }, label: "Back to the words" };
  return null;
}

export function BackLink({ back, quiet = false }: { back: BackTo; quiet?: boolean }) {
  const look = quiet ? {} : { className: "k-btn k-btn--primary done-back" };
  const label = quiet ? (
    <>
      <ArrowLeft size={14} aria-hidden /> {back.label}
    </>
  ) : (
    back.label
  );
  return back.to === "/" || back.to === "/library" ? (
    <UpLink to={back.to} {...look}>
      {label}
    </UpLink>
  ) : back.to === "/read/$textId" ? (
    <UpLink
      to={back.to}
      params={back.params}
      {...(back.search ? { search: back.search } : {})}
      {...look}
    >
      {label}
    </UpLink>
  ) : (
    <UpLink to={back.to} params={back.params} {...look}>
      {label}
    </UpLink>
  );
}

interface SummaryProps {
  /** A topic session: its title, under "Practice done". */
  topicTitle?: string;
  /** Exercises left open when the lesson was ended early. */
  left?: number;
  /** Where the lesson began: text:<id> leads back to the text, library to Library. */
  origin?: string | undefined;
  /** How long the lesson took. */
  ms?: number;
  /** The words to look at again open the word inspector. */
  inspector: WordInspectorHandle;
  answered: Answered[];
  skipped: number;
  empty: boolean;
  onAgain: () => void;
  onContinueDue?: () => void;
  reviewSkills?: Skill[];
  emptyTitle?: string;
  emptyText?: ReactNode;
  /** Replaces the default next steps (Practise again, Review, Talk, Next text). */
  actions?: ReactNode;
}

export function Summary({
  answered,
  skipped,
  empty,
  onAgain,
  onContinueDue,
  reviewSkills,
  emptyTitle = "Practice",
  emptyText,
  actions,
  inspector,
  ms,
  origin,
  left = 0,
  topicTitle,
}: SummaryProps) {
  const native = useNativeMode();
  const services = useServices();
  const back = backFor(origin);
  const fromTextId = back && "params" in back ? back.params.textId : null;
  const texts = useQuery({
    queryKey: ["texts"],
    queryFn: () => services.listTexts(),
    enabled: fromTextId !== null,
  });
  const bookTitle = fromTextId ? texts.data?.find((t) => t.id === fromTextId)?.title : undefined;
  // The result opens with the heading in focus, so a screen reader starts there.
  const headRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // From the top: the lesson's scroll position would hide the result.
    document.querySelector("main.content")?.scrollTo?.({ top: 0 });
    headRef.current?.focus({ preventScroll: true });
  }, []);
  if (empty) {
    const lede =
      emptyText ??
      (native
        ? "Nothing to practice yet. Read a text and start learning a few words."
        : "Nothing to practice yet. Sync Anki (Your words), or read a text and start learning a few words.");
    return (
      <>
        <PageHeader title={emptyTitle} lede={lede} />
        {actions ?? (back ? <BackLink back={back} /> : <Button onClick={onAgain}>Back</Button>)}
      </>
    );
  }
  const correct = answered.filter((a) => a.result.correct).length;
  const again = [...new Set(answered.filter((a) => !a.result.correct).map((a) => a.exercise.key))];
  const practised = [...new Set(answered.map((a) => a.exercise.key))];
  const minutes = Math.max(1, Math.round((ms ?? 0) / 60_000));
  // A grammar point missed twice or more in this lesson: its page (not the topic being practised).
  const missedTopics = new Map<string, number>();
  for (const a of answered)
    if (!a.result.correct && a.exercise.topic && !a.exercise.fromTopic)
      missedTopics.set(a.exercise.topic, (missedTopics.get(a.exercise.topic) ?? 0) + 1);
  const [weakTopic, weakMisses] = [...missedTopics].sort((x, y) => y[1] - x[1])[0] ?? [];
  const weak = weakTopic && (weakMisses ?? 0) >= 2 ? grammarTopic(weakTopic) : undefined;
  const right = practised.filter((k) => !again.includes(k));
  // A topic session moves no word and is no lesson: no word-practice line, no lesson count.
  const topicOnly = answered.length > 0 && answered.every((a) => a.exercise.fromTopic);
  const wordRow = (k: string) => (
    <li key={k}>
      <button
        type="button"
        className="done-word"
        lang="nl"
        aria-pressed={inspector.current === k}
        onClick={(e) => inspector.openKey(k, e.currentTarget)}
      >
        {k}
      </button>
    </li>
  );
  return (
    <>
      {/* The result and the way back on the first screen; the words below. */}
      <header className="done-head">
        {answered.length > 0 ? <DoneRing correct={correct} total={answered.length} /> : null}
        <div className="done-head-text">
          <h1 className="page-title done-title" tabIndex={-1} ref={headRef}>
            {topicTitle ? "Practice done" : "Lesson done"}
          </h1>
          {/* The ring is a picture: the result in words for screen readers. */}
          {answered.length > 0 ? (
            <p className="k-sr">
              {correct} of {answered.length} correct.
            </p>
          ) : null}
          {topicTitle || bookTitle ? <p className="done-book">{topicTitle ?? bookTitle}</p> : null}
          {topicOnly ? null : (
            <p className="done-sub">
              {answered.length === 0
                ? "No exercises were answered."
                : again.length
                  ? `${plural(again.length, "word")} to practice again`
                  : left > 0
                    ? "No mistakes"
                    : "Every word right"}
            </p>
          )}
          {left > 0 ? (
            <p className="done-left">
              {topicTitle
                ? `You stopped with ${plural(left, "exercise")} left.`
                : `${plural(left, "exercise")} left in this lesson`}
            </p>
          ) : null}
        </div>
      </header>
      {back ? <BackLink back={back} /> : null}
      {again.length > 0 ? (
        <section className="done-list" aria-labelledby="done-again">
          <h2 id="done-again" className="done-list-title">
            {topicTitle ? "Words you missed" : "Practice again"}
          </h2>
          <ul>{again.map(wordRow)}</ul>
        </section>
      ) : null}
      {right.length > 0 ? (
        <section className="done-list" aria-labelledby="done-right">
          <h2 id="done-right" className="done-list-title">
            Words you got right
          </h2>
          <ul>{right.map(wordRow)}</ul>
        </section>
      ) : null}
      {answered.length > 0 && !(topicOnly && ms === undefined) ? (
        <p className="k-hint practice-note">
          {topicOnly ? null : <TodayCount />}
          {ms === undefined ? null : `${topicOnly ? "" : " · "}${minutes} min`}
        </p>
      ) : null}
      {weak ? (
        <p className="practice-note">
          {weak.title}: {weakMisses} missed.{" "}
          <Link to="/grammar/$topic" params={{ topic: weak.id }}>
            Read about it
          </Link>
        </p>
      ) : null}
      {skipped > 0 ? (
        <p className="k-hint practice-note">
          {skipped} listening {skipped === 1 ? "exercise was" : "exercises were"} skipped: no Dutch
          voice is available in this browser.
        </p>
      ) : null}
      {actions ??
        (back ? null : (
          <NextSteps
            onAgain={onAgain}
            again={again}
            practised={practised}
            onContinueDue={onContinueDue}
            reviewSkills={reviewSkills}
          />
        ))}
    </>
  );
}

/** Where to go after a session: every summary leads on (no dead ends). */
function NextSteps({
  onAgain,
  onContinueDue,
  reviewSkills,
  again,
  practised,
}: {
  onAgain: () => void;
  onContinueDue?: (() => void) | undefined;
  reviewSkills?: Skill[] | undefined;
  again: string[];
  practised: string[];
}) {
  const services = useServices();
  const overview = usePracticeOverview({ live: true });
  // Counted after this lesson: the parts of the new count, not the number from before it.
  const plan = overview.isFetching && !overview.data?.counting ? undefined : overview.data;
  const asked = reviewSkills ?? SKILLS.map(({ skill }) => skill);
  const remaining = dueFor(plan, asked);
  const continueDue = hasDue(plan, asked) ? onContinueDue : undefined;
  const waits = plan?.counting && plan.tomorrow === undefined;
  // The Continue button says what is ready; the line keeps only what comes later.
  const status = !plan
    ? ""
    : waits && plan.due !== 0
      ? ""
      : plan.due === 0 && !plan.laterToday
        ? `You are done for today.${plan.tomorrow === undefined ? "" : ` ${plural(plan.tomorrow, "exercise")} tomorrow.`}`
        : practiceForecast(plan, continueDue ? "" : undefined);
  const texts = useQuery({ queryKey: ["texts"], queryFn: () => services.listTexts() });
  const next = texts.data ? pickContinue(texts.data, readLastText()) : null;
  const talkWords = (again.length ? again : practised).slice(0, 6);
  const navigate = useNavigate();
  // Enter goes on reading (the text you came from), Esc back to Practice.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (shortcutBlocked(e)) return;
      if (e.target instanceof HTMLElement && e.target.closest("button,a,input")) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onAgain();
      } else if (e.key === "Enter" && continueDue) {
        e.preventDefault();
        continueDue();
      } else if (e.key === "Enter" && next) {
        e.preventDefault();
        void navigate({ to: "/read/$textId", params: { textId: next.text.id } });
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [next, navigate, onAgain, continueDue]);
  return (
    <nav className="practice-next" aria-label="Next steps">
      {plan && status ? (
        <p className="k-hint practice-note" role="status">
          {status}
        </p>
      ) : waits ? (
        <p className="k-hint practice-note">
          <Place>10 exercises tomorrow</Place>
        </p>
      ) : null}
      {continueDue ? (
        <Button variant="primary" onClick={continueDue}>
          Continue
          {remaining === undefined
            ? null
            : ` · ${plural(remaining, "exercise")}${plan?.more ? "" : " left today"}`}
        </Button>
      ) : null}
      <Button variant={next || continueDue ? "secondary" : "primary"} onClick={onAgain}>
        Back to Practice{" "}
        <kbd className="ex-key" aria-hidden>
          Esc
        </kbd>
      </Button>
      <Link
        to="/words/all"
        search={again.length ? { source: "practice-again" } : { state: "learning" }}
        className="practice-next-link"
      >
        <ListChecks size={18} aria-hidden />
        <span>
          See these words in Words
          <small>
            {again.length ? `${again.length} to look at again` : "The words you are learning"}
          </small>
        </span>
        <ArrowRight size={16} aria-hidden />
      </Link>
      <Link
        to="/talk"
        search={talkWords.length ? { words: talkWords.join(",") } : {}}
        className="practice-next-link"
      >
        <MessagesSquare size={18} aria-hidden />
        <span>Talk about these words</span>
        <ArrowRight size={16} aria-hidden />
      </Link>
      {next ? (
        <Link to="/read/$textId" params={{ textId: next.text.id }} className="practice-next-link">
          <BookOpen size={18} aria-hidden />
          <span>
            {next.started ? "Continue reading" : "Next text"}{" "}
            <kbd className="ex-key" aria-hidden>
              Enter
            </kbd>
            <small>{next.text.title}</small>
          </span>
          <ArrowRight size={16} aria-hidden />
        </Link>
      ) : (
        <Link to="/library" className="practice-next-link">
          <BookOpen size={18} aria-hidden />
          <span>
            Next text
            <small>Pick a story or one of your texts</small>
          </span>
          <ArrowRight size={16} aria-hidden />
        </Link>
      )}
    </nav>
  );
}
