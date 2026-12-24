import { useMutation } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { Sparkles } from "lucide-react";
import type { SentenceTurn } from "@app/ai";
import { Button, Input, Spinner } from "@app/ui";
import type { ExplainGrammar } from "../services/aiTypes.js";
import { TopicActions } from "./reader/TopicActions.js";

/** A grammar topic found in the sentence. */
export interface SentenceGrammar extends ExplainGrammar {
  id: string;
  /** Nearly every text has it, and the reader does not mark it: it comes last, muted. */
  frequent?: boolean;
}
import { useServices } from "../services/context.js";
import { errorText } from "../services/errors.js";
import { Markdown } from "./Markdown.js";
import { useAIReady } from "./StoryForm.js";
import { noteText } from "./wordcard/noteText.js";

/**
 * The word sheet's Sentence tab: the grammar found in the sentence, and "Explain this sentence"
 * as a short chat. The explanation and the answers are formatted (headings, bold, lists); the
 * learner can ask follow-up questions about the same sentence. Nothing is kept: a new sentence
 * starts clean.
 */
export function SentencePanel({
  sentence,
  translation,
  grammar,
  frame,
  text,
  onFocusTopic,
}: {
  sentence: string | null | undefined;
  /** The sentence's English, shown with it (the tab has it too, not only the card). */
  translation?: string | null | undefined;
  /** Grammar detected in the sentence: listed, and sent along as context. */
  grammar?: SentenceGrammar[];
  /** "Show in the text": mark the topic all through the text (the margin mark does the same). */
  onFocusTopic?: (id: string) => void;
  /** The sentence part by part (the reader's SentenceFrameView), shown first. */
  frame?: ReactNode;
  /** The sentence and its English drawn by the caller (the Sentence tab links their words). */
  text?: ReactNode;
}) {
  if (!sentence) return <p className="k-hint">No sentence for this word.</p>;
  // Keyed by sentence so a new selection starts clean.
  return (
    <>
      {text ?? (
        <div className="sentence-panel-text">
          <p lang="nl">{sentence}</p>
          {translation ? <p lang="en">{translation}</p> : null}
        </div>
      )}
      {frame}
      <SentenceChat
        key={sentence}
        sentence={sentence}
        grammar={grammar ?? []}
        inReader={!!frame}
        {...(onFocusTopic ? { onFocusTopic } : {})}
      />
    </>
  );
}

function SentenceChat({
  sentence,
  grammar,
  inReader,
  onFocusTopic,
}: {
  sentence: string;
  grammar: SentenceGrammar[];
  inReader: boolean;
  onFocusTopic?: (id: string) => void;
}) {
  const services = useServices();
  const ready = useAIReady();
  const [turns, setTurns] = useState<SentenceTurn[]>([]);
  const [question, setQuestion] = useState("");
  const explain = useMutation({
    mutationFn: () =>
      services.aiExplainSentence(
        sentence,
        grammar.map(({ title, note }) => ({ title, note })),
      ),
  });
  const ask = useMutation({
    mutationFn: (q: string) => services.aiAskAboutSentence(sentence, explain.data ?? "", turns, q),
    onSuccess: (answer, q) => setTurns((t) => [...t, { question: q, answer }]),
    onError: (_e, q) => setQuestion((d) => d || q),
  });
  const topic = (g: SentenceGrammar) => (
    <li key={g.id}>
      <p>{noteText(g.note)}</p>
      <TopicActions
        id={g.id}
        title={g.title}
        onShow={onFocusTopic ? () => onFocusTopic(g.id) : undefined}
      />
    </li>
  );
  const frequent = grammar.filter((g) => g.frequent);
  const marked = grammar.filter((g) => !g.frequent);
  return (
    <div className="sentence-panel">
      {grammar.length > 0 ? (
        <section className="wc-section">
          <h3>Grammar in this sentence</h3>
          {marked.length ? <ul className="sentence-grammar">{marked.map(topic)}</ul> : null}
          {frequent.length ? (
            <div className="sentence-frequent">
              <p>Common in every text</p>
              <ul className="sentence-grammar">{frequent.map(topic)}</ul>
            </div>
          ) : null}
        </section>
      ) : null}
      {!ready ? null : !explain.data ? (
        <Button onClick={() => explain.mutate()} busy={explain.isPending}>
          {explain.isPending ? <Spinner label="Explaining" /> : null}
          {explain.isPending || inReader ? null : <Sparkles size={16} aria-hidden />}
          Explain this sentence
        </Button>
      ) : (
        <div className={inReader ? "sentence-chat wc-section" : "sentence-chat"} aria-live="polite">
          <div className="sentence-answer">
            <Markdown source={explain.data} />
          </div>
          {turns.map((t, i) => (
            <div key={i} className="sentence-turn">
              <p className="sentence-question">{t.question}</p>
              <div className="sentence-answer">
                <Markdown source={t.answer} />
              </div>
            </div>
          ))}
          {ask.isPending ? (
            <div className="sentence-turn">
              <p className="sentence-question">{ask.variables}</p>
              <Spinner label="Thinking" />
            </div>
          ) : null}
          <form
            className="sentence-ask"
            onSubmit={(e) => {
              e.preventDefault();
              const q = question.trim();
              if (!q || ask.isPending) return;
              setQuestion("");
              ask.mutate(q);
            }}
          >
            <Input
              aria-label="Ask about this sentence"
              placeholder={inReader ? "Ask about this sentence" : "Ask about this sentence…"}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
            />
            <Button type="submit" busy={ask.isPending} disabled={!question.trim()}>
              Ask
            </Button>
          </form>
        </div>
      )}
      {explain.isError || ask.isError ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          {errorText(explain.error ?? ask.error)}
        </p>
      ) : null}
    </div>
  );
}
