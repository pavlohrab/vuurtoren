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
import { type GrammarTopic, grammarTopic, topicForHit } from "@app/content";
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

/** The chosen topic at this word: all words of its hit and what found it, or null outside its hits. */
export function ruleFor(
  hits: readonly GrammarHit[],
  index: number,
  topicId: string,
): { topic: GrammarTopic; note: string; tokens: readonly number[]; detector: string } | null {
  const topic = grammarTopic(topicId);
  const hit = topic && hitsForTopic(hits, topic).find((h) => h.tokens.includes(index));
  return topic && hit ? { topic, note: hit.note, tokens: hit.tokens, detector: hit.topic } : null;
}

/**
 * The lines for one word: the word-form explainer's notes (@app/core `explainWord`), then the
 * detector notes of topics the explainer did not cover; the plain "lemma: part of speech" line
 * only when nothing else is known. The clause's word order comes separately.
 *
 * `lead` is the line of the topic `first`, where the word is in one of its hits, and it is not
 * among the others. Several topics can share a detector (The verb bracket has the hits of
 * Separable verbs too): a topic without a line of its own takes over the line of its detector.
 * `over` is the other topic whose line that was, so the card can still name it.
 */
export function wordGrammarLines(
  tokens: readonly AnalyzedToken[],
  index: number,
  hits: readonly GrammarHit[],
  article?: string,
  first?: string,
): { lead: Line | null; lines: Line[]; order: Line | null; over?: GrammarTopic | undefined } {
  const { notes, order: clause } = explainWord(tokens, index, { hits, article });
  const toLine = (n: WordNote): Line => ({
    key: n.key,
    text: n.text,
    topic: n.topic ? grammarTopic(n.topic) : undefined,
  });
  const lines = notes.map(toLine);
  const order = clause ? toLine(clause) : null;
  const covered = new Set([...notes, ...(clause ? [clause] : [])].map((n) => n.topic));
  for (const { topic, note } of notesFor(hitsAtToken(hits, index))) {
    if (!covered.has(topic.id)) lines.push({ key: `hit.${topic.id}`, text: note, topic });
  }
  const real = lines.filter((l) => l.key !== "plain");
  const shown = real.length > 0 ? real : lines;
  const rule = first ? ruleFor(hits, index, first) : null;
  if (!rule) return { lead: null, lines: shown, order };
  const all = [...shown, ...(order ? [order] : [])];
  const of = (id: string | undefined) => all.find((l) => l.topic && l.topic.id === id);
  const own = of(rule.topic.id) ?? of(topicForHit(rule.detector)?.id);
  return {
    lead: { key: `rule.${rule.topic.id}`, text: own?.text ?? rule.note, topic: rule.topic },
    lines: shown.filter((l) => l !== own),
    order: order === own ? null : order,
    over: own?.topic?.id === rule.topic.id ? undefined : own?.topic,
  };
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
 * The line of the topic `first` leads. It is shown in the text already, so neither it nor a topic
 * with the same hits has "Show in the text". With `above` it stands in the card's `RuleRow`, and
 * not here again.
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
  const { lead, lines, order, over } = useMemo(
    () => wordGrammarLines(tokens, index, hits, article, first),
    [tokens, index, hits, article, first],
  );
  const whole = [...(lead ? [lead] : []), ...lines, ...(order ? [order] : [])];
  if (whole.length === 0) return null;
  const listed = lead && !above ? [lead, ...lines] : lines;
  const shown = listed.slice(0, VISIBLE);
  const more = listed.slice(VISIBLE);
  const topics = [lead?.topic, over, ...whole.map((l) => l.topic)].filter(
    (t, i, all): t is GrammarTopic => !!t && all.findIndex((x) => x?.id === t.id) === i,
  );
  const inText = lead?.topic ? hitsForTopic(hits, lead.topic) : [];
  /** Show in the text would change something there. */
  const canShow = (topic: GrammarTopic) => {
    const its = hitsForTopic(hits, topic);
    return its.length !== inText.length || its.some((h, k) => h !== inText[k]);
  };

  const row = (l: Line, cls = "") => (
    <li key={l.key} className={`word-grammar-line ${cls}`}>
      <p>{noteText(l.text)}</p>
      {l.topic ? (
        <TopicActions
          id={l.topic.id}
          title={l.topic.title}
          onShow={canShow(l.topic) ? () => l.topic && onFocus(l.topic) : undefined}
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
                  <TopicActions id={t.id} title={t.title}>
                    <span className="word-grammar-level">{t.level}</span>
                  </TopicActions>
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
