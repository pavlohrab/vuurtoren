/**
 * AI stories (docs/ai.md, Stories): a short Dutch text written for the learner, kept to the
 * words they know and working in a few target words.
 *
 * 1. One request with level, 200-400 relevant known lemmas, the target words, an optional
 *    grammar topic and style; JSON answer {title, text, used_targets}.
 * 2. The text is analysed and its coverage computed with the reader's matcher (target words
 *    count as known: they are meant to be new).
 * 3. Below the threshold: exactly ONE rewrite naming the offending words; it is kept only if
 *    coverage does not drop.
 * 4. Target words are checked in the analysed text (lemma match), not taken from the model's
 *    own `used_targets` claim.
 */
import type { AnalyzedToken, LearnerModel } from "@app/core";
import { normalizeKey } from "@app/core";
import { type CoverageReport, coverageReport, findTargets } from "./coverage.js";
import { applyEdits, buildEditorPrompt, parseEditorAnswer } from "./editor.js";
import { extractJson } from "./json.js";
import { addUsage, asString } from "./util.js";
import type { AIProvider, ChatMessage, SystemPrompt, Usage } from "./types.js";

export type StoryLength = "short" | "medium" | "long" | "xl" | "xxl";
export type StoryStyle = "story" | "dialogue" | "news" | "letter";

/** Approximate word counts per length. */
export const STORY_WORDS: Record<StoryLength, number> = {
  short: 150,
  medium: 400,
  long: 900,
  // AI5: checked on Sonnet 5.5, gpt-6.2-sol and gpt-6-luna; a long one takes a few minutes.
  xl: 1500,
  xxl: 2400,
};

/**
 * The share of the story's words (0–1) that are the learner's learning words (the targets,
 * repeated) and words new to them. The rest are words they know.
 */
export interface StoryMix {
  learning: number;
  fresh: number;
}

export interface StorySetup {
  /** The topic; empty: the model chooses one. */
  topic: string;
  length: StoryLength;
  style?: StoryStyle;
  /** About how many lemmas the learner knows. */
  vocabEstimate: number;
  /** Relevant known lemmas (see `selectKnownLemmas`). */
  knownLemmas: string[];
  /** Words the story should use (new or shaky words). */
  targetWords: string[];
  /** A grammar construction to feature, e.g. {title: "Inversion", summary: "..."}. */
  grammar?: { title: string; summary?: string };
  /** How many learning and new words; without it, only known words plus the targets. */
  mix?: StoryMix;
  /** The learner's own note for the writer (tone, setting, …). */
  notes?: string;
  /** Check the Dutch (AI3): one more call in which an editor fixes what reads wrong. */
  checkDutch?: boolean;
  /** Extra rules for the writer (uncached part) and the editor (under "## Also"). */
  extraRules?: string;
}

export interface StoryDeps {
  provider: AIProvider;
  /** Analyse Dutch text (NLP server). May throw: coverage and the target check are then skipped. */
  analyze: (text: string) => Promise<AnalyzedToken[]>;
  model: LearnerModel;
  /** Coverage below this triggers the one rewrite. Default 0.95. */
  threshold?: number;
  /** Called between steps, for a progress line. */
  onProgress?: (step: "writing" | "checking" | "rewriting" | "editing") => void;
  signal?: AbortSignal;
}

export interface StoryResult {
  title: string;
  text: string;
  /** Target words the model says it used (its claim). */
  claimedTargets: string[];
  /** Target words found in the analysed text (null when analysis was unavailable). */
  foundTargets: string[] | null;
  /** Target words that are not in the text (empty when analysis was unavailable). */
  missingTargets: string[];
  /** Coverage of the final text, or null when analysis was unavailable. */
  coverage: number | null;
  /** Unknown lemmas left in the final text (target words excluded). */
  unknown: string[];
  rewritten: boolean;
  /** Edits the editor made (Check the Dutch); 0 when it passed, was off or was not kept. */
  edits: number;
  /** Check the Dutch asked for a rewrite and it was kept (AI3b). */
  revised: boolean;
  /** The model did not return valid JSON; `text` is its raw answer. */
  parseFailed: boolean;
  usage: Usage;
}

/** Most offending words named in the rewrite request. */
const MAX_NAMED = 40;

const FORMAT_NAME: Record<StoryStyle, string> = {
  story: "story",
  dialogue: "dialogue",
  news: "news article",
  letter: "personal letter or email",
};

/**
 * The writer's rules (AI2, feedback-follow-up.md "Full writer prompt"): how the Dutch should
 * read, the four formats, the learner's vocabulary, an example and a last check. The same for
 * every request, so a provider can cache it.
 */
