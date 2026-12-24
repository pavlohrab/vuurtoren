import { type StarterWord, starterLevelOfRank } from "@app/anki";
import { describe, expect, it } from "vitest";
import { loadStarterWords } from "./starterWords.js";
import {
  askVerbForms,
  askableForms,
  rememberVerbForms,
  starterVerbs,
  verbForms,
  verbsWithForms,
} from "./starterVerbs.js";
import { memoryStorage } from "./todayTestKit.js";

const word = (rank: number, w: string, o: Partial<StarterWord> = {}): StarterWord => ({
  rank,
  word: w,
  pos: "verb",
  gloss: `to ${w}`,
  ...o,
});
const lemmas = (xs: readonly { lemma: string }[]) => xs.map((x) => x.lemma);

describe("the starter list's verbs", () => {
  it("gives the verbs, most common first", () => {
    const list = [word(9, "lopen"), word(3, "huis", { pos: "noun" }), word(2, "maken")];
    expect(starterVerbs(list)).toEqual([
      { key: "maken", lemma: "maken", gloss: "to maken", rank: 2 },
      { key: "lopen", lemma: "lopen", gloss: "to lopen", rank: 9 },
    ]);
  });

  it("leaves out what is no Dutch with ik, hij or wij, and a verb with zich", () => {
    const list = [
      word(1, "gebeuren"),
      word(2, "kunnen"),
      word(3, "herinneren", { gloss: "(zich) to remember" }),
      word(4, "zich vestigen"),
      word(5, "cc'en"),
      word(6, "maken"),
    ];
    expect(lemmas(starterVerbs(list))).toEqual(["maken"]);
  });

  it("leaves out the verbs the server gives one of two right auxiliaries, or a wrong one", () => {
    const list = ["vergeten", "volgen", "trouwen", "baren", "verbieden", "wennen", "maken"];
    expect(lemmas(starterVerbs(list.map((w, i) => word(i + 1, w))))).toEqual(["maken"]);
  });

  it("asks none of the known wrong or doubtful verbs of the real list", async () => {
    const wrong = `liggen leveren verbieden wennen vergeten volgen trouwen verhuizen baren gebeuren
      kunnen draaien raken trekken verschillen baseren helen`.split(/\s+/);
    const list = await loadStarterWords();
    const real = new Set(list.map((w) => w.word));
    expect(wrong.filter((w) => !real.has(w))).toEqual([]);
    const asked = new Set(lemmas(starterVerbs(list)));
    expect(wrong.filter((w) => asked.has(w))).toEqual([]);
  });

  it("takes only the auxiliary from the forms of a left-out verb", () => {
    const forms = { participle: "verboden", aux: "zijn" as const, past: ["verbood", "verboden"] };
    expect(askableForms("Verbieden", forms as never)).toEqual({
      participle: "verboden",
      past: ["verbood", "verboden"],
    });
    expect(askableForms("maken", forms as never)).toBe(forms);
    expect(askableForms("gebeuren", undefined)).toBeUndefined();
  });

  it("has verbs at A1 and A2 in the real list", async () => {
    const verbs = starterVerbs(await loadStarterWords());
    const at = (from: number, to: number) =>
      verbs.filter((v) => {
        const level = starterLevelOfRank(v.rank);
        return level >= from && level <= to;
      }).length;
    expect(at(1, 2)).toBeGreaterThan(150);
    expect(at(3, 4)).toBeGreaterThan(150);
  });
});

