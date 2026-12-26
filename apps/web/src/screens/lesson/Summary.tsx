import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { grammarTopic } from "@app/content";
import { splitMeaningKey } from "@app/core";
import {
  Button,
  ComputerFrameContext,
  PageSheet,
  PhoneSheet,
  RESULT_RESTS,
  RowLink,
  shortcutBlocked,
  useNativeMode,
} from "@app/ui";
import { plural } from "../../format.js";
import { readLastText } from "../../lastText.js";
import { moving, play as playSound, useFeel } from "../../practice/feel.js";
import { useServices } from "../../services/context.js";
import { UpLink } from "../../shell/UpLink.js";
import { pickContinue } from "../../textPages.js";
import { NEW_TEXTS } from "../../texts050.js";
import type { Answered } from "../practiceSession.js";
import type { WordInspectorHandle } from "../useWordInspector.js";
import { useKeysThatFit } from "./keysThatFit.js";
import { Arriving } from "./Session.js";
import "./lessonDone.css";
import { OPENED } from "../../shell/pages.js";

/**
 * The end of a lesson: a ring fills to the share you got right while the number counts up, and
 * the three-note chime (Settings → Cards and new words → Sound and movement; still and silent when
 * those are off).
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

/**
 * Where a lesson goes back to, from where it started: a passage (`text:<id>`), the text's word list
 * (`words:<id>`), a finished text's end screen (`done:<id>`), Today (`today`) or Library (`library`).
 */
export type BackTo =
  | { to: "/"; label: string }
  | { to: "/library"; label: string }
  | { to: "/words"; label: string }
  | { to: "/read/$textId"; params: { textId: string }; search?: { done: string }; label: string }
  | { to: "/read/$textId/words"; params: { textId: string }; label: string };
