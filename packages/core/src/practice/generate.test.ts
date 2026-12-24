import { describe, expect, it } from "vitest";
import { checkAnswer } from "./check.js";
import { generate } from "./generate.js";
import { createRng } from "./rng.js";
import { nounPool, sentence, word } from "./testutil.js";
import { SKILL_OF, type ExerciseKind, type WordData } from "./types.js";

const rng = () => createRng(42);
const pool = nounPool();

describe("meaning-choice", () => {
  const hond = word("hond", { article: "de", glosses: ["dog", "hound"] });

  it("shows the lemma with article and 4 gloss choices", () => {
    const e = generate("meaning-choice", hond, [hond, ...pool], rng())!;
    expect(e.kind).toBe("meaning-choice");
    expect(e.skill).toBe("recognition");
    expect(e.key).toBe("hond");
    expect(e.instruction).toBe("Choose the meaning");
    expect(e.prompt.text).toBe("de hond");
    expect(e.answer).toBe("dog");
    expect(e.choices).toHaveLength(4);
    expect(e.choices).toContain("dog");
    expect(new Set(e.choices).size).toBe(4);
  });

  it("returns null without glosses or enough distractors", () => {
    expect(generate("meaning-choice", { ...hond, glosses: [] }, pool, rng())).toBeNull();
    expect(generate("meaning-choice", hond, nounPool(1), rng())).toBeNull();
  });
});

describe("the word of each choice", () => {
  const withArticles = pool.map((w) => ({ ...w, article: "de" as const }));
  const hond = word("hond", { article: "de", glosses: ["dog", "hound"] });

  it.each(["meaning-choice", "word-choice"] as const)("%s has it for all", (kind) => {
    const e = generate(kind, hond, withArticles, rng())!;
    expect(Object.keys(e.pairOf!).sort()).toEqual([...e.choices!].sort());
    expect(e.pairOf![e.answer]).toEqual({ nl: "de hond", en: "dog" });
  });

  it("a noun without its article has none", () => {
    const e = generate("meaning-choice", hond, pool, rng())!;
    expect(Object.keys(e.pairOf!)).toEqual(["dog"]);
  });
});

describe("the word as it is named after an answer", () => {
  const over = { sentences: [sentence("De hond slaapt.", "hond")], glosses: ["dog"] };

  it("has its article in a typed exercise too", () => {
    const hond = word("hond", { ...over, article: "de" });
    expect(generate("cloze-typed", hond, [], rng())!.named).toBe("de hond");
  });

  it("is not there without a known article, or for a verb", () => {
    expect(generate("cloze-typed", word("hond", over), [], rng())!.named).toBeUndefined();
    const verb = word("lopen", { pos: "VERB", glosses: ["to walk"] });
    expect(generate("write", verb, [], rng())!.named).toBeUndefined();
  });
});

describe("meaning-choice in a sentence (S63)", () => {
  const hond = (sentences: WordData["sentences"]) => word("hond", { glosses: ["dog"], sentences });
  const inSentence = (w: WordData) =>
    generate("meaning-choice", w, [w, ...pool], rng())!.prompt.sentence;

  it("shows the word in the first sentence it was met in", () => {
    const sentences = [
      sentence("Een hond blaft.", "hond", { source: "tatoeba" }),
      sentence("De hond slaapt.", "hond", { source: "text" }),
    ];
    expect(inSentence(hond(sentences))).toBe("De hond slaapt.");
  });

  it("has no sentence when the word was met in none", () => {
    expect(inSentence(hond([]))).toBeUndefined();
    expect(inSentence(hond([sentence("Een hond.", "hond", { source: "ai" })]))).toBeUndefined();
  });
});

describe("word-choice", () => {
  const hond = word("hond", { glosses: ["dog"] });
  it("prompts with the gloss and offers lemmas", () => {
    const e = generate("word-choice", hond, pool, rng())!;
    expect(e.instruction).toBe("Which Dutch word means “dog”?");
    expect(e.prompt.text).toBe("dog");
    expect(e.answer).toBe("hond");
    expect(e.choices).toContain("hond");
    expect(e.choices).toHaveLength(4);
    expect(e.choices!.filter((c) => c.startsWith("woord"))).toHaveLength(3);
  });
  it("null without glosses", () => {
    expect(generate("word-choice", word("x", { glosses: [] }), pool, rng())).toBeNull();
  });
});

