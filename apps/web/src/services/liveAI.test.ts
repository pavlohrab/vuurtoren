import type { AnalyzedToken } from "@app/core";
import { type SqlDriver, createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { failOnce } from "@app/db/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { KeyValueStorage } from "@app/ai";
import { NlpClient } from "@app/nlp-client";
import { describeError, errorText } from "./errors.js";
import { createLiveAI } from "./liveAI.js";
import type { Settings } from "./types.js";

const KNOWN = ["ik", "drink", "koffie", "jij", "graag"];

function tokenize(text: string): AnalyzedToken[] {
  return [...text.matchAll(/\p{L}+/gu)].map((m, i) => ({
    i,
    text: m[0],
    lemma: m[0].toLowerCase(),
    alt_lemmas: [],
    pos: "NOUN",
    morph: "",
    dep: "",
    head: i,
    sent: 0,
    start: m.index,
    end: m.index + m[0].length,
    is_word: true,
    is_propn: false,
    is_num: false,
    particle_of: null,
    zipf: 4,
  }));
}

/** One fetch for the NLP server and the provider; the provider answers from a script. */
function stubNetwork(replies: string[]) {
  const providerBodies: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      if (url.includes("/analyze/text")) {
        const { texts } = JSON.parse(init.body as string) as { texts: string[] };
        return new Response(JSON.stringify(texts.map((t) => ({ tokens: tokenize(t) }))));
      }
      providerBodies.push(init.body as string);
      const text = replies.shift() ?? "{}";
      return new Response(
        JSON.stringify({
          content: [{ type: "text", text }],
          usage: { input_tokens: 100, output_tokens: 20 },
        }),
      );
    }),
  );
  return providerBodies;
}

function memStorage(): KeyValueStorage & { all(): string } {
  const m = new Map<string, string>();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
    removeItem: (k) => void m.delete(k),
    all: () => JSON.stringify([...m]),
  };
}

async function setup(driver: (d: SqlDriver) => SqlDriver = (d) => d, storage = memStorage()) {
  const repo = await createRepository(driver(await createNodeDriver()));
  const settings: Settings = {
    ankiUrl: "x",
    nlpUrl: "http://nlp",
    lang: "nl",
    targetDeck: "Deck",
    theme: "system",
    help: 0.25,
    newWords: "auto",
    glossClozes: false,
    grammarMarks: true,
    reviewWeek: [1, 1, 1, 1, 1, 1, 1],
    newWordsPerDay: 10,
    minutesPerDay: 20,
    lessonSize: 10,
    mixRounds: false,
    daysInARow: true,
    voice: "female",
    autoplayWord: true,
    autoplaySentence: false,
    audioRate: 1,
  };
  const ai = createLiveAI({
    repo,
    storage,
    settings: () => Promise.resolve(settings),
    nlp: async () => new NlpClient({ url: settings.nlpUrl }),
    analyzeText: async (text) =>
      (await new NlpClient({ url: settings.nlpUrl }).analyzeText("nl", [text]))[0]!,
    model: () => Promise.resolve(new Map(KNOWN.map((k) => [k, { state: "known", pKnown: 1 }]))),
    vocabEstimate: () => Promise.resolve(500),
    anki: () => Promise.reject(new Error("no anki")),
    glossLemmas: () => Promise.resolve({}),
    changed: () => undefined,
  });
  return { repo, storage, ai };
}

afterEach(() => vi.unstubAllGlobals());

const turn = (reply: string) => JSON.stringify({ reply, corrections: [], new_words: [] });

