import {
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
import { LOW_CONFIDENCE, checkBookItem } from "@app/core";
import { Info, Pencil } from "lucide-react";
import {
  Button,
  Chip,
  ComputerFrameContext,
  Mark,
  RESULT_RESTS,
  Textarea,
  Tooltip,
  cn,
  fitBlank,
} from "@app/ui";
import { buzz, play as playSound, useHere, useSoundUnlock } from "../../practice/feel.js";
import { errorText } from "../../services/errors.js";
import { useServices } from "../../services/context.js";
import type { BookCheckResult, BookExerciseView } from "../../services/courseTypes.js";
import { GeneratedSession } from "./GeneratedSession.js";
import type { WordInspectorHandle } from "../useWordInspector.js";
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
  /** The word card, for the practice made from this exercise. */
  inspector?: WordInspectorHandle;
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
  children,
  ...rest
}: {
  on: boolean;
  className: string;
  tabIndex?: number;
  children: ReactNode;
}) {
  return on ? <div {...rest}>{children}</div> : children;
}

/**
 * Puts the focus on the next place to answer: over exercises that have none, and over answers that
 * were checked before. After the last one it leaves a `checked` answer for the row's result, so
 * what is typed next does not get into it.
 */
function goOn(row: HTMLElement, checked: boolean) {
  const page = row.closest(".cs-tabpanel") ?? document.body;
  const all = [...page.querySelectorAll<HTMLElement>(".cs-ex :is(.cs-item, textarea)")];
  const field = all
    .slice(all.indexOf(row) + 1)
    .filter((next) => !next.matches("[data-checked]"))
    .map((next) =>
      next.matches("textarea")
        ? next
        : [".ex-blank-field, :checked", "[type=radio], .ex-piece:not(:disabled)", ".ex-built"]
            .map((at) => next.querySelector<HTMLElement>(at))
            .find(Boolean),
    )
    .find(Boolean);
  if (field) field.focus();
  else if (checked) row.querySelector<HTMLElement>(".cs-said")?.focus();
  // As Tab does, so a new answer takes the place of the old one.
  if (field instanceof HTMLInputElement && field.type !== "radio") field.select();
  if (field?.matches("textarea")) {
    // The rest of a held press writes no lines in the notes.
    const held = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Enter" && e.repeat) e.preventDefault();
    };
    field.addEventListener("keydown", held);
    window.addEventListener("keyup", () => field.removeEventListener("keydown", held), {
      once: true,
    });
  }
}

/** The places of the words that make this sentence, or none when they can't. */
function placesOf(sentence: string, chunks: readonly string[], used: number[] = []): number[] {
  if (!sentence) return used;
  for (const [i, chunk] of chunks.entries()) {
    if (!chunk || used.includes(i)) continue;
    const rest = sentence === chunk ? "" : sentence.slice(chunk.length + 1);
    if (rest ? !sentence.startsWith(`${chunk} `) : sentence !== chunk) continue;
    const found = placesOf(rest, chunks, [...used, i]);
    if (found.length) return found;
  }
  return [];
}

/** The answers of several blanks are stored with a line between them. */
const readable = (answer: string) => answer.split("|").join(", ");

/** A check shows that it is on its way when it takes longer than this. */
const SLOW_MS = 300;