const WRITER_RULES = `## What to write

Write the title and text in contemporary Dutch. Follow the requested
format, topic, and approximate length. If the topic is empty, choose a
concrete situation an adult reader can understand quickly.

Write for the learner's level. Use the vocabulary list and the learner's
known level as your guide. If the level is missing, use the vocabulary
provided to judge what the reader can follow.

## How the Dutch should read

Use ordinary Dutch expressions as a unit. People say een afspraak maken,
de trein nemen, and op iemand wachten. Keep the verb and preposition or
other words that belong together. If an expression is a little difficult,
make the rest of the sentence easier.

Use concrete actions. When someone misses a train, let us see them reach
the platform as the train leaves. Give the reader enough detail to follow
what happens, then move on when the action or dialogue has made the point.

Keep most sentences easy to follow. Vary how they begin. A sentence can
start with the person, the time, or the place when that makes the scene
clearer. Join closely related ideas with familiar words such as en, maar,
omdat, or dus when the learner can follow the connection. Use a short
sentence on its own when it gives an action or reaction room to land.

Use normal Dutch word order. Check the finite verb after an opening like
Na het werk, and check separable verbs in the construction you actually
use. For example:
- Na het werk belt Noor haar broer.
- Ze belt hem op.
- Ze wil hem opbellen.
- Ze probeert hem op te bellen.

Keep pronoun references clear. Use a person's name again when two
people could be meant by hij or ze. Keep the narrative tense consistent,
with changes in tense where the meaning calls for them.

Put related actions in the same paragraph. Start a new paragraph when
the focus changes or when a new speaker takes a turn in a story.

## Follow the chosen format

Story
Give a character a concrete goal. Let actions and dialogue move the
scene forward. A small problem or choice can carry a short story.
Let the ending follow from what happened.

Dialogue
Give the speakers a reason to talk. Each reply should respond to what
was just said or give the other person something to respond to.
Use short replies when the situation makes the meaning clear.
Put each speaker's turn on its own line in the form Name: text.

News article
Lead with what happened. Add when, where, and who was affected when
those details help the reader. Use the supplied facts for a real event.
If the exercise calls for an invented event, make it clear that it is
fictional.

Personal letter or email
Make the reason for writing clear early. Match the greeting and wording
to the relationship. If the writer wants a reply or an action, make
clear what they are asking for.

## Use the learner's vocabulary

Build the text mainly from the supplied vocabulary and very common Dutch
words. Use normal inflections and separable forms of the words in the
list. Ordinary names and numbers may appear when they help the reader.

Use each practice word at least once, in the intended sense if one is
given. The reader should be able to work out the meaning from what
happens. Use the word again when a later sentence offers a useful second
context. Treat the suggested shares as targets.

If a practice word feels forced, change the situation or the action so
the word has a reason to be there. For example, to practise verzetten
in the sense of rescheduling, give a character an appointment they can
no longer make and a reason to call.

When the request allows new words, choose a few common, useful words close
to the learner's level. Make their meaning clear through the situation.
Bring those words back naturally if there is room. When the request
calls for zero new words, simplify the scene to fit the vocabulary.

If a grammar point is supplied, use it in a few natural places where it
helps express what the characters mean. Include it in the text itself.
If the learner asks for a particular tone or setting, work it into the
text while keeping the Dutch accessible.

## Example

This example shows how an A2 story can connect time, action, and dialogue.
Use it as a guide to the level and rhythm.

<example>
Request: A2 story about rescheduling an appointment.
Practice word: verzetten, meaning to reschedule.

Om negen uur krijgt Noor een bericht. Haar trein komt pas over
een half uur. Om half tien moet ze bij de tandarts zijn, dus
ze belt de praktijk.

‘Kan ik mijn afspraak verzetten?’ vraagt ze.
‘Morgen om tien uur hebben we nog plek.’
‘Dat kan. Bedankt.’

Noor zet de nieuwe afspraak meteen in haar agenda.
</example>

Write a new text for the request above, with its own setting,
wording, and details.

## Check the draft before returning it

Read the text from beginning to end. Check that the reader can follow
who is doing what, that the Dutch sounds natural, and that each practice
word has the intended meaning. If a sentence is difficult because too
much is happening in it, simplify the action or split the sentence.

Return exactly one JSON object with these fields:

{
  "title": "a short Dutch title",
  "text": "the Dutch text with paragraph breaks represented as \\n\\n",
  "used_targets": ["only practice words actually used in the text, listed in their supplied dictionary form"]
}`;