describe("cloze", () => {
  const text = "Ik zie de honden in de tuin.";
  const honden = word("hond", {
    glosses: ["dog"],
    forms: { plural: "honden" },
    sentences: [sentence(text, "honden", { translation: "I see the dogs in the garden." })],
  });

  it("cloze-typed blanks the surface form and hints the gloss", () => {
    const e = generate("cloze-typed", honden, pool, rng())!;
    expect(e.skill).toBe("recall");
    expect(e.instruction).toBe("Fill in the missing word");
    expect(e.prompt.text).toBe("Ik zie de ____ in de tuin.");
    expect(e.prompt.sentence).toBe(text);
    expect(e.prompt.blank).toEqual([10, 16]);
    expect(e.prompt.hint).toBe("dog");
    expect(e.prompt.translation).toBe("I see the dogs in the garden.");
    expect(e.answer).toBe("honden");
    expect(e.choices).toBeUndefined();
    expect(checkAnswer(e, "Honden").correct).toBe(true);
  });

  // Plural nouns as distractors: the answer "honden" is a plural (see "options have the answer's ending").
  const plurals = pool.map((w) => ({ ...w, forms: { plural: `${w.lemma}en` } }));

  it("cloze-choice offers the surface form plus distractors in the same form", () => {
    const e = generate("cloze-choice", honden, plurals, rng())!;
    expect(e.skill).toBe("recognition");
    expect(e.answer).toBe("honden");
    expect(e.choices).toHaveLength(4);
    expect(e.choices).toContain("honden");
    expect(e.prompt.text).toContain("____");
  });

  it("capitalises distractors when the blank starts the sentence", () => {
    const w = word("hond", {
      forms: { plural: "honden" },
      sentences: [sentence("Honden blaffen luid in de nacht.", "Honden")],
    });
    const e = generate("cloze-choice", w, plurals, rng())!;
    expect(e.choices!.every((c) => c[0] === c[0]!.toUpperCase())).toBe(true);
  });

  it("prefers anki over text over tatoeba, and 5-15 word sentences", () => {
    const w = word("hond", {
      sentences: [
        sentence("Hond.", "Hond", { source: "anki" }),
        sentence("Een hond blaft hier vandaag.", "hond", { source: "tatoeba" }),
        sentence("Mijn hond slaapt de hele dag.", "hond", { source: "text" }),
      ],
    });
    expect(generate("cloze-typed", w, pool, rng())!.prompt.sentence).toBe(
      "Mijn hond slaapt de hele dag.",
    );
    const anki = word("hond", {
      sentences: [
        sentence("Een hond blaft hier vandaag.", "hond", { source: "tatoeba" }),
        sentence("Mijn hond slaapt de hele dag.", "hond", { source: "anki" }),
      ],
    });
    expect(generate("cloze-typed", anki, pool, rng())!.prompt.sentence).toBe(
      "Mijn hond slaapt de hele dag.",
    );
  });

  it("null without usable sentences or distractors", () => {
    const bad = word("hond", { sentences: [{ text: "Hond", target: [3, 3], source: "text" }] });
    expect(generate("cloze-typed", bad, pool, rng())).toBeNull();
    expect(generate("cloze-typed", word("hond"), pool, rng())).toBeNull();
    expect(generate("cloze-choice", honden, [], rng())).toBeNull();
  });
});

