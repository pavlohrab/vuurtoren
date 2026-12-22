import type { LearnerModel, WordState } from "@app/core";
import { createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { describe, expect, it, vi } from "vitest";
import type { AISentenceReport } from "./aiTypes.js";
import { AICheckError } from "./errors.js";
import type { SentenceFill, SentenceNeed } from "./liveAI.js";
import { AI_WORDS_PER_SESSION, createLivePractice } from "./livePractice.js";
import type { PracticeData } from "@app/nlp-client";

const data: PracticeData = {
  forms: async () => ({}),
  sentences: async () => ({}),
  similar: async () => ({}),
  degraded: () => false,
};

async function setup(keys: [string, WordState][]) {
  const repo = await createRepository(await createNodeDriver(":memory:"));
  await repo.append({
    type: "AnkiSnapshotImported",
    lang: "nl",
    sources: ["Deck"],
    entries: keys.map(([key, state]) => ({
      key,
      state,
      pKnown: state === "known" ? 0.95 : 0.4,
      noteIds: [1],
      decks: ["Deck"],
      gloss: `${key} (en)`,
    })),
  });
  const fill = vi.fn<
    (lang: string, needs: SentenceNeed[], avoid: string[]) => Promise<SentenceFill>
  >(async (lang, needs) => {
    const sentences = needs.map((n) => [
      {
        text: `Dit is de ${n.lemma} hier.`,
        target: [10, 10 + n.lemma!.length] as [number, number],
        translation: "I see it.",
      },
    ]);
    // Like liveAI: persist what was accepted.
    for (const [k, n] of needs.entries()) {
      await repo.append({
        type: "SentencesGenerated",
        lang,
        key: n.key,
        sentences: sentences[k]!,
        rejected: 1,
        provider: "custom",
        model: "fake",
      });
    }
    return { sentences, accepted: needs.length, rejected: needs.length, requested: needs.length };
  });
  const practice = createLivePractice({
    repo,
    lang: async () => "nl",
    model: async () => (await repo.learnerModel("nl")) as LearnerModel,
    dictionary: async () => ({}),
    composeGlosses: (info) => ({ glosses: info?.gloss ? [info.gloss] : [], article: undefined }),
    data,
    aiSentences: { ready: () => true, fill },
  });
  return { repo, practice, fill };
}

describe("practice with AI sentences", () => {
  it("asks the AI for words without sentences (capped) without waiting; the next lesson uses them", async () => {
    const words: [string, WordState][] = Array.from({ length: 12 }, (_, i) => [
      `woord${String.fromCharCode(97 + i)}`,
      "learning",
    ]);
    const { practice, fill } = await setup(words);
    let report: AISentenceReport | null = null;
    const ex = await practice.startPractice({
      size: 20,
      aiSentences: true,
      onAISentences: (r) => (report = r),
    });
    expect(fill).toHaveBeenCalledTimes(1);
    const needs = fill.mock.calls[0]![1];
    expect(needs).toHaveLength(AI_WORDS_PER_SESSION);
    // the session's other targets are passed as words to avoid
    expect(fill.mock.calls[0]![2]).toEqual(needs.map((n) => n.key));
    // The lesson starts with the sentences on the device: the AI's come next time.
    expect(report).toEqual({ requested: 8, accepted: 0, rejected: 0, reused: 0 });
    const has = (list: typeof ex) =>
      list.some(
        (e) => e.prompt.sentence?.startsWith("Dit is de") || e.prompt.text.includes("Dit is de"),
      );
    expect(has(ex)).toBe(false);
    await fill.mock.results[0]!.value;

    // Second session: stored sentences are reused, the filled words are not asked again.
    fill.mockClear();
    let second: AISentenceReport | null = null;
    const next = await practice.startPractice({
      size: 20,
      aiSentences: true,
      onAISentences: (r) => (second = r),
    });
    expect(has(next)).toBe(true);
    const asked = fill.mock.calls.flatMap((c) => c[1].map((n) => n.key));
    expect(asked.filter((k) => needs.some((n) => n.key === k))).toEqual([]);
    expect(second!.reused).toBeGreaterThan(0);
  });

  it("does nothing without the option and leaves the session unchanged", async () => {
    const { practice, fill } = await setup([["fiets", "learning"]]);
    await practice.startPractice({ size: 5 });
    expect(fill).not.toHaveBeenCalled();
  });

  it("asks for grammar-topic sentences when the topic has few hits, and stores them for reuse", async () => {
    const { repo } = await setup([["fiets", "learning"]]);
    const fill = vi.fn(async (lang: string, needs: SentenceNeed[]): Promise<SentenceFill> => {
      // Five sentences, so the session has its five items.
      const s = [
        "Morgen ga ik naar school.",
        "Gisteren kocht hij een lamp.",
        "Vandaag werkt zij thuis.",
        "Straks eten wij soep.",
        "Daarna leest hij een krant.",
      ].map((text) => ({
        text,
        marks: [[0, text.indexOf(" ")]] as [number, number][],
        note: "verb second",
      }));
      await repo.append({
        type: "SentencesGenerated",
        lang,
        key: "",
        topic: needs[0]!.topicId!,
        sentences: s,
        provider: "custom",
        model: "fake",
      });
      return { sentences: [s], accepted: 5, rejected: 0, requested: 5 };
    });
    const practice = createLivePractice({
      repo,
      lang: async () => "nl",
      model: async () => repo.learnerModel("nl"),
      dictionary: async () => ({}),
      composeGlosses: () => ({ glosses: [], article: undefined }),
      data,
      topicMaterial: async () => ({ sentences: [], words: [] }),
      aiSentences: { ready: () => true, fill },
    });
    const opts = {
      detects: ["inversion"],
      kinds: ["scramble" as const],
      topicId: "inversion",
      aiSentences: true,
    };
    const ex = await practice.startTopicPractice(opts);
    expect(fill).toHaveBeenCalledTimes(1);
    expect(fill.mock.calls[0]![1]).toEqual([{ key: "", topicId: "inversion", existing: [] }]);
    expect(ex).toHaveLength(5);
    expect(ex.every((e) => e.kind === "scramble")).toBe(true);
    await practice.startTopicPractice(opts);
    expect(fill).toHaveBeenCalledTimes(1);
  });

  it("asks the AI for no sentences on a topic that practices only with the topic cloze", async () => {
    const { repo } = await setup([["fiets", "learning"]]);
    const fill = vi.fn(async (): Promise<SentenceFill> => ({
      sentences: [[]],
      accepted: 0,
      rejected: 0,
      requested: 1,
    }));
    const practice = createLivePractice({
      repo,
      lang: async () => "nl",
      model: async () => repo.learnerModel("nl"),
      dictionary: async () => ({}),
      composeGlosses: () => ({ glosses: [], article: undefined }),
      data,
      topicMaterial: async () => ({ sentences: [], words: [] }),
      aiSentences: { ready: () => true, fill },
    });
    const base = { detects: ["prepositions"], topicId: "prepositions", aiSentences: true };
    await practice.startTopicPractice({ ...base, kinds: ["topic-cloze"] });
    expect(fill).not.toHaveBeenCalled();
    await practice.startTopicPractice({ ...base, kinds: ["topic-cloze", "scramble"] });
    expect(fill).toHaveBeenCalledTimes(1);
  });

  it("an AI sentence's English is machine-made: no topic cloze, still a scramble", async () => {
    const { repo } = await setup([["fiets", "learning"]]);
    await repo.append({
      type: "SentencesGenerated",
      lang: "nl",
      key: "",
      topic: "prepositions",
      // Five sentences, so a scramble session has its five items.
      sentences: [
        ["De sleutels liggen op tafel.", "op", "The keys are on the table."],
        ["Wij wonen naast de bakker.", "naast", "We live next to the baker."],
        ["Hij loopt door het park.", "door", "He walks through the park."],
        ["De kat zit onder de tafel.", "onder", "The cat sits under the table."],
        ["Zij komt uit Spanje.", "uit", "She comes from Spain."],
      ].map(([text, mark, translation]) => {
        const at = text!.indexOf(` ${mark} `) + 1;
        return {
          text: text!,
          translation: translation!,
          marks: [[at, at + mark!.length]] as [number, number][],
          note: `«${mark}» links it.`,
        };
      }),
      provider: "custom",
      model: "fake",
    });
    const practice = createLivePractice({
      repo,
      lang: async () => "nl",
      model: async () => repo.learnerModel("nl"),
      dictionary: async () => ({}),
      composeGlosses: () => ({ glosses: [], article: undefined }),
      data,
      topicMaterial: async () => ({ sentences: [], words: [] }),
    });
    const base = { detects: ["prepositions"], topicId: "prepositions" };
    expect(await practice.startTopicPractice({ ...base, kinds: ["topic-cloze"] })).toEqual([]);
    const scramble = await practice.startTopicPractice({ ...base, kinds: ["scramble"] });
    expect(scramble.map((e) => e.kind)).toEqual(Array(5).fill("scramble"));
  });
});

describe("Use it: the AI cannot check", () => {
  it("writes no event, keeps the word due, and says it was the check that failed", async () => {
    const { repo } = await setup([["fiets", "learning"]]);
    const cause = new Error("No answer");
    const practice = createLivePractice({
      repo,
      lang: async () => "nl",
      model: async () => (await repo.learnerModel("nl")) as LearnerModel,
      dictionary: async () => ({}),
      composeGlosses: () => ({ glosses: [], article: undefined }),
      data,
      aiUse: { ready: () => true, check: async () => Promise.reject(cause) },
    });
    const before = await repo.events();
    const failed = await practice
      .answerExercise(
        {
          id: "fiets-use",
          kind: "use",
          skill: "form",
          key: "fiets",
          instruction: "Use it",
          prompt: { text: "fiets" },
          answer: "",
        },
        { exerciseId: "fiets-use", answer: "Ik fiets.", hintsUsed: 0, ms: 5 },
      )
      .catch((e: unknown) => e);
    expect(failed).toBeInstanceOf(AICheckError);
    expect((failed as AICheckError).cause).toBe(cause);
    expect(await repo.events()).toEqual(before);
  });
});

describe("Use it: the verdict arrives after the learner left", () => {
  const exercise = {
    id: "fiets-use",
    kind: "use",
    skill: "recall",
    key: "fiets",
    instruction: "Use it",
    prompt: { text: "fiets" },
    answer: "fiets",
  } as const;
  const attempt = { exerciseId: "fiets-use", answer: "Ik fiets.", hintsUsed: 0, ms: 5 };
  const verdict = { verdict: "right" as const, keys: [], wrongKeys: [] };

  it("still saves another kind of answer when the learner leaves at once", async () => {
    const { repo, practice } = await setup([["fiets", "learning"]]);
    const left = new AbortController();
    left.abort();
    await practice.answerExercise(
      { ...exercise, id: "fiets-typed", kind: "cloze-typed" },
      attempt,
      left.signal,
    );
    expect(await repo.practiceLog("nl", 10)).toHaveLength(1);
  });

  it.each([false, true])(
    "writes nothing, and the sentence sent again is graded once (topic session: %s)",
    async (fromTopic) => {
      const { repo } = await setup([["fiets", "learning"]]);
      const signals: (AbortSignal | undefined)[] = [];
      let answer!: () => void;
      const practice = createLivePractice({
        repo,
        lang: async () => "nl",
        model: async () => (await repo.learnerModel("nl")) as LearnerModel,
        dictionary: async () => ({}),
        composeGlosses: () => ({ glosses: [], article: undefined }),
        data,
        aiUse: {
          ready: () => true,
          // A check that answers when told to, whatever the signal says.
          check: (_ask, signal) => {
            signals.push(signal);
            return new Promise((r) => (answer = () => r(verdict)));
          },
        },
      });
      const x = { ...exercise, ...(fromTopic ? { fromTopic: true as const } : {}) };
      const before = await repo.events();
      const left = new AbortController();
      const late = practice.answerExercise(x, attempt, left.signal).catch((e: unknown) => e);
      await vi.waitFor(() => expect(signals).toEqual([left.signal]));
      left.abort();
      answer();
      expect(await late).toMatchObject({ name: "AICheckError" });
      expect(await repo.events()).toEqual(before);

      const again = practice.answerExercise(x, attempt, new AbortController().signal);
      await vi.waitFor(() => expect(signals).toHaveLength(2));
      answer();
      await again;
      expect(await repo.practiceLog("nl", 10)).toHaveLength(1);
    },
  );
});