/** The system prompt of a story request: the request block, then the writer's rules (AI2). */
export function buildStoryPrompt(s: StorySetup): SystemPrompt {
  const shares = s.mix;
  const request = [
    "<request>",
    `Format: ${FORMAT_NAME[s.style ?? "story"]}`,
    `Topic: ${s.topic.trim()}`,
    `Approximate length: ${STORY_WORDS[s.length]} words`,
    `Estimated vocabulary size: ${s.vocabEstimate}`,
    `Learner vocabulary: ${s.knownLemmas.join(", ")}`,
    `Practice words: ${s.targetWords.join(", ")}`,
    `Suggested share of practice-word occurrences: ${shares ? pct(shares.learning) : "use each at least once"}`,
    `Suggested share of new-word occurrences: ${shares ? pct(shares.fresh) : "0% (no new words)"}`,
    `Grammar to practise: ${s.grammar ? `${s.grammar.title}${s.grammar.summary ? ` (${s.grammar.summary})` : ""}` : ""}`,
    `Learner's notes: ${s.notes?.trim().slice(0, 500) ?? ""}`,
    "</request>",
  ];
  const cached = `${request.join("\n")}\n\n${WRITER_RULES}`;
  return s.extraRules ? { cached, extra: s.extraRules } : { cached };
}

const pct = (share: number) => `${Math.round(share * 100)}%`;

/** Validate the model's JSON. Invalid JSON: the raw text becomes the story (never lose a paid answer). */
export function parseStory(
  text: string,
  fallbackTitle: string,
): { ok: boolean; title: string; text: string; usedTargets: string[] } {
  const j = extractJson(text);
  const body = j ? asString(j["text"] ?? j["story"]) : "";
  if (!j || !body) {
    return { ok: false, title: fallbackTitle, text: text.trim(), usedTargets: [] };
  }
  const used = Array.isArray(j["used_targets"])
    ? j["used_targets"].filter((x): x is string => typeof x === "string").map((x) => x.trim())
    : [];
  return { ok: true, title: asString(j["title"]) || fallbackTitle, text: body, usedTargets: used };
}

/**
 * Rough token estimate for a story request (prompt + answer, one rewrite included), and the
 * editor's call when Check the Dutch is on (its rules and the draft in, the edits out).
 */
export function estimateStoryTokens(s: Pick<StorySetup, "length" | "knownLemmas" | "checkDutch">): {
  input: number;
  output: number;
} {
  const prompt = 350 + s.knownLemmas.length * 3;
  const answer = Math.round(STORY_WORDS[s.length] * 1.8) + 60;
  // A rewrite resends the prompt plus the first answer.
  const editor = s.checkDutch
    ? { input: 900 + answer, output: Math.round(answer * 0.3) + 100 }
    : null;
  return {
    input: prompt * 2 + answer + (editor?.input ?? 0),
    output: answer * 2 + (editor?.output ?? 0),
  };
}