describe("the verbs' forms on the device", () => {
  const verbs = starterVerbs([word(1, "maken"), word(2, "opstaan"), word(3, "lopen")]);
  const maken = { participle: "gemaakt", aux: "hebben" as const };

  it("keeps a verb with both, and no separable one", () => {
    const storage = memoryStorage();
    rememberVerbForms(storage, ["maken", "opstaan", "lopen"], {
      maken,
      opstaan: {
        participle: "opgestaan",
        aux: "zijn",
        separable: { particle: "op", stem: "staan" },
      },
      lopen: { participle: "gelopen" },
    });
    expect(verbsWithForms(verbs, verbForms(storage))).toEqual([{ ...verbs[0], forms: maken }]);
  });

  it("asks for each verb once, also one the server has nothing for", async () => {
    const storage = memoryStorage();
    const asked: string[][] = [];
    const ask = async (items: { lemma: string }[]) => {
      asked.push(lemmas(items));
      return { maken };
    };
    expect(await askVerbForms(storage, verbs, ask)).toBe(true);
    expect(await askVerbForms(storage, verbs, ask)).toBe(false);
    expect(asked).toEqual([["maken", "opstaan", "lopen"]]);
  });

  it("asks again after a server that was away, and does not fail", async () => {
    const storage = memoryStorage();
    expect(await askVerbForms(storage, verbs, async () => ({}))).toBe(false);
    expect(await askVerbForms(storage, verbs, () => Promise.reject(new Error("away")))).toBe(false);
    expect(await askVerbForms(storage, verbs, async () => ({ maken }))).toBe(true);
  });

  it("reads broken or blocked storage as nothing", () => {
    const blocked = () => {
      throw new Error("blocked");
    };
    expect(verbForms({ getItem: () => "[3", setItem: blocked, removeItem: blocked })).toEqual({});
    const odd = { getItem: () => '{"maken":["x","y"],"lopen":3}', setItem: blocked };
    expect(verbsWithForms(verbs, verbForms({ ...odd, removeItem: blocked }))).toEqual([]);
    expect(() =>
      rememberVerbForms({ getItem: blocked, setItem: blocked, removeItem: blocked }, ["maken"], {
        maken,
      }),
    ).not.toThrow();
  });
});

describe("saved forms that are old", () => {
  const verbs = starterVerbs([word(1, "maken"), word(2, "lopen")]);
  const old = { participle: "gelopen", aux: "hebben" as const };
  const fixed = { participle: "gelopen", aux: "both" as const };
  const DAY = 86_400_000;
  const auxes = (storage: ReturnType<typeof memoryStorage>) =>
    verbsWithForms(verbs, verbForms(storage)).map((v) => v.forms.aux);

  it("are asked for again after 30 days, not before", async () => {
    const storage = memoryStorage();
    rememberVerbForms(storage, ["lopen"], { lopen: old }, DAY);
    const only = verbs.slice(1);
    expect(await askVerbForms(storage, only, async () => ({ lopen: fixed }), 30 * DAY)).toBe(false);
    expect(await askVerbForms(storage, only, async () => ({ lopen: fixed }), 31 * DAY)).toBe(true);
    expect(auxes(storage)).toEqual(["both"]);
    expect(await askVerbForms(storage, only, async () => ({ lopen: old }), 32 * DAY)).toBe(false);
  });

  it("stay while the server is away, or answers for other verbs only", async () => {
    const storage = memoryStorage();
    rememberVerbForms(storage, ["lopen"], { lopen: old }, DAY);
    await askVerbForms(storage, verbs.slice(1), () => Promise.reject(new Error("away")), 40 * DAY);
    const maken = { participle: "gemaakt", aux: "hebben" as const };
    await askVerbForms(storage, verbs, async () => ({ maken }), 40 * DAY);
    expect(auxes(storage)).toEqual(["hebben", "hebben"]);
  });

  it("that were saved without a day are asked for at once", async () => {
    const storage = memoryStorage({ "vuurtoren.verbForms": '{"lopen":["gelopen","hebben"]}' });
    expect(auxes(storage)).toEqual(["hebben"]);
    await askVerbForms(storage, verbs.slice(1), async () => ({ lopen: fixed }), 100 * DAY);
    expect(auxes(storage)).toEqual(["both"]);
  });
});

describe("forms with no room on the device", () => {
  const verbs = starterVerbs([word(1, "maken")]);
  const maken = { participle: "gemaakt", aux: "hebben" as const };
  const full = () => {
    throw new Error("full");
  };

  it.each([
    ["full", () => null],
    ["blocked", full],
  ])("are kept for this run of the app: %s storage", async (_, getItem) => {
    const storage = { getItem, setItem: full, removeItem: full };
    const ask = async () => ({ maken });
    expect(await askVerbForms(storage, verbs, ask)).toBe(true);
    expect(verbsWithForms(verbs, verbForms(storage))).toEqual([{ ...verbs[0], forms: maken }]);
    expect(await askVerbForms(storage, verbs, ask)).toBe(false);
  });
});
