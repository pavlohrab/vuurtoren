import { plural } from "../../format.js";
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams } from "@tanstack/react-router";
import {
  ArrowLeft,
  Dumbbell,
  Languages,
  ListChecks,
  MessagesSquare,
  MoreHorizontal,
} from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  AddToAnki,
  AnkiStatusChip,
  Button,
  Chip,
  EmptyState,
  ItemMenu,
  Lemma,
  PageSheet,
  Select,
  Skeleton,
  useNativeMode,
} from "@app/ui";
import { useServices } from "../../services/context.js";
import type { InspectorEntry, TextWordItem } from "../../services/types.js";
import { useDeckChoice } from "../useDeckChoice.js";
import { ErrorNotice } from "../../shell/ErrorNotice.js";
import {
  type AnkiStatus,
  type Job,
  type RowResult,
  LEARN_NEXT_HINT,
  type WordAction,
  actionFor,
  actionOptions,
  applyActions,
  summarize,
} from "./textWordsActions.js";

import "./textWords.css";
import { UpLink } from "../../shell/UpLink.js";
import { opensAtOwnPlace } from "../../shell/openAtTop.js";
import { OPENED } from "../../shell/pages.js";

/** The states the brief words itself; the others keep the chip's words. */
const STATE: Partial<Record<AnkiStatus, { native: string; anki: string }>> = {
  absent: { native: "Not in your words", anki: "Not in Anki" },
  new: { native: "In your words: new", anki: "In Anki: new" },
  suspended: { native: "In your words: suspended", anki: "In Anki: suspended" },
};

const CHOICES = "vuurtoren.textWords.choices.";
const PLACE = "vuurtoren.textWords.place.";

