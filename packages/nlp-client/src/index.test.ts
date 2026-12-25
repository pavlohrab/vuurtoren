import { describe, expect, it, vi } from "vitest";
import { type AlignItem, type AlignedText, NlpClient, type PairedText } from "./index.js";

interface Call {
  url: string;
  init: RequestInit;
}

function mockClient(response: unknown, status = 200): { client: NlpClient; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(JSON.stringify(response), { status });
  }) as typeof fetch;
  return { client: new NlpClient({ url: "http://nlp.test/", fetch: fetchImpl }), calls };
}

describe("NlpClient import + gloss endpoints", () => {
  it("ocrText posts the words as JSON", async () => {
    const { client, calls } = mockClient({ text: "huis", confidence: 0.9, pages: 1 });
    const page = {
      n: 1,
      width: 10,
      height: 10,
      words: [{ text: "huis", conf: 0.9, x: 0, y: 0, w: 1, h: 1, block: 0, line: 0 }],
    };
    expect((await client.ocrText([page], "nl", { review: true })).text).toBe("huis");
    expect(calls[0]?.url).toBe("http://nlp.test/ocr/text");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      lang: "nl",
      pages: [page],
      review: true,
    });
  });

  it("ocrPage sends the photo and ML Kit's layout as a form", async () => {
    const read = {
      n: 2,
      width: 10,
      height: 10,
      words: [{ text: "huis", conf: 0.8, x: 0, y: 0, w: 1, h: 1, block: 0, line: 0 }],
      engine: "pp-ocrv5-mobile-latin",
    };
    const { client, calls } = mockClient(read);
    const hint = {
      n: 2,
      width: 10,
      height: 10,
      words: [{ text: "hues", conf: 0.4, x: 0, y: 0, w: 1, h: 1, block: 0, line: 0 }],
    };
    const photo = new Blob(["jpg"], { type: "image/jpeg" });
    expect(await client.ocrPage(2, photo, hint)).toEqual(read);
    expect(calls[0]?.url).toBe("http://nlp.test/ocr/page");
    const form = calls[0]?.init.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(form.get("n")).toBe("2");
    expect(form.get("lang")).toBe("nl");
    expect(JSON.parse(String(form.get("hint")))).toEqual(hint);
    const sent = form.get("photo") as File;
    expect(sent).toBeInstanceOf(Blob);
    expect(sent.name).toBe("page-2.jpg");
    await client.ocrPage(1, photo, null);
    expect((calls[1]?.init.body as FormData).has("hint")).toBe(false);
  });

  it("ocrPage stops its upload when the import is cancelled", async () => {
    const { client, calls } = mockClient({ n: 1, width: 10, height: 10, words: [] });
    const cancel = new AbortController();
    await client.ocrPage(1, new Blob(["jpg"]), null, "nl", { signal: cancel.signal });
    const sent = calls[0]?.init.signal;
    expect(sent?.aborted).toBe(false);
    cancel.abort();
    expect(sent?.aborted).toBe(true);
  });

  it("a cancelled upload fails as cancelled, not as a server that can't be reached", async () => {
    const fetchImpl = ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      })) as typeof fetch;
    const client = new NlpClient({ url: "http://nlp.test", fetch: fetchImpl });
    const cancel = new AbortController();
    const upload = client.ocrPage(1, new Blob(["jpg"]), null, "nl", { signal: cancel.signal });
    cancel.abort();
    await expect(upload).rejects.toMatchObject({ name: "AbortError" });
  });

  it("health stops when its signal does", async () => {
    const { client, calls } = mockClient({ status: "ok", version: "1" });
    const stop = new AbortController();
    await client.health({ signal: stop.signal });
    const sent = calls[0]?.init.signal;
    expect(sent?.aborted).toBe(false);
    stop.abort();
    expect(sent?.aborted).toBe(true);
  });

  it("ocrPages posts the pages as JSON", async () => {
    const { client, calls } = mockClient({ text: "huis", confidence: 0.9, pages: 1, title: "T" });
    const page = {
      n: 1,
      width: 10,
      height: 10,
      words: [{ text: "huis", conf: 0.9, x: 0, y: 0, w: 1, h: 1, block: 0, line: 0 }],
      engine: "pp-ocrv5-mobile-latin",
    };
    expect((await client.ocrPages([page], "nl", { review: true })).title).toBe("T");
    expect(calls[0]?.url).toBe("http://nlp.test/ocr/pages");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      lang: "nl",
      pages: [page],
      review: true,
    });
  });

  it("extractUrl posts JSON", async () => {
    const { client, calls } = mockClient({ title: "T", text: "x", url: "https://a.nl/" });
    const res = await client.extractUrl("https://a.nl/");
    expect(res.title).toBe("T");
    expect(calls[0]?.url).toBe("http://nlp.test/extract/url");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ url: "https://a.nl/" });
  });

  it("extractPdf and ocr send multipart with the file", async () => {
    const { client, calls } = mockClient({ text: "", pages: 1, needs_ocr: true, title: "" });
    await client.extractPdf(new Blob(["%PDF-"]));
    expect(calls[0]?.url).toBe("http://nlp.test/extract/pdf");
    const form = calls[0]?.init.body as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect(form.get("file")).toBeInstanceOf(Blob);

    await client.ocr(new Blob(["img"]));
    expect(calls[1]?.url).toBe("http://nlp.test/ocr?lang=nl");
    await client.ocr(new Blob(["img"]), "nl", "p.png", { review: true });
    expect(calls[2]?.url).toBe("http://nlp.test/ocr?lang=nl&review=true");
  });

  it("gloss posts lang and words", async () => {
    const { client, calls } = mockClient({
      fiets: [{ pos: "noun", article: "de", glosses: ["bicycle"] }],
    });
    const res = await client.gloss("nl", ["fiets"]);
    expect(res["fiets"]?.[0]?.article).toBe("de");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ lang: "nl", words: ["fiets"] });
  });

  it("gloss passes compound entries with parts through", async () => {
    const compound = {
      pos: "noun",
      article: "de",
      glosses: ["souvenir shop"],
      compound: true,
      origin: "compound",
      formed: "souvenir + winkel",
      parts: [
        { part: "souvenir", gloss: "souvenir" },
        { part: "winkel", gloss: "shop, store" },
      ],
    };
    const { client } = mockClient({
      souvenirwinkel: [compound],
      fiets: [{ pos: "noun", article: "de", glosses: ["bicycle"] }],
    });
    const res = await client.gloss("nl", ["souvenirwinkel", "fiets"]);
    const entry = res["souvenirwinkel"]?.[0];
    expect(entry?.compound).toBe(true);
    expect(entry?.parts?.map((p) => p.part)).toEqual(["souvenir", "winkel"]);
    expect(entry?.formed).toBe("souvenir + winkel");
    expect(res["fiets"]?.[0]?.compound).toBeUndefined();
  });

  it("align posts texts with word spans", async () => {
    const aligned = [
      {
        text: "Hij keek woordeloos.",
        translation: "He looked wordless.",
        words: [{ start: 9, end: 19, text: "wordless", confidence: 0.9 }],
      },
    ];
    const { client, calls } = mockClient(aligned);
    const res = await client.align([{ text: "Hij keek woordeloos.", spans: [[9, 19]] }]);
    expect(res[0]?.words[0]?.text).toBe("wordless");
    expect(calls[0]?.url).toBe("http://nlp.test/translate/align");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      source: "nl",
      target: "en",
      items: [{ text: "Hij keek woordeloos.", spans: [[9, 19]] }],
    });
  });

  it("align sends the given English", async () => {
    const aligned: AlignedText[] = [
      {
        text: "Hij keek woordeloos.",
        translation: "He looked on, speechless.",
        source: "given",
        words: [{ start: 9, end: 19, text: "speechless", confidence: 0.6 }],
      },
    ];
    const { client, calls } = mockClient(aligned);
    const item: AlignItem = {
      text: "Hij keek woordeloos.",
      spans: [[9, 19]],
      translation: "He looked on, speechless.",
    };
    const res = await client.align([item]);
    expect(res[0]?.source).toBe("given");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      source: "nl",
      target: "en",
      items: [item],
    });
  });

  it("align counts the given English in the 20,000-character limit", async () => {
    const { client, calls } = mockClient([]);
    const item: AlignItem = { text: "x".repeat(6000), spans: [], translation: "y".repeat(6000) };
    await client.align([item, item]);
    expect(calls).toHaveLength(2);
  });

  it("pairs keeps flags", async () => {
    const paired: PairedText[] = [
      {
        text: "Ik bel op.",
        translation: "",
        source: "mt",
        flags: ["rejected"],
        english: [],
        words: [],
        pairs: [],
      },
    ];
    const { client } = mockClient(paired);
    const res = await client.pairs([{ text: "Ik bel op.", spans: [[0, 2]] }]);
    expect(res[0]?.flags).toEqual(["rejected"]);
  });

  it("pairs posts sentences with spans, joins and an optional translation", async () => {
    const paired = [
      {
        text: "Ik bel op.",
        translation: "I call.",
        source: "given",
        english: [{ start: 0, end: 1, text: "I" }],
        words: [],
        pairs: [{ nl: [1, 2], en: [1], confidence: 0.8 }],
      },
    ];
    const { client, calls } = mockClient(paired);
    const item = {
      text: "Ik bel op.",
      spans: [
        [0, 2],
        [3, 6],
        [7, 9],
      ] as [number, number][],
      joins: [[2, 1]] as [number, number][],
      translation: "I call.",
    };
    const res = await client.pairs([item]);
    expect(res[0]?.pairs[0]?.nl).toEqual([1, 2]);
    expect(calls[0]?.url).toBe("http://nlp.test/translate/pairs");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      source: "nl",
      target: "en",
      items: [item],
    });
  });

  it("surfaces HTTP errors with the server detail", async () => {
    const { client } = mockClient({ detail: "Text recognition (RapidOCR) is not installed" }, 503);
    await expect(client.ocr(new Blob(["x"]))).rejects.toThrow(/503.*RapidOCR/);
  });
});