export function backFor(origin: string | undefined): BackTo | null {
  if (origin === "today") return { to: "/", label: "Back to Today" };
  if (origin === "words") return { to: "/words", label: "Back to Words" };
  if (origin === "library") return { to: "/library", label: "Back to Library" };
  // The id of a text can have colons of its own.
  const [kind, ...id] = (origin ?? "").split(":");
  const textId = id.join(":");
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

export function BackLink({
  back,
  quiet = false,
  hint,
}: {
  back: BackTo;
  quiet?: boolean;
  /** The key that presses it, after its name. */
  hint?: ReactNode;
}) {
  const look = quiet ? {} : { className: "k-btn k-btn--primary done-back" };
  const label = quiet ? (
    <>
      <ArrowLeft size={14} aria-hidden /> {back.label}
    </>
  ) : (
    <>
      {back.label}
      {hint}
    </>
  );
  return back.to === "/" || back.to === "/library" || back.to === "/words" ? (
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
  /** Where the lesson began: text:<id> leads back to the text, library to Library. */
  origin?: string | undefined;
  /** How long the lesson took. */
  ms?: number;
  /** The words to look at again open the word inspector. */
  inspector: WordInspectorHandle;
  answered: Answered[];
  skipped: number;
  /** Exercises of the lesson and how many were right at first; a second go is not one more. */
  counts?: { total: number; right: number } | undefined;
  /** Sentences the AI could not check. */
  unchecked?: number | undefined;
  empty: boolean;
  onAgain: () => void;
  emptyTitle?: string;
  emptyText?: ReactNode;
  /** Every pair of a game of pairs was matched: it has no right or wrong answers to count. */
  matched?: boolean | undefined;
  /** The lesson was new words' cards only, which ask for no answer. */
  newOnly?: boolean | undefined;
  /** More to practice, first among the ways on. */
  more?: ReactNode;
  /** The ways on from an empty lesson. */
  actions?: ReactNode;
}

export function Summary({
  answered,
  skipped,
  empty,
  unchecked = 0,
  counts,
  matched = false,
  newOnly = false,
  more,
  onAgain,
  emptyTitle = "Practice",
  emptyText,
  actions,
  inspector,
  ms,
  origin,
}: SummaryProps) {
  const native = useNativeMode();
  const computer = useContext(ComputerFrameContext);
  const services = useServices();
  const back = backFor(origin);
  const fromTextId = back && "params" in back ? back.params.textId : null;
  const texts = useQuery({
    queryKey: ["texts"],
    queryFn: () => services.listTexts(),
    enabled: fromTextId !== null,
  });
  const bookTitle = fromTextId ? texts.data?.find((t) => t.id === fromTextId)?.title : undefined;
  // Two meanings of one word in the lesson show their English, or they would look the same.
  const keys = [...new Set(answered.map((a) => a.exercise.key))];
  const twice = keys.filter(
    (k) => keys.filter((o) => splitMeaningKey(o).lemma === splitMeaningKey(k).lemma).length > 1,
  );
  const meanings = useQuery({
    queryKey: ["lesson-meanings", ...twice],
    queryFn: async () => {
      const read = await Promise.all(twice.map((k) => services.inspectWord(k)));
      return new Map(read.map((e, i) => [twice[i]!, e.meaning?.gloss ?? e.studyGloss]));
    },
    enabled: twice.length > 0,
  });
  // The result opens with the heading in focus, so a screen reader starts there.
  const headRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // From the top: the lesson's scroll position would hide the result.
    document.querySelector("main.content")?.scrollTo?.({ top: 0 });
    headRef.current?.focus({ preventScroll: true });
  }, []);
  // A game of pairs has no ring, which has the closing sound of the other ends.
  useEffect(() => {
    if (matched && !counts?.total) playSound("done");
    // Once, when the end comes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (empty) {
    const lede =
      emptyText ??
      (native
        ? "Nothing to practice yet. Read a text and start learning a few words."
        : "Nothing to practice yet. Open Settings → Cards and new words and press Sync from Anki, or read a text and start learning a few words.");
    const ways =
      actions ?? (back ? <BackLink back={back} /> : <Button onClick={onAgain}>Back</Button>);
    return (
      <PageSheet title={emptyTitle} line={lede} phone={ways}>
        {computer ? ways : null}
      </PageSheet>
    );
  }
  const again = [...new Set(answered.filter((a) => !a.result.correct).map((a) => a.exercise.key))];
  const practised = keys;
  const total = counts?.total ?? 0;
  const correct = counts?.right ?? 0;
  const minutes = Math.max(1, Math.round((ms ?? 0) / 60_000));
  // A grammar point missed twice or more in this lesson: its page.
  const missedTopics = new Map<string, number>();
  for (const a of answered)
    if (!a.result.correct && a.exercise.topic && !a.exercise.fromTopic)
      missedTopics.set(a.exercise.topic, (missedTopics.get(a.exercise.topic) ?? 0) + 1);
  const [weakTopic, weakMisses] = [...missedTopics].sort((x, y) => y[1] - x[1])[0] ?? [];
  const weak = weakTopic && (weakMisses ?? 0) >= 2 ? grammarTopic(weakTopic) : undefined;
  const right = practised.filter((k) => !again.includes(k));
  const result = again.length
    ? `${plural(again.length, "word")} to practice again`
    : unchecked > 0
      ? `You made no mistakes, but the AI could not check ${plural(unchecked, "sentence")}.`
      : answered.length > 0
        ? "Every word right"
        : matched
          ? NEW_TEXTS.pairsMatched
          : newOnly
            ? null
            : "No exercises were answered.";
  const wordRow = (k: string) => (
    <li key={k}>
      <button
        type="button"
        className="done-word"
        lang="nl"
        aria-pressed={inspector.current === k}
        onClick={(e) => inspector.openKey(k, e.currentTarget)}
      >
        {splitMeaningKey(k).lemma}
        {meanings.data?.get(k) ? (
          <>
            {" "}
            <span className="done-word-en" lang="en">
              {meanings.data.get(k)}
            </span>
          </>
        ) : null}
      </button>
    </li>
  );
  return (
    <Arriving meet={false} className="ld ld--sheet" data-look="0.5">
      <Ways
        top={
          <>
            {/* The result and the way back on the first screen; the words below. */}
            <div className="ld-top">
              <header className="done-head">
                {total > 0 ? <DoneRing correct={correct} total={total} /> : null}
                <div className="done-head-text">
                  <h1 className="page-title done-title" tabIndex={-1} ref={headRef}>
                    Lesson done
                  </h1>
                  {/* The ring is a picture: the result in words for screen readers. */}
                  {total > 0 ? (
                    <p className="k-sr">
                      {correct} of {total} correct.
                    </p>
                  ) : null}
                  {bookTitle ? <p className="done-book">{bookTitle}</p> : null}
                  {result ? <p className="done-sub">{result}</p> : null}
                </div>
              </header>
              {answered.length > 0 && ms !== undefined ? (
                <p className="ld-small">{minutes} min</p>
              ) : null}
              {skipped > 0 ? (
                <p className="ld-small">
                  {skipped} listening {skipped === 1 ? "exercise was" : "exercises were"} skipped,
                  because this device has no Dutch voice.
                </p>
              ) : null}
            </div>
          </>
        }
        back={back}
        onAgain={onAgain}
        lists={
          <>
            {again.length > 0 ? (
              <section className="done-list" aria-labelledby="done-again">
                <h2 id="done-again" className="done-list-title">
                  Practice again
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
          </>
        }
        more={more}
        weak={weak ? { id: weak.id, line: `${weak.title}: ${weakMisses} missed` } : null}
        again={again}
        practised={practised}
        // A grammar page's exercises are about the grammar, not about words.
        hadWords={answered.some((a) => !a.exercise.fromTopic)}
        native={native}
      />
    </Arriving>
  );
}

/** The way back to where the lesson began, the words, and where else to go. */
function Ways({
  top,
  back,
  onAgain,
  lists,
  more,
  weak,
  again,
  practised,
  hadWords,
  native,
}: {
  /** The result, on a phone's sheet with the button. */
  top: ReactNode;
  back: BackTo | null;
  onAgain: () => void;
  lists: ReactNode;
  more: ReactNode;
  weak: { id: string; line: string } | null;
  again: string[];
  practised: string[];
  hadWords: boolean;
  native: boolean;
}) {
  const services = useServices();
  const fromText = !!back && "params" in back;
  const texts = useQuery({ queryKey: ["texts"], queryFn: () => services.listTexts() });
  const next = !fromText && texts.data ? pickContinue(texts.data, readLastText()) : null;
  const talkWords = (again.length ? again : practised).slice(0, 6);
  // As everywhere in the app: Talk is offered where an AI is set up.
  const ai = useQuery({ queryKey: ["ai-status"], queryFn: () => services.aiStatus() });
  const talks = !!ai.data?.configured && talkWords.length > 0;
  // The day is not there with words in Anki, and "Back to Today" already leads there.
  const today = native && back?.to !== "/";
  const navigate = useNavigate();
  const [cameAt] = useState(() => performance.now());
  const way = useRef<HTMLDivElement>(null);
  useKeysThatFit(way);
  const computer = useContext(ComputerFrameContext);
  const keys = useFeel().keysForAnswers;
  const enter =
    computer && keys ? (
      <kbd className="ex-key" aria-hidden>
        Enter
      </kbd>
    ) : null;
  // On a computer Enter presses the filled button, as at every end; on a phone it goes on
  // reading. Esc goes back to where the lesson began.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.key !== "Enter" && e.key !== "Escape") || e.repeat || shortcutBlocked(e)) return;
      if (e.key === "Enter" && performance.now() < cameAt + RESULT_RESTS) return e.preventDefault();
      // A focused button or link, and an open word card, keep their keys.
      if (e.target instanceof Element && e.target.closest("button,a,input,.k-wc")) return;
      if (e.key === "Escape" || computer) {
        e.preventDefault();
        way.current?.querySelector<HTMLElement>(".k-btn")?.click();
      } else if (next) {
        e.preventDefault();
        void navigate({ to: "/read/$textId", params: { textId: next.text.id } });
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [next, navigate, cameAt, computer]);
  return (
    <>
      <PhoneSheet>
        {top}
        <div className="ld-acts" ref={way}>
          {back ? (
            <BackLink back={back} hint={enter} />
          ) : (
            <Button variant="primary" size="lg" onClick={onAgain}>
              Back to Practice{" "}
              {computer ? (
                enter
              ) : (
                <kbd className="ex-key" aria-hidden>
                  Esc
                </kbd>
              )}
            </Button>
          )}
        </div>
      </PhoneSheet>
      <div className="ld-under">
        <div className="ld-words">{lists}</div>
        <div className="ld-ways">
          {more}
          {weak ? (
            <ul className="k-list">
              <li>
                <RowLink
                  label="Read about it"
                  line={weak.line}
                  link={<Link to="/grammar/$topic" params={{ topic: weak.id }} />}
                />
              </li>
            </ul>
          ) : null}
          {/* A lesson from a text has one way back, to its text. */}
          {fromText || !(hadWords || talks || next || today) ? null : (
            <nav aria-label="Next steps">
              <ul className="k-list">
                {hadWords ? (
                  <li>
                    <RowLink
                      label="See these words in Words"
                      {...(again.length ? { line: `${again.length} to look at again` } : {})}
                      link={
                        <Link
                          to="/words"
                          search={
                            again.length ? { source: "practice-again" } : { state: "learning" }
                          }
                          state={OPENED}
                        />
                      }
                    />
                  </li>
                ) : null}
                {talks ? (
                  <li>
                    <RowLink
                      label="Talk about these words"
                      link={<Link to="/talk" search={{ words: talkWords.join(",") }} />}
                    />
                  </li>
                ) : null}
                {next ? (
                  <li>
                    <RowLink
                      label={next.started ? "Continue reading" : "Next text"}
                      line={next.text.title}
                      link={<Link to="/read/$textId" params={{ textId: next.text.id }} />}
                    />
                  </li>
                ) : null}
                {today ? (
                  <li>
                    <RowLink label="Open Today" link={<Link to="/" />} />
                  </li>
                ) : null}
              </ul>
            </nav>
          )}
        </div>
      </div>
    </>
  );
}
