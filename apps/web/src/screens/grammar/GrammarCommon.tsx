import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { type CefrLevel, GRAMMAR_GROUPS, type GrammarTopic } from "@app/content";
import type { TopicScore } from "@app/core";
import { useServices } from "../../services/context.js";
import { PRACTICE_NEEDS_SERVER, serverUnreachable } from "../../services/errors.js";
import type { GrammarOverview } from "../../services/types.js";
import { FREQUENT, practiceOffer } from "../../services/grammarLevels.js";
import { READY_STALE_MS, readyQuery } from "./topicReady.js";

export const LEVEL_LABEL: Record<CefrLevel, string> = {
  A1: "Beginner",
  A2: "Elementary",
  B1: "Intermediate",
  B2: "Upper intermediate",
  C1: "Advanced",
  C2: "Proficient",
};

/** One line per level on the learning path: what that stretch of the path covers. */
export const LEVEL_LINE: Record<CefrLevel, string> = {
  A1: "First sentences: the present tense, the verb in second place, de and het, pronouns and numbers.",
  A2: "The past and the future, separable verbs, adjective endings and clauses with the verb at the end.",
  B1: "Where niet goes, relative clauses, te-infinitives, er, the passive and the little words that add tone.",
  B2: "Verb clusters, the impersonal passive, participles as adjectives and linking adverbs.",
  C1: "Long phrases before a noun, conditions without als, formal and informal Dutch, and the Dutch of Flanders.",
  C2: "",
};

/** Ids of the topics whose practice was finished (synced across devices). */
export function usePractisedTopics() {
  const services = useServices();
  return useQuery({
    queryKey: ["grammar", "practised"],
    queryFn: () => services.practisedTopics(),
  });
}

export { practiceOffer };

/** True for a topic found in nearly every sentence: it shows no "Seen N times". */
export const frequent = (topic: GrammarTopic) =>
  topic.detects.length > 0 && topic.detects.every((d) => FREQUENT.has(d));

/** The topics' scores, read from this device. */
export function useGrammarScores() {
  const services = useServices();
  return useQuery({
    queryKey: ["grammar", "scores"],
    queryFn: () => services.grammarScores(),
    refetchOnMount: "always",
  });
}

/** How far the learner is with a topic. Empty until the scores are read, and with no Practice. */
export function topicState(
  topic: GrammarTopic,
  scores: Record<string, TopicScore> | undefined,
): string {
  if (!scores || practiceOffer(topic, false) !== "practise") return "";
  const score = scores[topic.id];
  if (!score?.answers) return "Not practiced yet";
  return score.state === "mastered" ? "Mastered" : `${score.percent}% right`;
}