describe("NlpClient translate", () => {
  it("posts source/target/texts and returns pairs", async () => {
    const { client, calls } = mockClient([{ text: "Hallo", translation: "Hello" }]);
    const res = await client.translate(["Hallo"]);
    expect(res[0]?.translation).toBe("Hello");
    expect(calls[0]?.url).toBe("http://nlp.test/translate");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      source: "nl",
      target: "en",
      context: false,
      texts: ["Hallo"],
    });
  });

  it("splits large inputs by text count and total characters", async () => {
    const { client, calls } = mockClient([]);
    await client.translate(Array.from({ length: 130 }, () => "a"));
    expect(calls).toHaveLength(3);
    await client.translate([
      "x".repeat(2000),
      ...Array.from({ length: 10 }, () => "y".repeat(2000)),
    ]);
    expect(calls.length).toBe(5);
  });
});

describe("NlpClient practice data", () => {
  it("forms posts {lemma,pos} pairs and returns WordForms", async () => {
    const { client, calls } = mockClient({
      lopen: { participle: "gelopen", aux: "both", past: ["liep", "liepen"] },
    });
    const res = await client.forms("nl", [{ lemma: "lopen", pos: "VERB" }]);
    expect(res["lopen"]?.past).toEqual(["liep", "liepen"]);
    expect(calls[0]?.url).toBe("http://nlp.test/forms");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      lang: "nl",
      lemmas: [{ lemma: "lopen", pos: "VERB" }],
    });
  });

  it("sentences sends only the options that were given", async () => {
    const sentence = {
      text: "Ik loop.",
      translation: "I walk.",
      target: [3, 7],
      source: "tatoeba",
    };
    const { client, calls } = mockClient({ lopen: [sentence] });
    const res = await client.sentences("nl", ["lopen"], { limit: 2 });
    expect(res["lopen"]?.[0]?.target).toEqual([3, 7]);
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      lang: "nl",
      lemmas: ["lopen"],
      limit: 2,
    });
  });

  it("similar posts words and k", async () => {
    const { client, calls } = mockClient({ hond: ["kat", "paard"] });
    const res = await client.similar("nl", [{ lemma: "hond", pos: "NOUN" }], 2);
    expect(res["hond"]).toEqual(["kat", "paard"]);
    expect(calls[0]?.url).toBe("http://nlp.test/similar");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      lang: "nl",
      words: [{ lemma: "hond", pos: "NOUN" }],
      k: 2,
    });
  });

  it("splits more than 500 lemmas into several requests and merges the results", async () => {
    const { client, calls } = mockClient({});
    await client.sentences(
      "nl",
      Array.from({ length: 1001 }, (_, i) => `w${i}`),
    );
    expect(calls).toHaveLength(3);
  });

  it("forms surfaces the 503 guidance", async () => {
    const { client } = mockClient({ detail: "Rebuild it with: build_dictionary.py" }, 503);
    await expect(client.forms("nl", [{ lemma: "a", pos: "VERB" }])).rejects.toThrow(/503.*Rebuild/);
  });
});