describe("gender", () => {
  it("asks de or het", () => {
    const e = generate("gender", word("huis", { article: "het" }), pool, rng())!;
    expect(e.skill).toBe("gender");
    expect(e.instruction).toBe("de or het?");
    expect(e.choices).toEqual(["de", "het"]);
    expect(e.answer).toBe("het");
    expect(e.prompt.text).toBe("huis");
  });
  it("explains diminutives and common suffixes", () => {
    expect(
      generate("gender", word("huisje", { article: "het" }), pool, rng())!.explanation,
    ).toMatch(/always het/);
    expect(generate("gender", word("vrijheid", { article: "de" }), pool, rng())!.explanation).toBe(
      "Nouns ending in -heid, -teit, -ing or -ie are almost always de.",
    );
    expect(generate("gender", word("tafel", { article: "de" }), pool, rng())!.explanation).toMatch(
      /de tafel/,
    );
  });
  it("gives the ending rule only where the letters are a suffix", () => {
    const explain = (lemma: string) =>
      generate("gender", word(lemma, { article: "de" }), pool, rng())!.explanation;
    for (const lemma of ["regering", "universiteit", "familie", "leerling", "haring"])
      expect(explain(lemma), lemma).toMatch(/almost always de/);
    const without = [
      "koning ring kring ketting honing knie",
      "boodschap gemeenschap wetenschap eigenschap vriendschap zwangerschap",
      "ballingschap broederschap gevangenschap",
    ];
    for (const lemma of without.join(" ").split(" "))
      expect(explain(lemma), lemma).toBe(
        `de ${lemma}: the gender has to be learned with the word. Plurals always take de.`,
      );
  });
  it("does not ask a noun with two right articles or a plural", () => {
    const nouns =
      "blog figuur tablet omslag icoon weblog soort commentaar schilderij eigendom personage label data kleren hersenen";
    for (const lemma of nouns.split(" "))
      expect(generate("gender", word(lemma, { article: "de" }), pool, rng()), lemma).toBeNull();
    expect(generate("gender", word("Data", { article: "de" }), pool, rng())).toBeNull();
  });
  it("null for non-nouns or nouns without article", () => {
    expect(
      generate("gender", word("lopen", { pos: "VERB", article: "de" }), pool, rng()),
    ).toBeNull();
    expect(generate("gender", word("huis"), pool, rng())).toBeNull();
  });
});

describe("separable", () => {
  const forms = { separable: { particle: "op", stem: "bellen" } };
  const verb = (text: string, surface: string) =>
    word("opbellen", {
      pos: "VERB",
      glosses: ["to call"],
      forms,
      sentences: [sentence(text, surface)],
    });

  it("offers the real sentence among broken variants", () => {
    const e = generate("separable", verb("Ik bel hem morgen op.", "bel"), pool, rng())!;
    expect(e.skill).toBe("form");
    expect(e.instruction).toBe("Choose the correct sentence");
    expect(e.answer).toBe("Ik bel hem morgen op.");
    expect(e.choices).toHaveLength(4);
    expect(e.choices).toContain("Ik opbel hem morgen.");
    expect(e.choices).toContain("Ik op bel hem morgen.");
    expect(e.choices).toContain("Ik bel op hem morgen.");
    expect(new Set(e.choices).size).toBe(4);
  });

  it("skips duplicate variants when the particle is already adjacent", () => {
    const e = generate("separable", verb("Hij belt op.", "belt"), pool, rng())!;
    expect(e.answer).toBe("Hij belt op.");
    expect(e.choices).toEqual(expect.arrayContaining(["Hij opbelt.", "Hij op belt."]));
    expect(new Set(e.choices).size).toBe(e.choices!.length);
  });

  it("handles a sentence-initial verb", () => {
    const e = generate("separable", verb("Bel je hem morgen op?", "Bel"), pool, rng())!;
    expect(e.choices).toContain("Opbel je hem morgen?");
    expect(e.choices).toContain("Op bel je hem morgen?");
  });

  it("null when the sentence has no split form or forms are missing", () => {
    expect(generate("separable", verb("Ik wil hem opbellen.", "opbellen"), pool, rng())).toBeNull();
    expect(generate("separable", word("bellen", { pos: "VERB" }), pool, rng())).toBeNull();
  });
});