/** A topic's name, with each ending such as "-en" or "-heid" kept on one line. */
export const topicName = (title: string) =>
  title.split(/(\(?-[^\s]*)/).map((part, i) =>
    i % 2 ? (
      <span key={i} style={{ whiteSpace: "nowrap" }}>
        {part}
      </span>
    ) : (
      part
    ),
  );

/** A text that goes on after a comma. */
export const small = (text: string): string => text.slice(0, 1).toLowerCase() + text.slice(1);

/** The level in bold, then the group and the state after commas. */
export function topicLine(t: { level: CefrLevel; state: string; group?: GrammarTopic["group"] }) {
  const group = GRAMMAR_GROUPS.find((g) => g.id === t.group)?.title;
  if (group)
    return (
      <>
        <b>{t.level}</b>, {group}
        {t.state ? `, ${small(t.state)}` : null}
      </>
    );
  return (
    <>
      <b>{t.level}</b>
      {t.state ? `, ${small(t.state)}` : null}
    </>
  );
}

/** True once the topic's session would have its five exercises (Practice shows only then). */
export function useTopicReady(topic: GrammarTopic | undefined) {
  const services = useServices();
  const query = topic ? readyQuery(services, topic) : null;
  return useQuery({
    queryKey: query?.queryKey ?? ["grammar", "ready", null],
    queryFn: query?.queryFn ?? (async () => false),
    staleTime: READY_STALE_MS,
    enabled: !!topic,
  });
}

/** Topic checks the index runs at once (each asks the server). */
const SCAN_AT_ONCE = 4;

/**
 * The first of `topics` that is ready for practice, checked a few at a time (each answer is shared
 * with the topic page), or null when none is. Waits while `topics` is undefined.
 */
export function useFirstReady(topics: readonly GrammarTopic[] | undefined) {
  const services = useServices();
  const client = useQueryClient();
  return useQuery({
    queryKey: ["grammar", "first-ready", topics?.map((t) => t.id) ?? null],
    queryFn: async () => {
      // A few checks at a time, in order: the first ready one by position wins.
      const list = topics ?? [];
      for (let i = 0; i < list.length; i += SCAN_AT_ONCE) {
        const batch = list.slice(i, i + SCAN_AT_ONCE);
        const ready = await Promise.all(
          batch.map((t) => client.fetchQuery(readyQuery(services, t)).catch(() => false)),
        );
        const at = ready.indexOf(true);
        if (at >= 0) return batch[at]!.id;
      }
      return null;
    },
    staleTime: READY_STALE_MS,
    enabled: !!topics,
  });
}

/** Hits of a topic page: the sum over the detectors it lists. */
export function topicCount(
  topic: GrammarTopic,
  overview: GrammarOverview | undefined,
): { hits: number; texts: number } | null {
  if (!overview) return null;
  let hits = 0;
  let texts = 0;
  for (const d of topic.detects) {
    hits += overview.counts[d] ?? 0;
    texts = Math.max(texts, overview.textCounts[d] ?? 0);
  }
  return { hits, texts };
}

export function useGrammarOverview() {
  const services = useServices();
  return useQuery({
    queryKey: ["grammar", "overview"],
    queryFn: () => services.grammarOverview(),
    staleTime: 60_000,
  });
}

/** `text` with the [start, end) spans in `marks` highlighted. */
export function MarkedSentence({ text, marks }: { text: string; marks: [number, number][] }) {
  const parts: ReactNode[] = [];
  let at = 0;
  const sorted = [...marks].sort((a, b) => a[0] - b[0]);
  for (const [s, e] of sorted) {
    if (s < at || e > text.length || s >= e) continue;
    if (s > at) parts.push(text.slice(at, s));
    parts.push(
      <mark key={s} className="grammar-mark">
        {text.slice(s, e)}
      </mark>,
    );
    at = e;
  }
  if (at < text.length) parts.push(text.slice(at));
  return <>{parts}</>;
}

/**
 * A Practice button that is not shown (its check runs, or the topic is not ready): an invisible
 * copy keeps the button's place, so nothing moves when the answer comes.
 */
export function PracticeWait({
  label,
  variant,
  size,
}: {
  label: string;
  variant: "primary" | "secondary";
  size?: "sm" | "lg";
}) {
  return (
    <span
      className={`k-btn k-btn--${variant}${size ? ` k-btn--${size}` : ""} grammar-practice-wait`}
      aria-hidden="true"
      style={{ visibility: "hidden" }}
    >
      {label}
    </span>
  );
}

const NEEDS_SENTENCES = "This topic needs more sentences before you can practice it.";

/** Why a topic has no session of five: the server, the AI provider, or too few sentences. */
export type NotReadyWhy = "unreachable" | "ai-failed" | "ai-could-help" | "read";

/** The line for `why`, on the topic page and in an empty topic session. */
export function NotReadyText({ why }: { why: NotReadyWhy }) {
  switch (why) {
    case "unreachable":
      return <>{PRACTICE_NEEDS_SERVER}</>;
    case "ai-failed":
      return (
        <>
          {NEEDS_SENTENCES} Your AI provider could not write them. Read a text that uses this topic,
          or try again later.
        </>
      );
    case "ai-could-help":
      return (
        <>
          {NEEDS_SENTENCES} Read a text that uses it, or{" "}
          <Link to="/settings" search={{ section: "ai" }} className="k-link topic-practice-link">
            choose an AI provider in Settings → AI settings
          </Link>
          .
        </>
      );
    case "read":
      return <>{NEEDS_SENTENCES} Read a text that uses it, then come back here.</>;
  }
}

/**
 * The Practice slot of a topic whose session would not reach five exercises: one line on why.
 * While the check runs, the invisible Practice keeps the slot's place.
 */
export function PracticeNotReady({
  check,
  label,
  variant,
  size,
}: {
  check: { isPending: boolean; error: unknown; data?: boolean | "needs-ai" | undefined };
  label: string;
  variant: "primary" | "secondary";
  size?: "lg";
}) {
  if (check.isPending)
    return <PracticeWait label={label} variant={variant} {...(size ? { size } : {})} />;
  return (
    <p className="topic-practice-note">
      <NotReadyText why={notReadyWhy(check.error, check.data)} />
    </p>
  );
}

/** Why from the ready check: it could not reach the server, or an AI provider would fill it. */
export function notReadyWhy(error: unknown, answer: boolean | "needs-ai" | undefined): NotReadyWhy {
  if (serverUnreachable(error)) return "unreachable";
  return answer === "needs-ai" ? "ai-could-help" : "read";
}

/** A topic without exercises: said in its row in the list, and on its page. */
export const ONLY_TO_READ = "Only to read";