describe("NlpClient grammar endpoints", () => {
  const hit = {
    topic: "inversion",
    tokens: [1, 2],
    sent: 0,
    sentence: "Morgen ga ik naar school.",
    start: 0,
    end: 25,
    note: "«Morgen» comes first.",
  };

  it("grammar posts lang and texts and returns one hit list per text", async () => {
    const { client, calls } = mockClient([[hit], []]);
    const res = await client.grammar("nl", ["Morgen ga ik naar school.", ""]);
    expect(res).toEqual([[hit], []]);
    expect(calls[0]?.url).toBe("http://nlp.test/grammar");
    expect(calls[0]?.init.method).toBe("POST");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      lang: "nl",
      texts: ["Morgen ga ik naar school.", ""],
    });
  });

  it("grammar splits large inputs and keeps the order", async () => {
    const calls: string[][] = [];
    const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
      const texts = (JSON.parse(String(init?.body)) as { texts: string[] }).texts;
      calls.push(texts);
      return new Response(JSON.stringify(texts.map((t) => [{ ...hit, sentence: t }])));
    }) as typeof fetch;
    const client = new NlpClient({ url: "http://nlp.test", fetch: fetchImpl, batchSize: 2 });
    const res = await client.grammar("nl", ["a", "b", "c"]);
    expect(calls).toEqual([["a", "b"], ["c"]]);
    expect(res.map((r) => r[0]?.sentence)).toEqual(["a", "b", "c"]);
    expect(await client.grammar("nl", [])).toEqual([]);
  });

  it("grammarExamples gets the topic with a clamped limit", async () => {
    const example = {
      text: "Morgen ga ik.",
      translation: "Tomorrow I go.",
      marks: [[7, 9]],
      note: "n",
      source: "tatoeba",
    };
    const { client, calls } = mockClient([example]);
    const res = await client.grammarExamples("relative-pronouns", 500);
    expect(res[0]?.marks[0]).toEqual([7, 9]);
    expect(calls[0]?.url).toBe(
      "http://nlp.test/grammar/examples?topic=relative-pronouns&limit=400",
    );
    expect(calls[0]?.init.method).toBeUndefined();
    await client.grammarExamples("er", 3);
    expect(calls[1]?.url).toBe("http://nlp.test/grammar/examples?topic=er&limit=3");
  });

  it("grammarExamples surfaces a 503 as NlpError", async () => {
    const { client } = mockClient({ detail: "Sentence database not found" }, 503);
    await expect(client.grammarExamples("er")).rejects.toMatchObject({
      name: "NlpError",
      status: 503,
    });
  });
});

describe("NlpClient when a request does not arrive", () => {
  /** The first try fails after `ms`; a second one gets an answer. */
  function failing(ms: number) {
    let tries = 0;
    const client = new NlpClient({
      fetch: async () => {
        if (++tries > 1) return Response.json([{ text: "x", translation: "a" }]);
        await new Promise((r) => setTimeout(r, ms));
        throw new TypeError("fetch failed");
      },
    });
    return { client, tries: () => tries };
  }

  it("asks again after a fast failure", async () => {
    const { client, tries } = failing(0);
    await expect(client.translate(["x"])).resolves.toBeDefined();
    expect(tries()).toBe(2);
  });

  it("does not ask again when the failure took more than half a second", async () => {
    vi.useFakeTimers();
    try {
      const { client, tries } = failing(501);
      const said = expect(client.translate(["x"])).rejects.toThrow("unreachable");
      await vi.advanceTimersByTimeAsync(1000);
      await said;
      expect(tries()).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