describe("perfect", () => {
  const lezen = word("lezen", {
    pos: "VERB",
    glosses: ["to read"],
    forms: { participle: "gelezen", aux: "hebben" },
  });
  const SUBJECTS: Record<string, string> = { Ik: "heb", Hij: "heeft", Wij: "hebben" };

  it("builds a typed perfect-tense prompt", () => {
    const e = generate("perfect", lezen, pool, rng())!;
    const [subject] = e.prompt.text.split(" ");
    expect(e.prompt.text).toMatch(/^(Ik|Hij|Wij) ____ \(lezen\)/);
    expect(e.answer).toBe(`${SUBJECTS[subject!]} gelezen`);
    expect(e.choices).toBeUndefined();
    expect(e.explanation).toMatch(/hebben/);
    expect(checkAnswer(e, e.answer.toUpperCase()).correct).toBe(true);
  });

  it("uses zijn forms and explains motion", () => {
    const gaan = word("gaan", { pos: "VERB", forms: { participle: "gegaan", aux: "zijn" } });
    const answers = new Set<string>();
    for (let seed = 0; seed < 30; seed++)
      answers.add(generate("perfect", gaan, pool, createRng(seed))!.answer);
    expect([...answers].sort()).toEqual(["ben gegaan", "is gegaan", "zijn gegaan"]);
    expect(generate("perfect", gaan, pool, rng())!.explanation).toMatch(/motion/);
  });

  it("accepts the other auxiliary for both", () => {
    const e = generate(
      "perfect",
      word("vliegen", { pos: "VERB", forms: { participle: "gevlogen", aux: "both" } }),
      pool,
      rng(),
    )!;
    expect(e.accept).toHaveLength(1);
    expect(checkAnswer(e, e.accept![0]!).correct).toBe(true);
  });

  it("null without participle/aux", () => {
    expect(
      generate(
        "perfect",
        word("lezen", { pos: "VERB", forms: { participle: "gelezen" } }),
        pool,
        rng(),
      ),
    ).toBeNull();
    expect(generate("perfect", word("lezen", { pos: "VERB" }), pool, rng())).toBeNull();
  });
});

describe("verb-form", () => {
  const lopen = word("lopen", {
    pos: "VERB",
    forms: { past: ["liep", "liepen"], present: { hij: "loopt" } },
  });

  it("picks a slot and asks for the form", () => {
    const seen = new Map<string, string>();
    for (let seed = 0; seed < 40; seed++) {
      const e = generate("verb-form", lopen, pool, createRng(seed))!;
      seen.set(e.prompt.text, e.answer);
      expect(e.instruction).toMatch(/^Put the verb in the (past|present) tense: lopen$/);
    }
    expect(Object.fromEntries(seen)).toEqual({
      "ik ____": "liep",
      "wij ____": "liepen",
      "hij ____": "loopt",
    });
  });

  it("says past tense for past slots", () => {
    const only = word("lopen", { pos: "VERB", forms: { past: ["liep", "liepen"] } });
    expect(generate("verb-form", only, pool, rng())!.instruction).toBe(
      "Put the verb in the past tense: lopen",
    );
  });

  it("null without forms", () => {
    expect(generate("verb-form", word("lopen", { pos: "VERB" }), pool, rng())).toBeNull();
    expect(
      generate("verb-form", word("lopen", { pos: "VERB", forms: {} }), pool, rng()),
    ).toBeNull();
  });
});

describe("adjective-e", () => {
  const mooi = word("mooi", { pos: "ADJ", forms: { inflected: "mooie" } });

  it("covers all templates with correct -e rules", () => {
    const got = new Map<string, string>();
    for (let seed = 0; seed < 60; seed++) {
      const e = generate("adjective-e", mooi, pool, createRng(seed))!;
      expect(e.choices!.slice().sort()).toEqual(["mooi", "mooie"]);
      got.set(e.prompt.text, e.answer);
    }
    expect(Object.fromEntries(got)).toEqual({
      "een ____ huis": "mooi",
      "het ____ huis": "mooie",
      "een ____ man": "mooie",
      "de ____ man": "mooie",
    });
  });

  it("explains the rule", () => {
    const e = generate("adjective-e", mooi, pool, rng())!;
    expect(e.explanation).toContain(e.prompt.text.replace("____", e.answer));
  });

  it("null for non-adjectives or missing/identical inflection", () => {
    expect(generate("adjective-e", word("mooi", { pos: "ADJ" }), pool, rng())).toBeNull();
    expect(
      generate(
        "adjective-e",
        word("prima", { pos: "ADJ", forms: { inflected: "prima" } }),
        pool,
        rng(),
      ),
    ).toBeNull();
    expect(
      generate("adjective-e", word("huis", { forms: { inflected: "x" } }), pool, rng()),
    ).toBeNull();
  });
});

