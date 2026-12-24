/**
 * Structure on the Sentence tab: the sentence with one row per clause, a clause inside another on
 * its own row under it and folded to […] where it sits. Each
 * part has a small label (first · verb · middle · verb end, or introducer · middle · verbs); the
 * two parts of a split verb are in the accent colour. Tap a row's label, a part or a word: one
 * line says why it's there. "Word types" puts the kind under every word. A row is always one line:
 * a long sentence scrolls sideways, all its rows together.
 */
import {
  type Clause,
  type ClauseKind,
  type ClausePart,
  WORD_KIND,
  frameTokens,
  sentenceClauses,
  structureDoubtful,
  wordRole,
} from "@app/core";
import type { AnalyzedToken } from "@app/core";
import {
  type ReactNode,
  type RefObject,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { readLocal, writeLocal } from "../../storage/local.js";
import { type PairColor, type PickHandlers, tapNearest } from "../wordcard/pairMarks.js";

type Field = ClausePart["field"];

const LABEL: Record<Field, string> = {
  link: "joins",
  words: "",
  first: "first",
  verb: "verb",
  middle: "middle",
  end: "verb end",
  rest: "after the end",
  intro: "starts it",
  verbs: "verbs",
};

const KIND: Record<ClauseKind, string> = {
  main: "Main clause",
  question: "Question",
  command: "Command",
  sub: "Inner clause",
  rel: "Says more about a word",
  phrase: "Phrase, no verb",
};

const KIND_WHY: Record<ClauseKind, string> = {
  main: "A main clause: the verb that changes with the person comes second.",
  question: "A question: the verb comes first, or right after the question word.",
  command: "A command: the verb comes first, and no one is named.",
  sub: "A clause inside the sentence. It starts with a word like omdat, als or dat, and its verbs go to the end.",
  rel: "It says more about the word before it. It starts with die, dat or waar…, and its verbs go to the end.",
  phrase: "A short phrase without a verb of its own. The clause inside it has one.",
};

const FIELD_WHY: Record<Field, string> = {
  link: "A joining word (en, maar, want, dus). It stands before the clause and takes no place: the verb still comes second after the first part.",
  words: "",
  first: "Anything can come first. The verb comes right after it.",
  verb: "The verb that changes with the person. In a main clause it always comes second.",
  middle: "Who and what: the rest of the clause sits here.",
  end: "The other verbs go to the end.",
  rest: "Words after the verb end: they come after the clause is complete.",
  intro: "This word starts the clause, and sends its verbs to the end.",
  verbs: "In a clause like this the verbs go to the end.",
};

const TYPES_KEY = "vuurtoren.sentence-word-types";

type Focus =
  | { kind: "clause"; clause: number }
  | { kind: "field"; clause: number; field: Field }
  | { kind: "word"; i: number }
  | null;

/** Main clauses in reading order, each followed by the clauses inside it (with their depth). */
function rows(clauses: readonly Clause[]): { k: number; depth: number }[] {
  const out: { k: number; depth: number }[] = [];
  const visit = (k: number, depth: number) => {
    out.push({ k, depth });
    clauses.forEach((c, j) => {
      if (c.parent === k) visit(j, depth + 1);
    });
  };
  clauses.forEach((c, k) => {
    if (c.parent === null) visit(k, 0);
  });
  return out;
}

export function SentenceFrameView({
  tokens: given,
  sent,
  text,
  marked,
  bindWord,
  said,
}: {
  tokens: readonly AnalyzedToken[];
  sent: number;
  /** The text's content (words are slices of it). */
  text: string;
  /** Words lit up in the Sentence tab, with their color. */
  marked?: ReadonlyMap<number, PairColor>;
  /** Tap, Ctrl-click and long press on a word, shared with the sentence above. */
  bindWord?: (i: number) => PickHandlers;
  /** The English of a colored word, for a screen reader. */
  said?: (i: number) => string;
}) {
  // SyntaxDot's parse where the server had it (the words and offsets are the same).
  const tokens = useMemo(() => frameTokens(given), [given]);
  const clauses = useMemo(() => sentenceClauses(tokens, sent), [tokens, sent]);
  const doubtful = useMemo(() => structureDoubtful(tokens, sent, clauses), [tokens, sent, clauses]);
  const [focus, setFocus] = useState<Focus>(null);
  const [types, setTypes] = useState(() => readLocal(TYPES_KEY) === "1");
  // Clauses inside others, numbered in reading order when there are two or more.
  const order = useMemo(() => rows(clauses), [clauses]);
  const number = useMemo(() => {
    const inner = order.filter(({ depth }) => depth > 0).map(({ k }) => k);
    return new Map(inner.length >= 2 ? inner.map((k, n) => [k, n + 1]) : []);
  }, [order]);
  // A clause about a word starts under that word in the rows above (measured).
  const rowsRef = useRef<HTMLDivElement>(null);
  const [under, setUnder] = useState<Map<number, number>>(new Map());
  useLayoutEffect(() => {
    const box = rowsRef.current;
    if (!box || !clauses.some((c) => c.about != null)) return;
    const measure = () => {
      const left =
        box.getBoundingClientRect().left + (parseFloat(getComputedStyle(box).paddingLeft) || 0);
      const next = new Map<number, number>();
      clauses.forEach((c, k) => {
        if (c.about == null) return;
        const el = box.querySelector<HTMLElement>(`[data-i="${c.about}"]`);
        if (el) next.set(k, Math.max(0, el.getBoundingClientRect().left - left));
      });
      setUnder((old) =>
        [...next].every(([k, v]) => old.get(k) === v) && old.size === next.size ? old : next,
      );
    };
    measure();
    // The words, not the rows: those keep their width when the font or the text size changes.
    const ro = new ResizeObserver(measure);
    for (const part of box.querySelectorAll(".sframe-part")) ro.observe(part);
    return () => ro.disconnect();
    // Again once a row has moved: a clause under a word of that row moves with it.
  }, [clauses, types, under]);
  const word = (i: number) => {
    const t = tokens[i]!;
    return text.slice(t.start, t.end);
  };

  const wordButton = (i: number) => {
    const bound = bindWord?.(i);
    const c = marked?.get(i);
    const english = c ? said?.(i) : undefined;
    return (
      <button
        key={i}
        type="button"
        className="sframe-word"
        data-i={i}
        {...(focus?.kind === "clause" && clauses[focus.clause]?.about === i
          ? { "data-about": "" }
          : {})}
        {...(c ? { "data-c": c } : {})}
        {...(english ? { "aria-description": english } : {})}
        aria-pressed={focus?.kind === "word" && focus.i === i}
        {...bound}
        onClick={(e) => {
          setFocus({ kind: "word", i });
          bound?.onClick(e);
        }}
      >
        <span className="sframe-ink">{word(i)}</span>
        {types && WORD_KIND[tokens[i]!.pos] ? (
          <small className="sframe-kind">{WORD_KIND[tokens[i]!.pos]}</small>
        ) : null}
      </button>
    );
  };

  /** A word of a part, with the comma after it when the part goes on. */
  const wordIn = (p: ClausePart, n: number, i: number) => {
    const after = tokens[i + 1];
    if (n === p.items.length - 1 || after?.pos !== "PUNCT" || after.start !== tokens[i]!.end)
      return wordButton(i);
    return (
      <span key={i} className="sframe-hold">
        {wordButton(i)}
        {word(after.i)}
      </span>
    );
  };

  /** A link part that isn't a joining word ("Nee,", "Gelukkig,"): labelled "aside". */
  const aside = (p: ClausePart) =>
    p.items.length === 1 &&
    typeof p.items[0] === "number" &&
    !["en", "maar", "want", "dus", "of"].includes(tokens[p.items[0]]!.text.toLowerCase());
  const why = (f: NonNullable<Focus>): string => {
    if (f.kind === "word") {
      const t = tokens[f.i]!;
      return [word(f.i), WORD_KIND[t.pos], wordRole(t)].filter(Boolean).join(", ");
    }
    const c = clauses[f.clause]!;
    if (f.kind === "clause") return KIND_WHY[c.kind];
    if (f.field === "end") {
      const particle = tokens.find((t) => t.particle_of === c.verb);
      if (particle)
        return `The rest of the verb goes to the end: ${word(c.verb)} … ${word(particle.i)} is one verb.`;
    }
    if (f.field === "link" && aside(c.parts.find((p) => p.field === "link")!))
      return "A word on its own before the clause (ja, nee, hé). It takes no place: the verb still comes second.";
    return FIELD_WHY[f.field];
  };

  if (!clauses.length) {
    // No conjugated verb: a short phrase. The words alone, so their kinds still show.
    const words = tokens.filter((t) => t.sent === sent && t.pos !== "PUNCT").map((t) => t.i);
    return (
      <Structure types={types} setTypes={setTypes}>
        <p className="sframe-none">No verb: a short phrase.</p>
        <Sideways>
          <div className="sframe-line" lang="nl" onClick={tapNearest}>
            <span className="sframe-part">
              <span className="sframe-words">{words.map(wordButton)}</span>
            </span>
          </div>
        </Sideways>
        <Why said={focus?.kind === "word" ? why(focus) : null} />
        {doubtful ? <Doubt /> : null}
      </Structure>
    );
  }

  return (
    <Structure types={types} setTypes={setTypes}>
      <Sideways ref={rowsRef}>
        {order.map(({ k, depth }) => {
          const c = clauses[k]!;
          const about = c.about == null ? null : word(c.about);
          const n = number.get(k);
          const x = under.get(k);
          const particle = tokens.find((t) => t.particle_of === c.verb)?.i ?? null;
          return (
            <div
              key={k}
              className="sframe-row"
              data-kind={c.kind}
              style={
                x !== undefined
                  ? { marginInlineStart: `${x}px` }
                  : depth
                    ? { marginInlineStart: `${Math.min(depth, 3) * 16}px` }
                    : undefined
              }
            >
              <button
                type="button"
                className="sframe-rowlabel"
                aria-pressed={focus?.kind === "clause" && focus.clause === k}
                onClick={() => setFocus({ kind: "clause", clause: k })}
              >
                {depth ? "└ " : ""}
                {n ? `${n} ` : ""}
                {about ? `About “${about}”` : KIND[c.kind]}
              </button>
              <div className="sframe-line" lang="nl" onClick={tapNearest}>
                {c.parts
                  .filter((p) => p.items.length)
                  .map((p) => (
                    <span
                      key={p.field}
                      className="sframe-part"
                      data-field={p.field}
                      {...(p.field === "verb" ||
                      p.field === "verbs" ||
                      (p.field === "end" && particle !== null)
                        ? { "data-verb": "" }
                        : {})}
                    >
                      <span className="sframe-words">
                        {p.items.map((x, n) =>
                          typeof x === "number" ? (
                            wordIn(p, n, x)
                          ) : (
                            <span
                              key={`c${x.clause}`}
                              className="sframe-nested"
                              title={KIND[clauses[x.clause]!.kind]}
                            >
                              […]
                              {number.get(x.clause) ? <sup>{number.get(x.clause)}</sup> : null}
                            </span>
                          ),
                        )}
                      </span>
                      {(p.field === "link" && aside(p) ? "aside" : LABEL[p.field]) ? (
                        <button
                          type="button"
                          className="sframe-label"
                          aria-pressed={
                            focus?.kind === "field" && focus.clause === k && focus.field === p.field
                          }
                          onClick={() => setFocus({ kind: "field", clause: k, field: p.field })}
                        >
                          {p.field === "link" && aside(p) ? "aside" : LABEL[p.field]}
                        </button>
                      ) : null}
                    </span>
                  ))}
              </div>
            </div>
          );
        })}
      </Sideways>
      <Why said={focus ? why(focus) : null} />
      {doubtful ? <Doubt /> : null}
    </Structure>
  );
}

/** The rows, on one line each. Longer than the card they scroll together, and fade where more is. */
function Sideways({
  ref,
  children,
}: {
  ref?: RefObject<HTMLDivElement | null>;
  children: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const mark = () => {
    const el = box.current;
    if (!el) return;
    const left = el.scrollWidth - el.clientWidth;
    el.toggleAttribute("data-scrolls", left > 1);
    el.toggleAttribute("data-before", left > 1 && el.scrollLeft > 1);
    el.toggleAttribute("data-after", left > 1 && el.scrollLeft < left - 1);
  };
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    mark();
    const ro = new ResizeObserver(mark);
    for (const x of [el, ...el.children]) ro.observe(x);
    return () => ro.disconnect();
  }, []);
  return (
    <div ref={box} className="sframe-scroll" onScroll={mark}>
      <div ref={ref} className="sframe-rows">
        {children}
      </div>
    </div>
  );
}

/** The parse looks unsure (structureDoubtful): said once, quietly. */
function Doubt() {
  return <p className="sframe-doubt">This structure may be wrong.</p>;
}

/** What the tapped word or part does, or the hint while none is. */
function Why({ said }: { said: string | null }) {
  return (
    <p className="sframe-why" aria-live="polite" {...(said ? {} : { "data-hint": "" })}>
      {said ?? "Tap a word to see more."}
    </p>
  );
}

/** The section, with "Word types" beside its heading. */
function Structure({
  types,
  setTypes,
  children,
}: {
  types: boolean;
  setTypes: (on: boolean) => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="sframe wc-section" aria-labelledby={id}>
      <div className="sframe-head">
        <h3 id={id}>Structure</h3>
        <button
          type="button"
          className="sframe-types"
          aria-pressed={types}
          onClick={() => {
            setTypes(!types);
            writeLocal(TYPES_KEY, types ? null : "1");
          }}
        >
          Word types
        </button>
      </div>
      {children}
    </section>
  );
}