/** One typed or chosen item; the exercise's one Check checks it, Fix answer is in its menu. */
function Item({
  props: { courseId, unitN, exercise, onChanged, generated = false },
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
  const building = exercise.type === "sentence-building";
  const [used, setUsed] = useState<number[]>(() =>
    building ? placesOf(prior?.answer ?? "", item.chunks ?? []) : [],
  );
  const pieces = used.map((i) => item.chunks?.[i] ?? "");
  const [result, setResult] = useState<(BookCheckResult & { answer: string }) | null>(null);
  const [fixing, setFixing] = useState(false);
  const [fix, setFix] = useState<string[]>([]);
  const [fixError, setFixError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const answer = building ? pieces.join(" ") : values.join("|");

  /** The answer that is being checked, and whether that takes long. */
  const [asked, setAsked] = useState<{ answer: string; slow: boolean } | null>(null);
  // Only the newest check counts: an older reply that comes later changes nothing.
  const newest = useRef(0);
  const [toldAt, setToldAt] = useState(0);

  /** Whether it is right, or null: nothing filled in, or nothing to compare with. */
  const check = async (refresh = true): Promise<boolean | null> => {
    if (!answer.replace(/\|/g, "").trim()) return null;
    setError(null);
    const mine = ++newest.current;
    setAsked({ answer, slow: false });
    const slow = setTimeout(() => {
      if (mine === newest.current) setAsked({ answer, slow: true });
    }, SLOW_MS);
    try {
      const r = await services.checkBookItem(courseId, unitN, exercise.number, index, answer);
      if (refresh) onChanged();
      if (mine !== newest.current) return null;
      setResult({ ...r, answer });
      setToldAt(mine);
      return r.correct;
    } catch (e) {
      if (mine === newest.current) setError(errorText(e, "The answer could not be checked."));
      return null;
    } finally {
      clearTimeout(slow);
      if (mine === newest.current) setAsked(null);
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
    // After the menu has put the focus back on its button. Who is in the fix already stays there.
    const at = setTimeout(() => {
      const first = field.current;
      if (!first?.parentElement?.contains(document.activeElement)) first?.focus();
    }, 50);
    return () => clearTimeout(at);
  }, [fixing]);
  const openFix = (from: string) => {
    const parts = from.split("|");
    setFix(Array.from({ length: Math.max(count, parts.length) }, (_, i) => parts[i] ?? ""));
    setFixError(null);
    setFixing(true);
  };
  const fixed = fix.every((v) => v.trim());
  const closeFix = () => {
    setFixing(false);
    row.current?.querySelector<HTMLElement>(".cs-item-menu")?.focus();
  };
  const saveFix = async () => {
    setFixError(null);
    try {
      await services.setBookAnswer(courseId, unitN, exercise.number, index, fix.join("|"));
    } catch {
      setFixError("The answer could not be saved. Press Save to try again.");
      return;
    }
    closeFix();
    // A check from before this compared with the old answer.
    newest.current++;
    setAsked(null);
    setResult(null);
    onChanged();
  };
  const verdict: (Pick<BookCheckResult, "note"> & { correct: boolean | null }) | null =
    result ??
    (prior?.answer !== undefined
      ? {
          // An answer that had nothing to compare with is stored as not correct.
          correct: prior.correct || checkBookItem(exercise.type, item, prior.answer).correct,
        }
      : null);
  const checked = answer !== "" && answer === (asked?.answer ?? result?.answer ?? prior?.answer);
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
    // A held Enter is one press, also where the focus has gone on to.
    if (e.key === "Enter" && e.repeat) return e.preventDefault();
    if (at.matches(".cs-fix input")) {
      if (e.key === "Escape") {
        e.preventDefault();
        closeFix();
      } else if (e.key === "Enter" && fixed) {
        e.preventDefault();
        void saveFix();
      }
    } else if (e.key === "Backspace" && used.length && at.closest(".cs-build")) {
      e.preventDefault();
      takeBack();
    } else if (e.key === "Enter" && at.matches(".ex-blank-field, [type=radio], .ex-built")) {
      e.preventDefault();
      const fields = [...e.currentTarget.querySelectorAll<HTMLInputElement>(".ex-blank-field")];
      const next = fields[fields.indexOf(at as HTMLInputElement) + 1];
      if (next && !values.every((v) => v.trim())) {
        next.focus();
        next.select();
      } else {
        goOn(e.currentTarget, answer.replace(/\|/g, "").trim() !== "");
        checkAlone();
      }
    }
  };
  // Said once: what was just told below is not read a second time where it is seen.
  const told = result !== null && !asked;
  const says =
    verdict?.correct === true
      ? `Correct${verdict.note ? `. ${verdict.note}` : ""}`
      : verdict?.correct === false
        ? `Not quite${result?.expected ? `. Expected: ${readable(result.expected)}` : ""}`
        : "No answer to compare with.";

  return (
    <li
      ref={row}
      className="cs-item"
      style={{ listStyle: "none" }}
      data-checked={checked || undefined}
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
                  Put the words in order.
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
                  // As wide as the letters in it. A new function each time, so it is asked again.
                  ref={(field) => fitBlank(field)}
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
      <Part on={computer} className="cs-said" tabIndex={-1}>
        {computer && asked?.slow ? (
          <span className="cs-hint">Checking…</span>
        ) : verdict?.correct === true ? (
          <span className="cs-ok" aria-hidden={told || undefined}>
            <Mark right />
            {says}
          </span>
        ) : verdict?.correct === false ? (
          <span className="cs-bad" aria-hidden={told || undefined}>
            <Mark right={false} />
            {says}
          </span>
        ) : verdict ? (
          <span className="cs-hint">
            <span aria-hidden={told || undefined}>{says}</span>
            {generated ? null : (
              <>
                {" "}
                <button type="button" className="link-button" onClick={() => openFix(answer)}>
                  Use mine as the answer
                </button>
              </>
            )}
          </span>
        ) : null}
      </Part>
      {/* Stays in the page, so a screen reader hears what comes into it. A new check is a new text. */}
      <span className="k-sr" role="status">
        {told ? <span key={toldAt}>{`Answer ${index + 1}: ${says}`}</span> : null}
      </span>
      {lastWord.at < 0 && !computer ? <SourceNote item={item} /> : null}
      {/* Only the answers of a book can be changed. */}
      {generated ? null : (
        <MenuButton
          className="cs-item-menu"
          label={`Menu of item ${index + 1}`}
          items={[
            {
              label: "Fix answer…",
              icon: <Pencil size={16} aria-hidden />,
              onSelect: () => openFix(item.answer ?? ""),
            },
          ]}
        />
      )}
      {fixing ? (
        <span className="row cs-fix">
          {fix.map((value, i) => (
            <input
              key={i}
              ref={i === 0 ? field : undefined}
              className="k-input ex-input ex-dutch"
              lang="nl"
              aria-label={`Correct answer${fix.length > 1 ? `, blank ${i + 1}` : ""}`}
              value={value}
              onChange={(e) => setFix((f) => f.map((x, j) => (j === i ? e.target.value : x)))}
            />
          ))}
          <Button size="sm" variant="primary" disabled={!fixed} onClick={() => void saveFix()}>
            Save
          </Button>
          <Button size="sm" variant="ghost" onClick={closeFix}>
            Cancel
          </Button>
          {fixError ? (
            <span className="error-text" role="alert">
              {fixError}
            </span>
          ) : null}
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
  /** When the last practice was left. */
  const leftAt = useRef(-Infinity);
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
            <Button
              size="sm"
              variant="ghost"
              data-more=""
              busy={busy}
              onClick={() => void more()}
              // A second Enter that was meant for the end of the last practice starts no new one.
              onKeyDown={(e) => {
                const rests = performance.now() < leftAt.current + RESULT_RESTS;
                if (e.key === "Enter" && (e.repeat || rests)) e.preventDefault();
              }}
            >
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
          inspector={props.inspector}
          onDone={(c, t) => {
            setGenerated(null);
            leftAt.current = performance.now();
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