describe("cloze-choice options have the answer's ending", () => {
  const present = (ik: string, hij: string, wij: string) => ({
    ik,
    jij: hij,
    hij,
    wij,
    jullie: wij,
    zij: wij,
  });
  const verb = (lemma: string, forms: WordData["forms"]) =>
    word(lemma, { pos: "VERB", glosses: [`to ${lemma}`], ...(forms ? { forms } : {}) });
  const lopen = verb("lopen", {
    present: present("loop", "loopt", "lopen"),
    past: ["liep", "liepen"],
  });
  const gaan = verb("gaan", { present: present("ga", "gaat", "gaan"), past: ["ging", "gingen"] });
  const koken = verb("koken", {
    present: present("kook", "kookt", "koken"),
    past: ["kookte", "kookten"],
  });
  const zwemmen = verb("zwemmen", undefined); // no forms: cannot be inflected
  const verbs = [lopen, gaan, koken, zwemmen];
  const bakken = (text: string, surface: string) => ({
    ...verb("bakken", {
      present: present("bak", "bakt", "bakken"),
      past: ["bakte", "bakten"],
      participle: "gebakken",
    }),
    sentences: [sentence(text, surface)],
  });

  it('"bakt": every option is a third-person present form, irregular ones real', () => {
    const e = generate(
      "cloze-choice",
      bakken("Mijn moeder bakt elke zondag brood.", "bakt"),
      verbs,
      rng(),
    )!;
    expect(e.answer).toBe("bakt");
    expect([...e.choices!].sort()).toEqual(["bakt", "gaat", "kookt", "loopt"]);
  });

  it("a past-tense answer gets past-tense options", () => {
    const e = generate(
      "cloze-choice",
      bakken("Gisteren bakte ik een taart voor haar.", "bakte"),
      verbs,
      rng(),
    )!;
    expect([...e.choices!].sort()).toEqual(["bakte", "ging", "kookte", "liep"]);
  });

  it("an answer equal to the lemma keeps lemma options", () => {
    const e = generate(
      "cloze-choice",
      bakken("Wij bakken elke zondag samen brood.", "bakken"),
      verbs,
      rng(),
    )!;
    expect(e.choices).toContain("bakken");
    expect(
      e.choices!.filter((c) => c !== "bakken").every((c) => verbs.some((v) => v.lemma === c)),
    ).toBe(true);
  });

  it("an adjective with -e: every option has -e", () => {
    const adj = (lemma: string, inflected?: string) =>
      word(lemma, {
        pos: "ADJ",
        glosses: [`adj ${lemma}`],
        ...(inflected ? { forms: { inflected } } : {}),
      });
    const mooi = {
      ...adj("mooi", "mooie"),
      sentences: [sentence("Wat een mooie tuin hebben jullie.", "mooie")],
    };
    const pool = [adj("groot", "grote"), adj("klein", "kleine"), adj("oud", "oude"), adj("snel")];
    const e = generate("cloze-choice", mooi, pool, rng())!;
    expect([...e.choices!].sort()).toEqual(["grote", "kleine", "mooie", "oude"]);
  });

  it("a plural noun: every option is plural, and no option repeats the answer", () => {
    const noun = (lemma: string, plural?: string) =>
      word(lemma, { glosses: [`noun ${lemma}`], ...(plural ? { forms: { plural } } : {}) });
    const honden = {
      ...noun("hond", "honden"),
      sentences: [sentence("Ik zie de honden in de tuin.", "honden")],
    };
    // "honde" (made up) shares the plural: it must not show the answer a second time.
    const pool = [
      noun("huis", "huizen"),
      noun("kat", "katten"),
      noun("honde", "honden"),
      noun("boek", "boeken"),
      noun("fiets"),
    ];
    const e = generate("cloze-choice", honden, pool, rng())!;
    expect([...e.choices!].sort()).toEqual(["boeken", "honden", "huizen", "katten"]);
  });

  it("a separable verb split in the sentence gets the other verbs' finite forms", () => {
    const opbellen = {
      ...verb("opbellen", {
        present: present("bel op", "belt op", "bellen op"),
        separable: { particle: "op", stem: "bellen" },
      }),
      sentences: [sentence("Hij belt haar morgen weer op.", "belt")],
    };
    const weglopen = verb("weglopen", {
      present: present("loop weg", "loopt weg", "lopen weg"),
      separable: { particle: "weg", stem: "lopen" },
    });
    const e = generate("cloze-choice", opbellen, [weglopen, gaan, koken], rng())!;
    expect([...e.choices!].sort()).toEqual(["belt", "gaat", "kookt", "loopt"]);
  });

  it('"Ik kan": with ik and hij alike, options are alike there too (no lone answer without -t)', () => {
    const modal = (lemma: string, ik: string, jij: string) =>
      verb(lemma, { present: { ik, jij, hij: ik, wij: lemma, jullie: lemma, zij: lemma } });
    const kunnen = {
      ...modal("kunnen", "kan", "kunt"),
      sentences: [sentence("Ik kan morgen niet komen.", "kan")],
    };
    const pool = [
      lopen,
      gaan,
      koken,
      modal("willen", "wil", "wilt"),
      modal("zullen", "zal", "zult"),
      modal("mogen", "mag", "mag"),
    ];
    const e = generate("cloze-choice", kunnen, pool, rng())!;
    expect([...e.choices!].sort()).toEqual(["kan", "mag", "wil", "zal"]);
  });

  it("the sentence's own person picks the slot: jij bakt gives bent, not is", () => {
    const zijn = verb("zijn", { present: present("ben", "is", "zijn"), past: ["was", "waren"] });
    zijn.forms!.present!.jij = "bent";
    const w = bakken("Jij bakt elke zondag lekker brood.", "bakt");
    w.sentences[0]!.slot = "present-jij";
    const e = generate("cloze-choice", w, [zijn, lopen, gaan], rng())!;
    expect([...e.choices!].sort()).toEqual(["bakt", "bent", "gaat", "loopt"]);
  });

  it("is null when the answer is inflected but its form is unknown", () => {
    const w = word("hond", { sentences: [sentence("Ik zie de honden in de tuin.", "honden")] });
    expect(generate("cloze-choice", w, pool, rng())).toBeNull();
  });
});