/** This session's saved value (sessionStorage), or `fallback`. */
function readSaved<T>(key: string, fallback: T): T {
  try {
    const raw = sessionStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeSaved(key: string, value: unknown): void {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode: the place and the choices last as long as the page.
  }
}

/** Keep the choices of the words that were not applied yet. */
function keepChoices(
  textId: string,
  choices: ReadonlyMap<string, WordAction>,
  results: ReadonlyMap<string, RowResult>,
): void {
  const open = [...choices].filter(([key]) => results.get(key)?.ok !== true);
  writeSaved(`${CHOICES}${textId}`, open.length ? open : null);
}

/** Route component: reads the text id from the URL. */
export function TextWordsRoute() {
  const { textId } = useParams({ from: "/read/$textId/words" });
  return <TextWords key={textId} textId={textId} />;
}

/**
 * "Words from this text": the words worth keeping from a finished text, each with the sentence
 * it came from, its state in Anki and a chosen action. Nothing is written until Apply.
 */
export function TextWords({ textId }: { textId: string }) {
  const services = useServices();
  const qc = useQueryClient();
  const navigate = useNavigate();
  /**
   * Actions the learner changed; rows not listed use the default for their Anki state. Kept
   * for this text until applied: a trip to Practice and back doesn't lose them.
   */
  const [choices, setChoices] = useState<ReadonlyMap<string, WordAction>>(() =>
    readSaved<[string, WordAction][]>(`${CHOICES}${textId}`, []).reduce(
      (m, [k, a]) => m.set(k, a),
      new Map<string, WordAction>(),
    ),
  );
  const [results, setResults] = useState<ReadonlyMap<string, RowResult>>(new Map());
  useEffect(() => keepChoices(textId, choices, results), [choices, results, textId]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const summaryRef = useRef<HTMLParagraphElement>(null);
  // Apply is off while it runs and the browser drops its focus: it comes back to Apply, or to what
  // was done when nothing is left to press.
  useEffect(() => {
    const at = document.activeElement;
    const apply = barRef.current?.querySelector<HTMLButtonElement>(".k-btn--primary");
    if (!summary || !apply || (at && at !== document.body && at !== apply)) return;
    (apply.disabled ? summaryRef.current : apply)?.focus({ preventScroll: true });
  }, [summary]);

  // The text's title and kind from the list, not the reader: this page is not an opening, so
  // the text's English from AI can still come.
  const texts = useQuery({
    queryKey: ["texts", "quick"],
    queryFn: () => services.listTexts({ quick: true }),
  });
  const text = texts.data?.find((t) => t.id === textId);
  // No refetch on focus: statuses must not shift while the learner is choosing or applying.
  // The rows first; their sentences' English comes in a second request.
  const later = !!services.textSentenceTranslations;
  const words = useQuery({
    queryKey: ["textWords", textId],
    queryFn: () => services.textWords(textId, later ? { translate: false } : {}),
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  // The place in the list: the first word in view is kept when the page goes, and scrolled back to
  // once the list is there again (from a lesson, or Android Back).
  const listRef = useRef<HTMLUListElement>(null);
  const restored = useRef(false);
  useLayoutEffect(() => {
    if (restored.current || !words.data?.length) return;
    restored.current = true;
    const key = readSaved<string | null>(`${PLACE}${textId}`, null);
    if (!key) return;
    const row = listRef.current?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`);
    if (!row) return;
    opensAtOwnPlace();
    row.scrollIntoView?.({ block: "start" });
  }, [words.data, textId]);
  // Kept while scrolling: when the page goes, the list is already detached.
  useEffect(() => {
    const scroller = document.querySelector("main.content");
    if (!scroller) return;
    let frame = 0;
    const keep = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const top = scroller.getBoundingClientRect().top;
        const rows = listRef.current?.querySelectorAll<HTMLElement>("[data-key]") ?? [];
        const first = [...rows].find((el) => el.getBoundingClientRect().bottom > top + 1);
        // Only while the list is there: leaving resets the scroll after it's gone.
        if (first) writeSaved(`${PLACE}${textId}`, first.dataset["key"] ?? null);
      });
    };
    scroller.addEventListener("scroll", keep, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", keep);
    };
  }, [textId]);

  const sentences = useMemo(
    () => [...new Set((words.data ?? []).map((w) => w.sentence))],
    [words.data],
  );
  const english = useQuery({
    queryKey: ["textWords", textId, "english", sentences],
    queryFn: () => services.textSentenceTranslations!(sentences),
    enabled: later && sentences.length > 0,
    staleTime: Infinity,
  });

  const deckChoice = useDeckChoice(text?.sourceKind === "ai" ? "ai" : "reading");
  const actionOf = (w: TextWordItem): WordAction => actionFor(w, choices.get(w.key));
  const isDone = (w: TextWordItem) => results.get(w.key)?.ok === true;

  const jobs: Job[] = useMemo(
    () =>
      (words.data ?? []).flatMap((item) => {
        const action = actionFor(item, choices.get(item.key));
        const locked =
          results.get(item.key)?.ok === true || item.entry.anki.status === "unavailable";
        return action === "skip" || locked ? [] : [{ item, action }];
      }),
    [words.data, choices, results],
  );

  const apply = async () => {
    if (running || jobs.length === 0) return;
    setRunning(true);
    setSummary(null);
    const batch = new Map<string, RowResult>();
    try {
      // New notes go to the deck shown in the apply bar (the picker's choice, if any).
      const opts = deckChoice.chosen ? { deck: deckChoice.chosen } : undefined;
      const writes = {
        addToAnki: (e: InspectorEntry) => services.addToAnki(e, opts),
        learnNext: (e: InspectorEntry) => services.learnNext(e),
        markKnown: (e: InspectorEntry) => services.markKnown(e, opts),
      };
      await applyActions(jobs, writes, {
        onProgress: (done, total, item) =>
          setProgress(`Applying ${done + 1} of ${total}: ${item.lemma}`),
        onResult: (key, result) => {
          batch.set(key, result);
          setResults((prev) => new Map(prev).set(key, result));
        },
      });
      setSummary(summarize(batch.values()));
      // Also when the page was left meanwhile, and its effects run no more.
      keepChoices(textId, choices, new Map([...results, ...batch]));
    } finally {
      setRunning(false);
      setProgress(null);
      // Mark the data stale without refetching this page: the rows keep showing what happened.
      void qc.invalidateQueries({ queryKey: ["textWords"], refetchType: "none" });
      for (const k of ["reading", "words", "learner", "texts", "inspect"]) {
        void qc.invalidateQueries({ queryKey: [k] });
      }
    }
  };

  const title = text?.title;
  // Each row's sentence with its English once that has come.
  const list = words.data?.map((w) => {
    const en = english.data?.[w.sentence];
    return en && !w.entry.sentenceTranslation
      ? { ...w, entry: { ...w.entry, sentenceTranslation: en } }
      : w;
  });

  // Both services throw this for a text that was deleted.
  const gone = words.error instanceof Error && words.error.message === "Text not found";
  if (gone)
    return (
      <div className="page tw-page" data-look="0.5">
        <PageSheet
          title="This text was not found"
          back={
            <UpLink to="/library">
              <ArrowLeft size={14} aria-hidden /> Library
            </UpLink>
          }
        >
          <p className="tw-lone">It may have been deleted.</p>
          <UpLink to="/library" className="k-btn k-btn--primary">
            Back to Library
          </UpLink>
        </PageSheet>
      </div>
    );

  const menu = list?.length
    ? [
        {
          label: "Talk about it",
          icon: <MessagesSquare size={18} aria-hidden />,
          onSelect: () =>
            void navigate({
              to: "/talk",
              search: {
                words: list
                  .slice(0, 6)
                  .map((w) => w.lemma)
                  .join(","),
                ...(title ? { topic: title } : {}),
              },
            }),
        },
        {
          label: "Practice these words",
          icon: <Dumbbell size={18} aria-hidden />,
          onSelect: () =>
            void navigate({
              to: "/practice",
              search: { words: list.map((w) => w.key).join(","), from: `words:${textId}` },
            }),
        },
      ]
    : [];
  menu.push({
    label: "Open in Words",
    icon: <Languages size={18} aria-hidden />,
    onSelect: () =>
      void navigate({ to: "/words", search: { source: `text:${textId}` }, state: OPENED }),
  });

  return (
    <div className="page tw-page" data-look="0.5">
      <PageSheet
        title="Words from this text"
        line="Choose what to do with each word, then press Apply."
        back={
          <UpLink to="/read/$textId" params={{ textId }}>
            <ArrowLeft size={14} aria-hidden />{" "}
            {title ? (
              <span dir="auto" lang={text?.lang}>
                {title}
              </span>
            ) : (
              "Back to the text"
            )}
          </UpLink>
        }
        action={
          <ItemMenu
            label="Menu of Words from this text"
            title="Words from this text"
            items={menu}
            trigger={
              <Button variant="ghost" icon aria-label="Menu of Words from this text">
                <MoreHorizontal size={20} aria-hidden />
              </Button>
            }
          />
        }
      >
        {words.isPending ? (
          <div className="stack" aria-busy>
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} style={{ height: 96 }} />
            ))}
          </div>
        ) : words.isError && !list ? (
          <ErrorNotice
            title="The words could not be loaded."
            error={words.error}
            onRetry={() => void words.refetch()}
          />
        ) : list && list.length === 0 ? (
          <EmptyState
            icon={<ListChecks size={20} />}
            title="No new words in this text"
            description="You knew every word here, so there is nothing to add."
            action={
              <>
                <UpLink to="/read/$textId" params={{ textId }} className="k-btn k-btn--primary">
                  <ArrowLeft size={16} aria-hidden /> Back to the text
                </UpLink>
                <Link to="/library" className="k-btn k-btn--ghost">
                  Library
                </Link>
              </>
            }
          />
        ) : (
          // One box, so that the bar stays at the foot of the window on a page that is a grid too.
          <div className="tw-body">
            <ul ref={listRef} className="tw-list" aria-label="Words from this text">
              {(list ?? []).map((w) => (
                <WordRow
                  key={w.key}
                  item={w}
                  action={actionOf(w)}
                  result={results.get(w.key)}
                  done={isDone(w)}
                  disabled={running}
                  onAction={(a) => setChoices((prev) => new Map(prev).set(w.key, a))}
                />
              ))}
            </ul>
            <div ref={barRef} className="tw-apply">
              <p
                ref={summaryRef}
                tabIndex={-1}
                className="tw-apply-text"
                role="status"
                aria-live="polite"
              >
                {progress ?? summary ?? ""}
              </p>
              {deckChoice.addDeck && jobs.some((j) => j.item.entry.anki.status === "absent") ? (
                <AddToAnki
                  {...deckChoice.addDeck}
                  label="New cards go to"
                  size="md"
                  disabled={running}
                />
              ) : null}
              <Button
                variant="primary"
                className="k-btn--lg k-btn--block"
                // Back on the page the rows of before show until they are read again: a word that
                // was added by then would be added twice.
                busy={running}
                disabled={jobs.length === 0 || words.isFetching}
                onClick={() => void apply()}
              >
                {running
                  ? "Applying…"
                  : jobs.length === 0
                    ? "Apply"
                    : `Apply ${plural(jobs.length, "action")}`}
              </Button>
            </div>
          </div>
        )}
      </PageSheet>
    </div>
  );
}

interface WordRowProps {
  item: TextWordItem;
  action: WordAction;
  result: RowResult | undefined;
  done: boolean;
  disabled: boolean;
  onAction: (action: WordAction) => void;
}

/** One word: headword, meaning, the sentence with the word highlighted, status and action. */
function WordRow({ item, action, result, done, disabled, onAction }: WordRowProps) {
  const native = useNativeMode();
  const { anki } = item.entry;
  const unavailable = anki.status === "unavailable";
  const state = STATE[anki.status];
  const s = item.sentence;
  // The word's own place, and the other part of a separable verb, in the order of the sentence.
  const marks = [item.sentenceHighlight, ...(item.sentenceParticle ? [item.sentenceParticle] : [])];
  marks.sort((a, b) => a[0] - b[0]);
  const withArticle = item.article && item.pos === "NOUN";
  return (
    <li className="tw-row" data-key={item.key}>
      <div className="tw-head">
        <Lemma className="tw-word" lemma={item.lemma} article={withArticle ? item.article : null} />
        {state ? (
          <Chip data-status={anki.status}>{native ? state.native : state.anki}</Chip>
        ) : (
          <AnkiStatusChip status={anki.status} />
        )}
      </div>
      <p className="tw-meaning">{item.glosses[0] ?? "No meaning yet"}</p>
      <p className="tw-sentence" lang="nl" dir="auto">
        {marks.map(([from, to], n) => (
          <Fragment key={from}>
            {s.slice(marks[n - 1]?.[1] ?? 0, from)}
            <mark>{s.slice(from, to)}</mark>
          </Fragment>
        ))}
        {s.slice(marks.at(-1)![1])}
      </p>
      {item.entry.sentenceTranslation ? (
        <p className="tw-translation" lang="en">
          {item.entry.sentenceTranslation}
        </p>
      ) : null}
      <div className="tw-action" title={action === "learn" ? LEARN_NEXT_HINT : undefined}>
        <Select
          label={`Action for ${item.lemma}`}
          value={unavailable ? "skip" : action}
          options={
            unavailable
              ? [{ value: "skip", label: "Unavailable" }]
              : actionOptions(anki.status, item.source, native)
          }
          onValueChange={(v) => onAction(v as WordAction)}
          disabled={disabled || done || unavailable}
        />
        {unavailable ? (
          <p className="tw-result tw-result--bad">
            Actions are unavailable{anki.detail ? `: ${anki.detail}` : "."}
          </p>
        ) : result ? (
          <p
            className={result.ok ? "tw-result" : "tw-result tw-result--bad"}
            role={result.ok ? "status" : "alert"}
          >
            {result.ok ? `Done. ${result.message}` : `Failed. ${result.message}`}
          </p>
        ) : null}
      </div>
    </li>
  );
}