describe("live AI services", () => {
  it("lists models with the saved key, caches per provider, falls back to curated", async () => {
    const { ai } = await setup();
    const urls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        urls.push(url);
        expect(new Headers(init?.headers).get("x-api-key")).toBe("sk-ant-K");
        return new Response(JSON.stringify({ data: [{ id: "claude-haiku-5-5" }] }));
      }),
    );
    const anth = { provider: "anthropic" as const, baseUrl: "https://api.anthropic.com" };
    // No key yet: curated list, no request.
    expect((await ai.listAIModels(anth)).live).toBe(false);
    expect(urls).toHaveLength(0);
    await ai.saveAIKey("sk-ant-K");
    const live = await ai.listAIModels(anth, "sk-ant-K");
    expect(live.live).toBe(true);
    expect(live.options.map((o) => [o.id, o.recommended ?? false])).toEqual([
      ["claude-sonnet-5-5", true],
      ["claude-opus-5-5", false],
      ["claude-haiku-4-5", false],
      ["claude-haiku-5-5", false],
    ]);
    await ai.listAIModels(anth);
    expect(urls).toHaveLength(1); // cached for the session
  });

  it("refuses to start without a key, and stores the key outside the database", async () => {
    const { repo, storage, ai } = await setup();
    expect((await ai.aiStatus()).configured).toBe(false);
    await expect(ai.startConversation({ topic: "koffie" })).rejects.toThrow(/key/i);
    expect(await repo.conversationEvents()).toHaveLength(0);

    await ai.saveAIKey("sk-ant-SECRET");
    expect((await ai.aiStatus()).configured).toBe(true);
    expect(storage.all()).toContain("sk-ant-SECRET");
    expect(JSON.stringify(await repo.events())).not.toContain("SECRET");
  });

  it("runs a conversation: sends the key header, stores events, rewrites once, survives reload", async () => {
    const bodies = stubNetwork([
      turn("Ik drink koffie"), // opening
      turn("Ik drink zonnebloem"), // too hard
      turn("Jij drink graag koffie"), // the single rewrite
    ]);
    const { repo, ai } = await setup();
    await ai.saveAIKey("sk-x");
    const started = await ai.startConversation({ topic: "koffie", targetWords: ["gezellig"] });
    expect(started.messages).toHaveLength(1);
    expect(started.messages[0]!.coverage).toBe(1);

    const after = await ai.sendConversationMessage(started.id, "Ik is blij");
    expect(bodies).toHaveLength(3); // opening + answer + one rewrite
    const reply = after.messages.at(-1)!;
    expect(after.messages).toHaveLength(3);
    expect(reply.rewritten).toBe(true);
    expect(reply.text).toBe("Jij drink graag koffie");

    // events only: no key anywhere in them, and the list/reload works from the log
    const events = JSON.stringify(await repo.events());
    expect(events).toContain("ConversationStarted");
    expect(events).not.toContain("sk-x");
    expect((await ai.listConversations())[0]!.topic).toBe("koffie");
    expect((await ai.getConversation(started.id))!.messages).toHaveLength(3);
    expect((await ai.aiUsage()).calls).toBe(3);
  });

  it("a talk with a first line of ours starts without the AI, and the AI goes on from it", async () => {
    const bodies = stubNetwork([turn("Jij drink koffie")]);
    const { ai } = await setup();
    await expect(
      ai.startConversation({ topic: "koffie", opening: "Drink jij koffie?" }),
    ).rejects.toThrow(/key/i);
    await ai.saveAIKey("sk-x");
    const c = await ai.startConversation({ topic: "koffie", opening: "Drink jij koffie?" });
    expect(bodies).toHaveLength(0);
    expect(c.messages.map((m) => [m.role, m.text])).toEqual([["assistant", "Drink jij koffie?"]]);
    expect(c.messages[0]!.coverage).toBe(1);
    const after = await ai.sendConversationMessage(c.id, "Ik drink koffie");
    expect(bodies[0]).toContain("Drink jij koffie?");
    expect(after.messages).toHaveLength(3);
  });

  it("a first line of ours waits two seconds at most for the language server", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<never>(() => undefined)),
    );
    const { ai } = await setup();
    await ai.saveAIKey("sk-x");
    const began = performance.now();
    const c = await ai.startConversation({ topic: "koffie", opening: "Drink jij koffie?" });
    expect(performance.now() - began).toBeLessThan(4000);
    expect(c.messages.map((m) => m.text)).toEqual(["Drink jij koffie?"]);
    expect(c.messages[0]!.coverage ?? null).toBeNull();
  }, 10_000);

  it("a message whose reply failed to save is stored once when it is sent again", async () => {
    stubNetwork([turn("Ik drink koffie"), turn("Jij drink koffie"), turn("Jij drink koffie")]);
    let replies = 0;
    // The disk fails once, on the partner's second reply, after the learner's message.
    const { ai } = await setup((d) =>
      failOnce(
        d,
        (type, e) => type === "MessageAdded" && e["role"] === "assistant" && ++replies === 2,
      ),
    );
    await ai.saveAIKey("sk-x");
    const { id } = await ai.startConversation({ topic: "koffie" });
    await expect(ai.sendConversationMessage(id, "Ik drink koffie")).rejects.toThrow("Disk is full");
    const after = await ai.sendConversationMessage(id, "Ik drink koffie");
    expect(after.messages.map((m) => m.role)).toEqual(["assistant", "user", "assistant"]);
  });

  it("a conversation whose opening failed to save is one conversation when it is started again", async () => {
    stubNetwork([turn("Ik drink koffie"), turn("Ik drink koffie")]);
    // The disk fails once, on the partner's opening, after the conversation was started.
    const { ai } = await setup((d) => failOnce(d, (type) => type === "MessageAdded"));
    await ai.saveAIKey("sk-x");
    await expect(ai.startConversation({ topic: "koffie" })).rejects.toThrow("Disk is full");
    const started = await ai.startConversation({ topic: "koffie" });
    expect((await ai.listConversations()).map((c) => [c.id, c.messages])).toEqual([
      [started.id, 1],
    ]);
  });

  it("encrypts with a passphrase and needs unlock after a restart", async () => {
    const { storage, ai } = await setup();
    await ai.saveAIKey("sk-secret", "pass");
    expect(storage.all()).not.toContain("sk-secret");
    // a fresh session has no decrypted key
    const repo2 = await createRepository(await createNodeDriver());
    const ai2 = createLiveAI({
      repo: repo2,
      storage,
      settings: () => Promise.reject(new Error("unused")),
      nlp: () => Promise.reject(new Error("unused")),
      analyzeText: () => Promise.reject(new Error("unused")),
      model: () => Promise.resolve(new Map()),
      vocabEstimate: () => Promise.resolve(0),
      anki: () => Promise.reject(new Error("unused")),
      glossLemmas: () => Promise.resolve({}),
      changed: () => undefined,
    });
    expect((await ai2.aiStatus()).locked).toBe(true);
    await expect(ai2.unlockAI("wrong")).rejects.toThrow(/passphrase/i);
    await ai2.unlockAI("pass");
    expect((await ai2.aiStatus()).configured).toBe(true);
  });

  it("switching provider takes the preset's address and model", async () => {
    const { ai } = await setup();
    await ai.saveAISettings({ provider: "ollama" });
    const s = await ai.getAISettings();
    expect(s.baseUrl).toBe("http://localhost:11434/v1");
    expect((await ai.aiStatus()).configured).toBe(true); // keyless
  });

  it("names the model its English comes from", async () => {
    const { ai } = await setup();
    await ai.saveAISettings({ provider: "ollama", model: "llama-test" });
    expect(ai.aiModel()).toBe("llama-test");
  });
});

