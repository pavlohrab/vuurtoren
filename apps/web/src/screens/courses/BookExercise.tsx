import {
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import type { Exercise, ExerciseItem } from "@app/core";
import { LOW_CONFIDENCE } from "@app/core";
import { Info, Pencil } from "lucide-react";
import { Button, Chip, ComputerFrameContext, Mark, Textarea, Tooltip, cn } from "@app/ui";
import { buzz, play as playSound, useHere, useSoundUnlock } from "../../practice/feel.js";
import { errorText } from "../../services/errors.js";
import { useServices } from "../../services/context.js";
import type { BookCheckResult, BookExerciseView } from "../../services/courseTypes.js";
import { GeneratedSession } from "./GeneratedSession.js";
import { MenuButton } from "../library/MenuButton.js";
import { readLocal, writeLocal } from "../../storage/local.js";

const TYPE_LABEL: Record<BookExerciseView["type"], string> = {
  gapfill: "Fill in",
  "conjugation-table": "Conjugation table",
  "sentence-building": "Build sentences",
  choice: "Choose",
  matching: "Match",
  "open-task": "Free writing",
  listening: "Listening",
  unknown: "Text",
};
const INTERACTIVE = new Set(["gapfill", "conjugation-table", "sentence-building", "choice"]);

interface Props {
  courseId: string;
  unitN: number;
  exercise: BookExerciseView;
  onChanged: () => void;
  /** Made with AI for the unit (not from the book): no page, no "More like this". */
  generated?: boolean;
}

/** One sound for a check, also of many items: right when all that have an answer to compare are. */
function soundOf(verdicts: readonly (boolean | null)[]): void {
  const known = verdicts.filter((v) => v !== null);
  if (!known.length) return;
  const right = known.every(Boolean);
  playSound(right ? "right" : "wrong");
  if (!right) buzz();
}

/** Remembered notes of an open task; storage may be unavailable (private window). */
function useNotes(key: string): [string, (v: string) => void] {
  const [value, setValue] = useState(() => readLocal(key) ?? "");
  return [
    value,
    (v) => {
      setValue(v);
      writeLocal(key, v);
    },
  ];
}

/**
 * A quiet info icon only when the stored answer may be wrong (worked out from the book with
 * low confidence). Where other answers came from is an internal detail.
 */
function SourceNote({ item }: { item: ExerciseItem }) {
  if (item.answerSource !== "derived" || item.confidence >= LOW_CONFIDENCE) return null;
  const text = "This answer comes from the book and may be wrong. Fix it if it is.";
  return (
    <Tooltip content={text}>
      <button type="button" className="cs-info k-press" lang="en" aria-label={text}>
        <Info size={14} aria-hidden />
      </button>
    </Tooltip>
  );
}

/** A column of an item on a computer. A phone has its parts after each other in one line. */
function Part({
  on,
  className,
  children,
}: {
  on: boolean;
  className: string;
  children: ReactNode;
}) {
  return on ? <div className={className}>{children}</div> : children;
}

/** Puts the focus on what comes after an item: the next one, or the exercise under it. */
function goOn(row: HTMLElement) {
  const page = row.closest(".cs-tabpanel") ?? document.body;
  const all = [...page.querySelectorAll<HTMLElement>(".cs-ex :is(.cs-item, textarea, .cs-raw)")];
  const next = all[all.indexOf(row) + 1];
  const field = next?.matches("textarea")
    ? next
    : [".ex-blank-field, :checked", "[type=radio], .ex-piece:not(:disabled)", ".ex-built"]
        .map((at) => next?.querySelector<HTMLElement>(at))
        .find(Boolean);
  field?.focus();
  // As Tab does, so a new answer takes the place of the old one.
  if (field instanceof HTMLInputElement && field.type !== "radio") field.select();
}

/** One typed or chosen item; the exercise's one Check checks it, Fix answer is in its menu. */
function Item({
  props: { courseId, unitN, exercise, onChanged },
  index,
  register,
  here,
}: {
  props: Props;
  index: number;
  /** Hands the exercise this item's check (answers only when something was entered). */
  register: (index: number, check: () => Promise<boolean | null>) => void;
  /** False once the page is left: a check that comes in then is silent. */
  here: { readonly current: boolean };
}) {
  const services = useServices();
  const computer = useContext(ComputerFrameContext);
  const item = exercise.items[index]!;
  const prior = exercise.answers[index];
  const blanks = item.prompt.split("____");
  const count = Math.max(1, blanks.length - 1);
  const [values, setValues] = useState<string[]>(() =>
    (prior?.answer ?? "").split("|").concat(Array(count).fill("")).slice(0, count),
  );
  const [used, setUsed] = useState<number[]>([]);
  const pieces = used.map((i) => item.chunks?.[i] ?? "");
  const [result, setResult] = useState<(BookCheckResult & { answer: string }) | null>(null);
  const [fixing, setFixing] = useState(false);
  const [fix, setFix] = useState("");
  const [error, setError] = useState<string | null>(null);
  const building = exercise.type === "sentence-building";
  const answer = building ? pieces.join(" ") : values.join("|");

  /** Whether it is right, or null: nothing filled in, or nothing to compare with. */
  const check = async (refresh = true): Promise<boolean | null> => {
    if (!answer.replace(/\|/g, "").trim()) return null;
    setError(null);
    try {
      const r = await services.checkBookItem(courseId, unitN, exercise.number, index, answer);
      setResult({ ...r, answer });
      if (refresh) onChanged();
      return r.correct;
    } catch (e) {
      setError(errorText(e, "The answer could not be checked."));
      return null;
    }
  };
  // The exercise's Check calls the latest version of this item's check.
  const checkRef = useRef(check);
  useEffect(() => {
    checkRef.current = check;
  });
  useEffect(() => register(index, () => checkRef.current(false)), [register, index]);
  // The fix takes the focus, and gives it back to the item's menu.
  const row = useRef<HTMLLIElement>(null);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!fixing) return;
    // After the menu has put the focus back on its button.
    const at = setTimeout(() => field.current?.focus(), 50);
    return () => clearTimeout(at);
  }, [fixing]);
  const closeFix = () => {
    setFixing(false);
    row.current?.querySelector<HTMLElement>(".cs-item-menu")?.focus();
  };
  const saveFix = async () => {
    await services.setBookAnswer(courseId, unitN, exercise.number, index, fix);
    closeFix();
    setResult(null);
    onChanged();
  };
  const verdict: (Pick<BookCheckResult, "note"> & { correct: boolean | null }) | null =
    result ?? (prior?.answer !== undefined ? { correct: prior.correct ?? null } : null);
  // The mark stands on what was checked, not on what is typed or chosen since.
  const right = answer === (result?.answer ?? prior?.answer) ? verdict?.correct : undefined;
  // The note stays on the line of the sentence's last word. A sentence that ends in its blank, one
  // to build and one with choices have it after them.
  const gaps = !building && !(exercise.type === "choice" && item.options);
  const from = gaps ? blanks.at(-1)!.search(/\S+\s*$/) : -1;
  const lastWord = { at: from < 0 ? -1 : blanks.length - 1, from };
  const mark = right === true ? "right" : right === false ? "wrong" : undefined;

  const checkAlone = () => void check().then((ok) => here.current && soundOf([ok]));
  const place = (i: number, tile: HTMLElement) => {
    if (computer) {
      // A placed word is disabled and would lose the focus.
      const tiles = [...tile.parentElement!.children] as HTMLButtonElement[];
      const free = [...tiles.slice(i + 1), ...tiles.slice(0, i)].find((t) => !t.disabled);
      (free ?? row.current?.querySelector<HTMLElement>(".ex-built"))?.focus();
    }
    setUsed((u) => [...u, i]);
  };
  const takeBack = () => {
    const last = used.at(-1);
    if (last === undefined) return;
    flushSync(() => setUsed((u) => u.slice(0, -1)));
    // Undo keeps the focus while there is a word to take back.
    if (used.length === 1 || !document.activeElement?.matches(".cs-build > .k-btn"))
      row.current?.querySelectorAll<HTMLElement>(".ex-piece")[last]?.focus();
  };
  /** On a computer Enter checks the item and goes on to the next one, down the page of the book. */
  const keys = (e: KeyboardEvent<HTMLElement>) => {
    const at = e.target as HTMLElement;
    if (e.nativeEvent.isComposing) return;
    if (at === field.current) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeFix();
      } else if (e.key === "Enter" && !e.repeat && fix.trim()) {
        e.preventDefault();
        void saveFix();
      }
    } else if (e.key === "Backspace" && used.length && at.closest(".cs-build")) {
      e.preventDefault();
      takeBack();
    } else if (e.key === "Enter" && at.matches(".ex-blank-field, [type=radio], .ex-built")) {
      e.preventDefault();
      if (e.repeat) return;
      const fields = [...e.currentTarget.querySelectorAll<HTMLInputElement>(".ex-blank-field")];
      const next = fields[fields.indexOf(at as HTMLInputElement) + 1];
      if (next) {
        next.focus();
        next.select();
      } else goOn(e.currentTarget);
      if (!next || values.every((v) => v.trim())) checkAlone();
    }
  };

  return (
    <li
      ref={row}
      className="cs-item"
      style={{ listStyle: "none" }}
      onKeyDown={computer ? keys : undefined}
    >
      <Part on={computer} className="cs-line">
        {building ? (
          <div className="ex-scramble cs-build">
            <p className="ex-built ex-dutch" lang="nl" tabIndex={computer ? -1 : undefined}>
              {pieces.length ? (
                pieces.join(" ")
              ) : (
                <span className="cs-hint" lang="en">
                  Tap the words in order.
                </span>
              )}
            </p>
            <div className="ex-pieces ex-dutch" lang="nl" role="group" aria-label="Words to place">
              {(item.chunks ?? []).map((c, i) => (
                <button
                  key={`${c}-${i}`}
                  type="button"
                  className={cn("ex-piece", used.includes(i) && "ex-piece--gone")}
                  disabled={used.includes(i)}
                  onClick={(e) => place(i, e.currentTarget)}
                >
                  {c}
                </button>
              ))}
            </div>
            <Button
              size="sm"
              variant="ghost"
              onClick={computer ? takeBack : () => setUsed((u) => u.slice(0, -1))}
              disabled={!used.length}
            >
              Undo
            </Button>
          </div>
        ) : exercise.type === "choice" && item.options ? (
          <>
            <span lang="nl">{item.prompt}</span>
            <div className="ex-choices" role="radiogroup" aria-label={item.prompt}>
              {item.options.map((o) => {
                const state = values[0] === o ? mark : undefined;
                return (
                  <label
                    key={o}
                    className={cn("ex-choice cs-option", state && `ex-choice--${state}`)}
                    data-chosen={values[0] === o || undefined}
                  >
                    <input
                      type="radio"
                      name={`ex-${exercise.number}-${index}`}
                      checked={values[0] === o}
                      onChange={() => setValues([o])}
                    />
                    <span className="ex-dutch" lang="nl">
                      {o}
                    </span>
                    {state ? (
                      <span className="ex-mark-place">
                        <Mark right={state === "right"} />
                      </span>
                    ) : null}
                  </label>
                );
              })}
            </div>
          </>
        ) : (
          blanks.map((part, i) => (
            <span key={i} lang="nl">
              {i === lastWord.at ? part.slice(0, lastWord.from) : part}
              {i === lastWord.at ? (
                <span className="cs-last">
                  {part.slice(lastWord.from)}
                  <SourceNote item={item} />
                </span>
              ) : null}
              {i < blanks.length - 1 ? (
                <input
                  className="k-input ex-input ex-blank-field ex-dutch"
                  style={{ "--typed": `${(values[i] ?? "").length}ch` } as CSSProperties}
                  data-s={mark}
                  aria-label={`Answer ${index + 1}${count > 1 ? `, blank ${i + 1}` : ""}`}
                  value={values[i] ?? ""}
                  autoCapitalize="off"
                  autoCorrect="off"
                  spellCheck={false}
                  onChange={(e) =>
                    setValues((v) => v.map((x, j) => (j === i ? e.target.value : x)))
                  }
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.repeat && !computer) checkAlone();
                  }}
                />
              ) : null}
            </span>
          ))
        )}
        {lastWord.at < 0 && computer ? <SourceNote item={item} /> : null}
      </Part>
      <Part on={computer} className="cs-said">
        {verdict?.correct === true ? (
          <span className="cs-ok" role="status">
            <Mark right />
            Correct{verdict.note ? `. ${verdict.note}` : ""}
          </span>
        ) : null}
        {verdict?.correct === false ? (
          <span className="cs-bad" role="status">
            <Mark right={false} />
            Not quite{result?.expected ? `. Expected: ${result.expected}` : ""}
          </span>
        ) : null}
        {verdict?.correct === null ? (
          <span className="cs-hint" role="status">
            No answer to compare with.{" "}
            <button
              type="button"
              className="link-button"
              onClick={() => {
                setFix(answer);
                setFixing(true);
              }}
            >
              Use mine as the answer
            </button>
          </span>
        ) : null}
      </Part>
      {lastWord.at < 0 && !computer ? <SourceNote item={item} /> : null}
      <MenuButton
        className="cs-item-menu"
        label={`Menu of item ${index + 1}`}
        items={[
          {
            label: "Fix answer…",
            icon: <Pencil size={16} aria-hidden />,
            onSelect: () => {
              setFix(item.answer ?? "");
              setFixing(true);
            },
          },
        ]}
      />
      {fixing ? (
        <span className="row cs-fix">
          <input
            ref={field}
            className="k-input ex-input ex-dutch"
            lang="nl"
            aria-label="Correct answer"
            value={fix}
            onChange={(e) => setFix(e.target.value)}
          />
          <Button size="sm" variant="primary" disabled={!fix.trim()} onClick={() => void saveFix()}>
            Save
          </Button>
          <Button size="sm" variant="ghost" onClick={closeFix}>
            Cancel
          </Button>
        </span>
      ) : null}
      {error ? (
        <span className="error-text" role="alert">
          {error}
        </span>
      ) : null}
    </li>
  );
}