/** Write one story: ask, check coverage and target words, rewrite once if needed. */
export async function generateStory(deps: StoryDeps, setup: StorySetup): Promise<StoryResult> {
  const threshold = deps.threshold ?? 0.95;
  const system = buildStoryPrompt(setup);
  const targetKeys = setup.targetWords.map(normalizeKey).filter(Boolean);
  const allowed = new Set(targetKeys);
  const fallbackTitle = setup.topic.trim() || "Verhaal";
  const words = STORY_WORDS[setup.length];
  // Room for the story in JSON plus a model's thinking: a short story still gets 4,096.
  const maxTokens = Math.max(4096, Math.round(words * 6));
  let usage: Usage = { inputTokens: 0, outputTokens: 0, cachedTokens: 0 };

  const request: ChatMessage = {
    role: "user",
    content: setup.topic.trim()
      ? `Write the text now. Topic: ${setup.topic.trim()}.`
      : "Write the text now, on a topic you choose.",
  };
  const ask = async (messages: ChatMessage[]) => {
    const res = await deps.provider.chat({
      system,
      messages,
      json: true,
      maxTokens,
      ...(deps.signal ? { signal: deps.signal } : {}),
    });
    usage = addUsage(usage, res.usage);
    return { raw: res.text, parsed: parseStory(res.text, fallbackTitle) };
  };
  const check = async (
    text: string,
  ): Promise<{ report: CoverageReport; found: string[] } | null> => {
    try {
      const tokens = await deps.analyze(text);
      return {
        report: coverageReport(tokens, deps.model, allowed),
        found: [...findTargets(tokens, targetKeys).keys()],
      };
    } catch {
      return null; // NLP server down: keep the story, skip the checks
    }
  };

  deps.onProgress?.("writing");
  const first = await ask([request]);
  let final = first.parsed;
  deps.onProgress?.("checking");
  let checked = final.ok ? await check(final.text) : null;
  let rewritten = false;

  const missingIn = (c: { found: string[] }) => targetKeys.filter((k) => !c.found.includes(k));
  const tooHard = (c: { report: CoverageReport }) =>
    c.report.coverage < threshold && c.report.unknown.length > 0;
  // One rewrite when the text is too hard, or when a practice word is missing (AI1): a story
  // for practising words that leaves one out has missed its point.
  if (final.ok && checked && (tooHard(checked) || missingIn(checked).length > 0)) {
    rewritten = true;
    deps.onProgress?.("rewriting");
    const missing = missingIn(checked);
    const hard = tooHard(checked);
    const second = await ask([
      request,
      { role: "assistant", content: first.raw },
      {
        role: "user",
        content:
          (hard
            ? `The text used words outside my vocabulary: ${checked.report.unknown.slice(0, MAX_NAMED).join(", ")}. ` +
              "Rewrite it with simpler words I know; keep the story, its length and the target words" +
              (missing.length ? ` (also use: ${missing.join(", ")})` : "")
            : `The text left out these target words: ${missing.join(", ")}. ` +
              "Rewrite it so it uses each of them, in any form; keep the story, its length and the simple words") +
          ". Answer with the same JSON object only.",
      },
    ]);
    if (second.parsed.ok) {
      const c2 = await check(second.parsed.text);
      // Keep the rewrite when it has more of the targets or easier words, and its coverage
      // stays in the band (at least the threshold, or no lower than before).
      const inBand =
        c2 && c2.report.coverage >= Math.min(threshold, checked.report.coverage) - 0.01;
      const better =
        c2 &&
        (missingIn(c2).length < missing.length ||
          (missingIn(c2).length === missing.length &&
            c2.report.coverage >= checked.report.coverage));
      if (c2 && inBand && better) {
        final = second.parsed;
        checked = c2;
      }
    }
  }

  // Check the Dutch (AI3): exact edits on the draft, kept when the local checks still hold.
  let edits = 0;
  let revised = false;
  if (setup.checkDutch && final.ok) {
    deps.onProgress?.("editing");
    const res = await deps.provider.chat({
      system: buildEditorPrompt({
        format: FORMAT_NAME[setup.style ?? "story"],
        level: `about ${setup.vocabEstimate} words`,
        practiceWords: setup.targetWords,
        ...(setup.grammar ? { grammar: setup.grammar.title } : {}),
        localChecks: checked ? missingIn(checked).map((k) => `missing practice word: ${k}`) : [],
        draft: final.text,
        ...(setup.extraRules ? { extra: setup.extraRules } : {}),
      }),
      messages: [{ role: "user", content: "Review the draft now." }],
      json: true,
      // Room for many edits on a long text (AI5: 4,500 cut Sonnet's answer on 1,500 words).
      maxTokens: Math.max(4096, Math.round(words * 6)),
      ...(deps.signal ? { signal: deps.signal } : {}),
    });
    usage = addUsage(usage, res.usage);
    const answer = parseEditorAnswer(res.text);
    // AI3b: the editor says edits can't fix it: the writer rewrites once with what it found,
    // kept on the same terms as edits (no practice word lost, the level held).
    if (answer?.status === "rewrite_needed") {
      const problems = [
        ...answer.issues,
        ...answer.edits.map((e) => e.reason).filter(Boolean),
      ].slice(0, 8);
      deps.onProgress?.("rewriting");
      const again = await ask([
        request,
        { role: "assistant", content: JSON.stringify({ title: final.title, text: final.text }) },
        {
          role: "user",
          content:
            `An editor read the text and found problems that need a rewrite${problems.length ? `: ${problems.join("; ")}` : ""}. ` +
            "Rewrite it to fix them; keep the story, its length, the practice words and the simple words. Answer with the same JSON object only.",
        },
      ]);
      if (again.parsed.ok) {
        const c4 = await check(again.parsed.text);
        const keeps =
          !checked ||
          (c4 &&
            missingIn(c4).length <= missingIn(checked).length &&
            c4.report.coverage >= Math.min(threshold, checked.report.coverage) - 0.01);
        if (keeps) {
          final = again.parsed;
          if (c4) checked = c4;
          rewritten = true;
          revised = true;
        }
      }
    }
    if (answer?.status === "edit" && answer.edits.length) {
      const { text, applied } = applyEdits(final.text, answer.edits);
      if (applied.length) {
        const c3 = await check(text);
        const keeps =
          !checked ||
          (c3 &&
            missingIn(c3).length <= missingIn(checked).length &&
            c3.report.coverage >= Math.min(threshold, checked.report.coverage) - 0.01);
        if (keeps) {
          final = { ...final, text };
          if (c3) checked = c3;
          edits = applied.length;
        }
      }
    }
  }

  const found = checked ? checked.found : null;
  return {
    title: final.title,
    text: final.text,
    claimedTargets: final.usedTargets,
    foundTargets: found,
    missingTargets: found ? targetKeys.filter((k) => !found.includes(k)) : [],
    coverage: checked ? checked.report.coverage : null,
    unknown: checked ? checked.report.unknown : [],
    rewritten,
    edits,
    revised,
    parseFailed: !final.ok,
    usage,
  };
}