describe("cloze with a repeated target", () => {
  it("skips sentences where the surface occurs twice, case-insensitively", () => {
    const w = word("huis", {
      sentences: [
        sentence("Het huis naast ons huis is heel erg groot.", "huis"),
        sentence("Wij kopen een nieuw huis in de stad.", "huis"),
      ],
    });
    for (const kind of ["cloze-typed", "cloze-choice"] as const) {
      const e = generate(kind, w, pool, rng())!;
      expect(e.prompt.sentence).toBe("Wij kopen een nieuw huis in de stad.");
    }
    const only = word("huis", {
      sentences: [sentence("Huis, huis en nog eens huis zijn woorden.", "Huis")],
    });
    expect(generate("cloze-typed", only, pool, rng())).toBeNull();
  });
});

describe("scramble", () => {
  const text = "Ik bel hem morgen op.";
  const w = word("bellen", {
    sentences: [sentence(text, "bel", { translation: "I call him tomorrow." })],
  });

  it("shuffles into a different order and accepts the original", () => {
    for (let seed = 0; seed < 20; seed++) {
      const e = generate("scramble", w, pool, createRng(seed))!;
      expect(e.skill).toBe("form");
      expect(e.instruction).toBe("Put the words in order");
      expect([...e.pieces!].sort()).toEqual(["ik", "bel", "hem", "morgen", "op"].sort());
      expect(e.pieces!.join(" ")).not.toBe("ik bel hem morgen op");
      expect(e.answer).toBe(text);
      expect(e.prompt.text).toBe("I call him tomorrow.");
      expect(checkAnswer(e, "ik bel hem morgen op").correct).toBe(true);
      expect(checkAnswer(e, e.pieces!.join(" ")).correct).toBe(false);
    }
  });

  it("keeps the capital of a proper noun and falls back to the gloss without translation", () => {
    const name = word("Amsterdam", {
      pos: "PROPN",
      glosses: ["Amsterdam"],
      sentences: [sentence("Amsterdam is een mooie stad.", "Amsterdam")],
    });
    const e = generate("scramble", name, pool, rng())!;
    expect(e.pieces).toContain("Amsterdam");
    expect(e.prompt.text).toBe("");
    expect(e.prompt.hint).toBe("Amsterdam");
  });

  it("needs 4-9 words", () => {
    const short = word("x", { sentences: [sentence("Ik bel hem.", "bel")] });
    const long = word("x", {
      sentences: [sentence("een twee drie vier vijf zes zeven acht negen tien.", "twee")],
    });
    expect(generate("scramble", short, pool, rng())).toBeNull();
    expect(generate("scramble", long, pool, rng())).toBeNull();
    expect(generate("scramble", word("x"), pool, rng())).toBeNull();
  });

  it("null for sentences made of one repeated word", () => {
    const rep = word("ja", { sentences: [sentence("ja ja ja ja", "ja")] });
    expect(generate("scramble", rep, pool, rng())).toBeNull();
  });
});