/** A book exercise rendered by its type: interactive items, notes for open tasks, text otherwise. */
export function BookExercise(props: Props) {
  const { courseId, unitN, exercise, generated: made = false } = props;
  const services = useServices();
  useSoundUnlock();
  const here = useHere();
  const [notes, setNotes] = useNotes(`vuurtoren.course.${courseId}.${unitN}.${exercise.number}`);
  const [generated, setGenerated] = useState<Exercise[] | null>(null);
  const [summary, setSummary] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const article = useRef<HTMLElement>(null);
  const interactive = INTERACTIVE.has(exercise.type) && exercise.items.length > 0;
  // One Check for the whole exercise: every item hands over its check.
  const checks = useRef(new Map<number, () => Promise<boolean | null>>());
  const register = useCallback((i: number, fn: () => Promise<boolean | null>) => {
    checks.current.set(i, fn);
  }, []);
  const [checking, setChecking] = useState(false);
  const checkAll = async () => {
    if (checking) return;
    setChecking(true);
    try {
      const verdicts = await Promise.all([...checks.current.values()].map((fn) => fn()));
      if (here.current) soundOf(verdicts);
      props.onChanged();
    } finally {
      setChecking(false);
    }
  };
  const canMore =
    !made &&
    ["gapfill", "conjugation-table", "sentence-building", "choice"].includes(exercise.type);

  const more = async () => {
    setBusy(true);
    setError(null);
    setSummary(null);
    try {
      const list = await services.moreLikeThis(courseId, unitN, exercise.number);
      if (list.length === 0) setError("No new exercises could be made from this unit's words yet.");
      else setGenerated(list);
    } catch (e) {
      setError(errorText(e, "The new exercises could not be made."));
    } finally {
      setBusy(false);
    }
  };

  return (
    <article ref={article} className="cs-ex ex-look" aria-label={`Exercise ${exercise.number}`}>
      <div className="cs-ex-head">
        <h3>{made ? TYPE_LABEL[exercise.type] : `Exercise ${exercise.number}`}</h3>
        <Chip>{made ? "AI, checked" : TYPE_LABEL[exercise.type]}</Chip>
        {made ? null : <span className="cs-hint">page {exercise.page}</span>}
      </div>
      {exercise.instruction ? (
        <p className="cs-instruction" lang="nl">
          {exercise.instruction}
        </p>
      ) : null}
      {exercise.example ? (
        <p className="cs-example" lang="nl">
          Example: {exercise.example}
        </p>
      ) : null}
      {exercise.passage ? (
        <div className="cs-passage" lang="nl">
          {exercise.passage.split(/\n{2,}/).map((p, i) => (
            <p key={i}>{p}</p>
          ))}
        </div>
      ) : null}
      {interactive ? (
        <ol style={{ padding: 0, margin: 0 }}>
          {exercise.items.map((_, i) => (
            <Item key={i} props={props} index={i} register={register} here={here} />
          ))}
        </ol>
      ) : exercise.type === "open-task" || exercise.type === "listening" ? (
        <Textarea
          label="Your notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          hint="Saved on this device. Not graded."
        />
      ) : (
        <pre className="cs-raw" lang="nl">
          {exercise.raw || "No text was recognized for this exercise."}
        </pre>
      )}
      {interactive || canMore ? (
        <div className="row" style={{ marginTop: 8 }}>
          {interactive ? (
            <Button
              size="sm"
              busy={checking}
              onClick={() => void checkAll()}
              // A held Enter would check again with each repeat.
              onKeyDown={(e) => {
                if (e.repeat && e.key === "Enter") e.preventDefault();
              }}
            >
              {checking ? "Checking…" : "Check answers"}
            </Button>
          ) : null}
          {canMore ? (
            <Button size="sm" variant="ghost" data-more="" busy={busy} onClick={() => void more()}>
              {busy ? "Preparing…" : "More practice like this"}
            </Button>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}
      {generated ? (
        <GeneratedSession
          label={`Exercise ${exercise.number}`}
          exercises={generated}
          onDone={(c, t) => {
            setGenerated(null);
            setSummary(`${c} of ${t} correct.`);
            // Back where the lesson was started, once the page takes the focus again.
            requestAnimationFrame(() =>
              article.current?.querySelector<HTMLElement>("[data-more]")?.focus(),
            );
          }}
        />
      ) : null}
      {summary ? (
        <p className="cs-hint" role="status">
          {summary}
        </p>
      ) : null}
    </article>
  );
}