describe("AI stories and sentences (live)", () => {
  it("writes a story, saves it as an AI text with provenance and no key", async () => {
    const bodies = stubNetwork([
      JSON.stringify({
        title: "Koffie",
        text: "Ik drink graag koffie. Jij drink koffie.",
        used_targets: ["graag"],
      }),
    ]);
    const { repo, ai } = await setup();
    await ai.saveAIKey("sk-story");
    const steps: string[] = [];
    const r = await ai.createStory(
      { topic: "koffie", length: "short", style: "story", targetWords: ["graag", " "] },
      (m) => steps.push(m),
    );
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).toContain("Practice words: graag");
    expect(r).toMatchObject({ title: "Koffie", coverage: 1, missingTargets: [], rewritten: false });
    const text = await repo.getText(r.textId);
    expect(text).toMatchObject({ title: "Koffie", sourceKind: "ai" });
    const ev = (await repo.events()).find((e) => e.event.type === "TextImported")!.event;
    expect(ev).toMatchObject({
      source: { kind: "ai", provider: "anthropic", targets: ["graag"], topic: "koffie" },
    });
    expect(text?.outline).toEqual([]);
    expect(JSON.stringify(await repo.events())).not.toContain("sk-story");
    expect(steps.at(-1)).toMatch(/Saving/);
  });

  it("suggests the word of a meaning, once, for Talk and for a story", async () => {
    stubNetwork([]);
    const { repo, ai } = await setup();
    for (const key of ["redden~manage", "redden~save"])
      await repo.append({ type: "WordStateSet", lang: "nl", key, state: "learning" });
    for (const words of [
      await ai.suggestTargetWords(),
      await ai.storyTargets({ kind: "learn-now" }),
    ]) {
      expect(words.filter((w) => w.startsWith("redden"))).toEqual(["redden"]);
    }
  });

  it("suggests story targets from a course unit (words not known yet)", async () => {
    stubNetwork([]);
    const { repo, ai } = await setup();
    await repo.append({
      type: "CourseImported",
      course: {
        id: "c",
        title: "Cursus",
        lang: "nl",
        source: { kind: "pdf", filename: "c.pdf" },
        pageCount: 2,
        created: 1,
      },
    });
    await repo.append({
      type: "UnitDefined",
      courseId: "c",
      units: [
        { courseId: "c", n: 1, title: "Thema 1", pages: [1, 2], ankiDecks: [], kind: "theme" },
      ],
    });
    await repo.append({
      type: "UnitWordsSet",
      courseId: "c",
      unitN: 1,
      words: [
        { lemma: "koffie", source: "wordlist" },
        { lemma: "markt", source: "wordlist" },
      ],
    });
    expect(await ai.storyTargets({ kind: "unit", courseId: "c", unitN: 1 })).toEqual(["markt"]);
    expect(await ai.storyTargets({ kind: "grammar", topicId: "inversion" })).toEqual([]);
  });

  it("fills sentences: validates, stores accepted ones, counts rejected", async () => {
    stubNetwork([
      JSON.stringify({
        sentences: [
          { text: "Ik drink graag koffie", translation: "I like coffee" },
          { text: "Ik drink thee", translation: "too short and no target" },
        ],
      }),
    ]);
    const { repo, ai } = await setup();
    await ai.saveAIKey("sk-x");
    const fill = await ai.fillSentences(
      "nl",
      [{ key: "koffie", lemma: "koffie", existing: [] }],
      ["koffie"],
    );
    expect(fill).toMatchObject({ accepted: 1, rejected: 1, requested: 1 });
    expect(fill.sentences[0]![0]).toMatchObject({
      text: "Ik drink graag koffie",
      target: [15, 21],
    });
    const sets = await repo.generatedSentences("nl");
    expect(sets).toEqual([
      expect.objectContaining({ key: "koffie", rejected: 1, provider: "anthropic" }),
    ]);
  });

  it("reports a provider failure instead of throwing (practice goes on)", async () => {
    stubNetwork([]);
    const { ai } = await setup();
    const fill = await ai.fillSentences(
      "nl",
      [{ key: "koffie", lemma: "koffie", existing: [] }],
      [],
    );
    expect(fill.error).toMatch(/key/i);
    expect(fill.sentences).toEqual([[]]);
  });
});