describe("dictation", () => {
  it("speaks a short sentence when available", () => {
    const w = word("hond", { sentences: [sentence("De hond slaapt in de mand.", "hond")] });
    const e = generate("dictation", w, [], rng())!;
    expect(e.skill).toBe("listening");
    expect(e.instruction).toBe("Write what you hear");
    expect(e.prompt.speak).toBe("De hond slaapt in de mand.");
    expect(e.answer).toBe("De hond slaapt in de mand.");
    expect(checkAnswer(e, "de hond slaapt in de mand").correct).toBe(true);
  });

  it("falls back to the lemma for long or missing sentences", () => {
    const long = word("hond", {
      glosses: ["dog"],
      sentences: [sentence("De hond slaapt de hele dag in de grote mand bij de deur.", "hond")],
    });
    const e = generate("dictation", long, [], rng())!;
    expect(e.prompt.speak).toBe("hond");
    expect(e.answer).toBe("hond");
    expect(e.prompt.hint).toBe("dog");
    expect(generate("dictation", word("kat"), [], rng())!.prompt.speak).toBe("kat");
  });
});

describe("all kinds", () => {
  it("set skill from SKILL_OF and are deterministic per seed", () => {
    const rich = word("lezen", {
      pos: "VERB",
      article: "de",
      forms: { participle: "gelezen", aux: "hebben", past: ["las", "lazen"] },
      sentences: [sentence("Ik lees elke dag een boek.", "lees")],
    });
    const kinds = Object.keys(SKILL_OF) as ExerciseKind[];
    for (const kind of kinds) {
      const a = generate(
        kind,
        rich,
        [rich, ...pool.map((p) => ({ ...p, pos: "VERB" }))],
        createRng(5),
      );
      const b = generate(
        kind,
        rich,
        [rich, ...pool.map((p) => ({ ...p, pos: "VERB" }))],
        createRng(5),
      );
      expect(a).toEqual(b);
      if (a) expect(a.skill).toBe(SKILL_OF[kind]);
    }
  });
});

describe("use: a sentence starter on request", () => {
  it("offers the start of an example sentence, up to and with the word", () => {
    const w = word("fiets", {
      glosses: ["bicycle"],
      article: "de",
      sentences: [sentence("Mijn oude fiets staat in de schuur.", "fiets")],
    });
    const ex = generate("use", w, nounPool(), createRng(1))!;
    expect(ex.prompt.starter).toBe("Mijn oude fiets");
  });

  it("takes one more word when the word starts the sentence, and none without a sentence", () => {
    const first = word("fietsen", {
      glosses: ["to cycle"],
      sentences: [sentence("Fietsen is gezond voor iedereen.", "Fietsen")],
    });
    expect(generate("use", first, nounPool(), createRng(1))!.prompt.starter).toBe("Fietsen is");
    const none = word("tafel", { glosses: ["table"], sentences: [] });
    expect(generate("use", none, nounPool(), createRng(1))!.prompt.starter).toBeUndefined();
  });

  it("offers a few words of the sentence to build with, not the word or little words", () => {
    const w = word("fiets", {
      glosses: ["bicycle"],
      article: "de",
      sentences: [sentence("Mijn oude fiets staat in de schuur.", "fiets")],
    });
    const blocks = generate("use", w, nounPool(), createRng(1))!.prompt.blocks!;
    expect([...blocks].sort()).toEqual(["oude", "schuur", "staat"]);
    const short = word("fiets", {
      glosses: ["bicycle"],
      sentences: [sentence("De fiets is van mij.", "fiets")],
    });
    expect(generate("use", short, nounPool(), createRng(1))!.prompt.blocks).toBeUndefined();
  });
});

describe("listen-build", () => {
  it("has its own title, apart from writing what you hear", () => {
    const w = word("hond", {
      sentences: [
        sentence("De hond slaapt in de mand.", "hond", {
          translation: "The dog sleeps in the basket.",
        }),
      ],
    });
    const e = generate("listen-build", w, [], rng());
    expect(e?.instruction).toBe("Put what you hear in order");
  });
});
