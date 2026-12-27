import { Link } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { useMemo } from "react";
import {
  type AnalyzedToken,
  type GrammarHit,
  type WordNote,
  explainWord,
  hitsAtToken,
} from "@app/core";
import { type GrammarTopic, grammarTopic } from "@app/content";
import { notesFor } from "../GrammarNotes.js";
import { inline } from "../Markdown.js";
import { noteText } from "../wordcard/noteText.js";
import { hitsForTopic } from "./grammarMarks.js";
import { useReaderLeave } from "./readerReturn.js";
import { TopicActions } from "./TopicActions.js";

/** Lines shown before "More about this word". */
const VISIBLE = 3;

interface Line {
  key: string;
  text: string;
  topic: GrammarTopic | undefined;
}

/**
 * The lines for one word: the word-form explainer's notes (@app/core `explainWord`), then the
 * detector notes of topics the explainer did not cover; the plain "lemma: part of speech" line
 * only when nothing else is known. The clause's word order comes separately.
 */
export function wordGrammarLines(
  tokens: readonly AnalyzedToken[],
  index: number,
  hits: readonly GrammarHit[],
  article?: string,
): { lines: Line[]; order: Line | null } {
  const { notes, order } = explainWord(tokens, index, { hits, article });
  const toLine = (n: WordNote): Line => ({
    key: n.key,
    text: n.text,
    topic: n.topic ? grammarTopic(n.topic) : undefined,
  });
  const lines = notes.map(toLine);
  const covered = new Set([...notes, ...(order ? [order] : [])].map((n) => n.topic));
  for (const { topic, note } of notesFor(hitsAtToken(hits, index))) {
    if (!covered.has(topic.id)) lines.push({ key: `hit.${topic.id}`, text: note, topic });
  }
  const real = lines.filter((l) => l.key !== "plain");
  return { lines: real.length > 0 ? real : lines, order: order ? toLine(order) : null };
}

/** The chosen topic at this word: its note and all words of its hit, or null outside its hits. */
export function ruleFor(
  hits: readonly GrammarHit[],
  index: number,
  topicId: string,
): { topic: GrammarTopic; note: string; tokens: readonly number[] } | null {
  const topic = grammarTopic(topicId);
  const hit = topic && hitsForTopic(hits, topic).find((h) => h.tokens.includes(index));
  return topic && hit ? { topic, note: hit.note, tokens: hit.tokens } : null;
}

/**
 * The note that says the topic's rule for this word: the card's own line of that topic where it
 * has one, else the note of the hit.
 */
export function ruleNote(
  tokens: readonly AnalyzedToken[],
  index: number,
  hits: readonly GrammarHit[],
  article: string | undefined,
  rule: { topic: GrammarTopic; note: string },
): string {
  const { lines, order } = wordGrammarLines(tokens, index, hits, article);
  const own = [...lines, ...(order ? [order] : [])].find((l) => l.topic?.id === rule.topic.id);
  return own?.text ?? rule.note;
}

/** The chosen topic's rule, under the sentence of a phone's card: the topic and what it says. */
export function RuleRow({ topic, note }: { topic: GrammarTopic; note: string }) {
  const leave = useReaderLeave();
  return (
    <div className="wc-rule" data-wc-after>
      <Link
        to="/grammar/$topic"
        params={{ topic: topic.id }}
        onClick={() => leave?.(topic.id)}
        aria-label={`Open the topic: ${topic.title}`}
      >
        <span>{topic.title}</span>
        <ChevronRight size={18} aria-hidden />
      </Link>
      <p>{noteText(note)}</p>
    </div>
  );
}

/**
 * The section Grammar of the word card's Word tab: 1–3 short lines on why the word has this
 * form, the word order of its clause for a finite verb, each with its topic page and (when the
 * topic occurs in the text) "Show in the text". Further lines and the topic rules are collapsed.
 * The line of the topic `first` leads, without "Show in the text": it is shown already. With
 * `above` it stands in the card's `RuleRow`, and not here again.
 */
export function WordGrammar({
  tokens,
  index,
  hits,
  article,
  onFocus,
  first,
  above = false,
}: {
  tokens: readonly AnalyzedToken[];
  index: number;
  hits: readonly GrammarHit[];
  article?: string | undefined;
  onFocus: (topic: GrammarTopic) => void;
  first?: string | undefined;
  above?: boolean;
}) {
  const all = useMemo(
    () => wordGrammarLines(tokens, index, hits, article),
    [tokens, index, hits, article],
  );
  const whole = [...all.lines, ...(all.order ? [all.order] : [])];
  const lead = first ? whole.find((l) => l.topic?.id === first) : undefined;
  const rest = all.lines.filter((l) => l !== lead);
  const lines = lead && !above ? [lead, ...rest] : rest;
  const order = all.order === lead ? null : all.order;
  if (whole.length === 0) return null;
  const shown = lines.slice(0, VISIBLE);
  const more = lines.slice(VISIBLE);
  const topics = whole
    .map((l) => l.topic)
    .filter((t, i, all): t is GrammarTopic => !!t && all.findIndex((x) => x?.id === t.id) === i);

  const row = (l: Line, cls = "") => (
    <li key={l.key} className={`word-grammar-line ${cls}`}>
      <p>{noteText(l.text)}</p>
      {l.topic ? (
        <TopicActions
          id={l.topic.id}
          title={l.topic.title}
          onShow={
            l !== lead && hitsForTopic(hits, l.topic).length > 0
              ? () => l.topic && onFocus(l.topic)
              : undefined
          }
        />
      ) : null}
    </li>
  );

  return (
    <section className="word-grammar" aria-label="Grammar of this word">
      <h3>Grammar</h3>
      <ul className="word-grammar-list">
        {shown.map((l) => row(l))}
        {order ? row(order, "word-grammar-order") : null}
      </ul>
      {more.length > 0 || topics.length > 0 ? (
        <details className="word-grammar-more">
          <summary>
            <ChevronRight size={14} aria-hidden /> More about this word
          </summary>
          {more.length > 0 ? (
            <ul className="word-grammar-list">{more.map((l) => row(l))}</ul>
          ) : null}
          <dl>
            {topics.map((t) => (
              <div key={t.id}>
                <dt>
                  {t.title} <span className="word-grammar-level">{t.level}</span>
                </dt>
                <dd>{inline(t.summary)}</dd>
              </div>
            ))}
          </dl>
        </details>
      ) : null}
    </section>
  );
}