describe("careful mode services", () => {
  const page = {
    n: 1,
    blocks: [
      {
        id: "b1",
        kind: "para" as const,
        text: Array.from({ length: 80 }, () => "koffie").join(" "),
      },
    ],
    leftOut: [],
    image: { mediaType: "image/jpeg" as const, data: "AAAA" },
  };

  it("careful mode is available with an Anthropic key", async () => {
    const { ai } = await setup();
    await ai.saveAIKey("sk-ant-K");
    expect(await ai.carefulStatus()).toEqual({ available: true, provider: "Anthropic" });
  });

  it("not with a locked key", async () => {
    const { storage, ai } = await setup();
    await ai.saveAIKey("sk-ant-K", "pass");
    const ai2 = createLiveAI({
      repo: await createRepository(await createNodeDriver()),
      storage,
      settings: () => Promise.reject(new Error("unused")),
      nlp: () => Promise.reject(new Error("unused")),
      analyzeText: () => Promise.reject(new Error("unused")),
      model: () => Promise.resolve(new Map()),
      vocabEstimate: () => Promise.resolve(0),
      anki: () => Promise.reject(new Error("unused")),
      glossLemmas: () => Promise.resolve({}),
      changed: () => undefined,
    });
    expect(await ai2.carefulStatus()).toEqual({ available: false, provider: "Anthropic" });
    await ai2.unlockAI("pass");
    expect((await ai2.carefulStatus()).available).toBe(true);
  });

  it("not with Groq's default model", async () => {
    const { ai } = await setup();
    await ai.saveAISettings({ provider: "groq" });
    await ai.saveAIKey("gsk-x");
    expect(await ai.carefulStatus()).toEqual({ available: false, provider: "Groq" });
  });

  it("the careful call refuses a model that cannot read the page photo", async () => {
    const { ai } = await setup();
    await ai.saveAISettings({ provider: "groq" });
    await ai.saveAIKey("gsk-x");
    const bodies = stubNetwork([JSON.stringify({ corrections: [] })]);
    await expect(ai.carefulCorrect(page, { flags: 0 })).rejects.toThrow(/cannot read/);
    expect(bodies).toHaveLength(0);
  });

  it("the careful call uses claude-sonnet-5-5 and counts in the tally", async () => {
    const { ai } = await setup();
    await ai.saveAIKey("sk-ant-K");
    const bodies = stubNetwork([JSON.stringify({ corrections: [] })]);
    const out = await ai.carefulCorrect(page, { flags: 0 });
    expect(out.status).toBe("corrected");
    expect(bodies).toHaveLength(1);
    expect(JSON.parse(bodies[0]!).model).toBe("claude-sonnet-5-5");
    expect((await ai.aiUsage()).calls).toBe(1);
  });
});

describe("Use it: a check that gets no answer", () => {
  afterEach(() => vi.useRealTimers());

  /** A provider whose answer comes only when the test sends it; the abort is noted. */
  async function held() {
    let send!: (r: Response) => void;
    let reached!: () => void;
    // The request left for the provider (a promise, as polling would move the fake clock).
    const sent = new Promise<void>((r) => (reached = r));
    const signals: AbortSignal[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((url: string, init: RequestInit) => {
        if (url.includes("/analyze/text"))
          return Promise.resolve(new Response(JSON.stringify([{ tokens: [] }])));
        signals.push(init.signal!);
        reached();
        return new Promise<Response>((r) => (send = r));
      }),
    );
    const { ai } = await setup();
    await ai.saveAIKey("sk-x");
    const answerNow = () =>
      send(
        new Response(JSON.stringify({ content: [{ type: "text", text: '{"verdict":"right"}' }] })),
      );
    return { ai, signals, answerNow, sent };
  }
  const ask = { word: "koffie", sentence: "Ik drink koffie." };

  it("stops after 30 seconds, and a late answer changes nothing", async () => {
    const { ai, signals, answerNow, sent } = await held();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let outcome: unknown = "waiting";
    const done = ai.checkUse(ask).then(
      (r) => (outcome = r),
      (e: unknown) => (outcome = e),
    );
    await sent;
    await vi.advanceTimersByTimeAsync(29_999);
    expect(outcome).toBe("waiting");
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(outcome).toMatchObject({ name: "AIError", kind: "timeout" });
    expect(signals[0]!.aborted).toBe(true);
    answerNow();
    await vi.advanceTimersByTimeAsync(10);
    expect(outcome).toMatchObject({ kind: "timeout" });
  });

  it("leaves no timer behind after an answer", async () => {
    const { ai, answerNow, sent } = await held();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const done = ai.checkUse(ask);
    await sent;
    answerNow();
    await expect(done).resolves.toMatchObject({ verdict: "right" });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("Other (OpenAI-compatible): the key is optional", () => {
  it.each([
    ["without a key", undefined, null],
    ["with a key", "sk-own", "Bearer sk-own"],
  ])("tests the connection %s", async (_name, key, header) => {
    const sent: (string | null)[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        sent.push(new Headers(init.headers).get("authorization"));
        return new Response(JSON.stringify({ choices: [{ message: { content: "OK" } }] }));
      }),
    );
    const { ai } = await setup();
    await ai.saveAISettings({ provider: "custom", baseUrl: "http://nas:8000/v1", model: "m" });
    if (key) await ai.saveAIKey(key);
    expect((await ai.aiStatus()).configured).toBe(true);
    await expect(ai.testAI()).resolves.toMatchObject({ text: "OK" });
    expect(sent).toEqual([header]);
  });
});

describe("a saved key that is locked", () => {
  it("says to unlock it, not that the key was refused", async () => {
    const { storage, ai } = await setup();
    await ai.saveAIKey("sk-secret", "pass");
    // A new session on the same device: the key is locked.
    const { ai: later } = await setup((d) => d, storage);
    const e = await later.testAI().catch((x: unknown) => x);
    expect(describeError(e)).toEqual({
      source: "other",
      message: "Your API key is locked.",
      next: "Open Settings → AI settings, enter your passphrase under Unlock saved key and press Unlock.",
      go: { section: "ai", label: "AI settings" },
    });
    expect(errorText(e)).toBe(
      "Your API key is locked. Open Settings → AI settings, enter your passphrase under Unlock saved key and press Unlock.",
    );
    await expect(later.checkUse({ word: "koffie", sentence: "Ik." })).rejects.toThrow(
      "Your API key is locked.",
    );
  });
});

describe("Use it: the learner leaves while it checks", () => {
  it("stops the request", async () => {
    let signal!: AbortSignal;
    let reached!: () => void;
    const sent = new Promise<void>((r) => (reached = r));
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) => {
        signal = init.signal!;
        reached();
        return new Promise<Response>(() => undefined);
      }),
    );
    const { ai } = await setup();
    await ai.saveAIKey("sk-x");
    const left = new AbortController();
    const done = ai.checkUse({ word: "koffie", sentence: "Ik drink koffie." }, left.signal);
    await sent;
    left.abort();
    await expect(done).rejects.toMatchObject({ name: "AbortError" });
    expect(signal.aborted).toBe(true);
  });

  it("sends nothing when the learner had already left", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const { ai } = await setup();
    await ai.saveAIKey("sk-x");
    const left = new AbortController();
    left.abort();
    await expect(
      ai.checkUse({ word: "koffie", sentence: "Ik." }, left.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(fetch).not.toHaveBeenCalled();
  });
});
