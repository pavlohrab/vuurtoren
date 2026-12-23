/**
 * A tiny stand-in for the language server (server/nlp) behind `/nlp`, enough for import,
 * reading, the inspector and practice: tokens, a few dictionary entries, no translations.
 */
import type { Page, Route } from "@playwright/test";
import type { GlossResult, TextAnalysis, Token } from "@app/nlp-client";

interface Lex {
  lemma: string;
  pos: string;
  morph?: string;
  gloss?: string;
  article?: "de" | "het";
}

const LEXICON: Record<string, Lex> = {
  de: { lemma: "de", pos: "DET", morph: "Definite=Def" },
  het: { lemma: "het", pos: "DET", morph: "Definite=Def" },
  een: { lemma: "een", pos: "DET", morph: "Definite=Ind" },
  buurvrouw: {
    lemma: "buurvrouw",
    pos: "NOUN",
    morph: "Gender=Com|Number=Sing",
    gloss: "neighbour",
    article: "de",
  },
  koopt: {
    lemma: "kopen",
    pos: "VERB",
    morph: "Number=Sing|Tense=Pres|VerbForm=Fin",
    gloss: "to buy",
  },
  verse: { lemma: "vers", pos: "ADJ", morph: "Degree=Pos", gloss: "fresh" },
  // Two meanings, a word of De koe op de toren outside the starter decks.
  burgemeester: {
    lemma: "burgemeester",
    pos: "NOUN",
    morph: "Gender=Com|Number=Sing",
    gloss: "mayor|burgomaster",
    article: "de",
  },
  staat: { lemma: "staan", pos: "VERB", gloss: "to stand|to be (written somewhere)" },
  kaas: {
    lemma: "kaas",
    pos: "NOUN",
    morph: "Gender=Com|Number=Sing",
    gloss: "cheese",
    article: "de",
  },
  markt: {
    lemma: "markt",
    pos: "NOUN",
    morph: "Gender=Com|Number=Sing",
    gloss: "market",
    article: "de",
  },
  op: { lemma: "op", pos: "ADP" },
  brood: {
    lemma: "brood",
    pos: "NOUN",
    morph: "Gender=Neut|Number=Sing",
    gloss: "bread",
    article: "het",
  },
  en: { lemma: "en", pos: "CCONJ", gloss: "and" },
  zij: { lemma: "zij", pos: "PRON", morph: "Case=Nom|Person=3|PronType=Prs", gloss: "she" },
  fietst: {
    lemma: "fietsen",
    pos: "VERB",
    morph: "Number=Sing|Tense=Pres|VerbForm=Fin",
    gloss: "to cycle",
  },
  naar: { lemma: "naar", pos: "ADP", gloss: "to" },
  huis: {
    lemma: "huis",
    pos: "NOUN",
    morph: "Gender=Neut|Number=Sing",
    gloss: "house",
    article: "het",
  },
};

export const SAMPLE_TEXT =
  "De buurvrouw koopt verse kaas op de markt. Zij koopt een brood en fietst naar huis.";

/** The fake analysis of `text`: one token per word or sign, sentences end at . ! ? */
export function analyze(text: string): TextAnalysis {
  const tokens: Token[] = [];
  let sent = 0;
  for (const m of text.matchAll(/\p{L}+|\d+|[^\s\p{L}\d]/gu)) {
    const surface = m[0];
    const lower = surface.toLowerCase();
    const isWord = /\p{L}/u.test(surface);
    const lex = LEXICON[lower];
    const i = tokens.length;
    tokens.push({
      i,
      text: surface,
      lemma: lex?.lemma ?? lower,
      alt_lemmas: [],
      pos: lex?.pos ?? (isWord ? "NOUN" : "PUNCT"),
      morph: lex?.morph ?? "",
      dep: "dep",
      head: i,
      sent,
      start: m.index,
      end: m.index + surface.length,
      is_word: isWord,
      is_propn: false,
      is_num: /^\d+$/.test(surface),
      particle_of: null,
      zipf: 5,
    });
    if (/[.!?]/.test(surface)) sent++;
  }
  return { tokens };
}

function glosses(words: string[]): GlossResult {
  const byLemma = new Map(Object.values(LEXICON).map((l) => [l.lemma, l]));
  return Object.fromEntries(
    words.map((w) => {
      const l = byLemma.get(w);
      return [
        w,
        l?.gloss
          ? [{ pos: l.pos.toLowerCase(), article: l.article ?? null, glosses: l.gloss.split("|") }]
          : [],
      ];
    }),
  );
}

async function handle(route: Route): Promise<void> {
  const req = route.request();
  const path = new URL(req.url()).pathname.replace(/^\/nlp/, "");
  const body = req.method() === "POST" ? (req.postDataJSON() as Record<string, unknown>) : {};
  const json = (data: unknown, status = 200) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify(data) });
  const texts = (body["texts"] as string[] | undefined) ?? [];
  switch (path) {
    case "/health":
      return json({ status: "ok", version: "e2e" });
    case "/extract/url": {
      // Like the server: the h1 that repeats the title is dropped, so the text starts with a paragraph.
      const text = "De trein naar Amsterdam was laat.\n\nVertraging\n\nHij kwam een uur later aan.";
      return json({
        title: "Het station",
        text,
        url: String(body["url"] ?? "https://example.nl/"),
        outline: [{ level: 2, text: "Vertraging", char: text.indexOf("Vertraging") }],
      });
    }
    case "/analyze/text":
      return json(texts.map(analyze));
    case "/gloss":
      return json(glosses((body["words"] as string[] | undefined) ?? []));
    case "/translate":
      return json(texts.map((text) => ({ text, translation: `[en] ${text}` })));
    case "/grammar":
      return json(texts.map(() => []));
    case "/grammar/examples":
      // Like the server for a topic with no detector: the day plan counts none.
      return json([]);
    case "/translate/align": {
      // In-context English: the fake has none (the reader keeps the dictionary meaning).
      const items = (body["items"] as { text: string; spans: [number, number][] }[]) ?? [];
      return json(
        items.map((it) => ({
          text: it.text,
          translation: `[en] ${it.text}`,
          words: it.spans.map(([start, end]) => ({ start, end, text: null, confidence: 0 })),
        })),
      );
    }
    case "/translate/pairs": {
      // Side by side: the English line, no word pairs.
      const items = (body["items"] as { text: string; spans: [number, number][] }[]) ?? [];
      return json(
        items.map((it) => ({
          text: it.text,
          translation: `[en] ${it.text}`,
          source: "mt",
          english: [],
          words: it.spans.map(([start, end]) => ({
            start,
            end,
            en: [],
            pair: null,
            confidence: 0,
          })),
          pairs: [],
        })),
      );
    }
    case "/entry":
      // The word card's dictionary part: a verb with forms, else nothing.
      return json(
        body["word"] === "staan"
          ? {
              word: "staan",
              entries: [
                {
                  pos: "verb",
                  article: null,
                  glosses: ["to stand", "to be (written somewhere)"],
                  forms: {
                    present: { ik: "sta", hij: "staat" },
                    past: ["stond"],
                    participle: "gestaan",
                  },
                  extras: {
                    senses: [
                      { gloss: "to stand", synonyms: ["rechtop staan"] },
                      { gloss: "to be (written somewhere)" },
                    ],
                  },
                  family: ["opstaan", "toestaan"],
                },
              ],
            }
          : body["word"] === "kaas"
            ? {
                word: "kaas",
                entries: [
                  {
                    pos: "noun",
                    article: "de",
                    glosses: ["cheese", "a cheese (a whole one)"],
                    extras: {
                      senses: [
                        {
                          gloss: "cheese",
                          examples: [{ nl: "Ik eet kaas.", en: "I eat cheese." }],
                        },
                        { gloss: "a cheese (a whole one)" },
                      ],
                    },
                  },
                ],
              }
            : body["word"] === "burgemeester"
              ? {
                  // A long word with a form beside it: the card's head must not run into it.
                  word: "burgemeester",
                  entries: [
                    {
                      pos: "noun",
                      article: "de",
                      glosses: ["mayor"],
                      forms: { plural: "burgemeesters" },
                    },
                  ],
                }
              : { word: body["word"], entries: [] },
      );
    case "/forms":
    case "/sentences":
    case "/similar":
      return json({});
    default:
      // No audio pack: every clip is missing, as on a server without it.
      if (path.startsWith("/audio/")) return json({ detail: "No such clip." }, 404);
      // Optional features (OCR, examples, thumbnails): "not available", as a fresh server.
      return json({ detail: "not available in the e2e fake" }, 503);
  }
}

/** Answer every `/nlp/*` request of the page from the fake. */
export async function fakeNlp(page: Page): Promise<void> {
  await page.route("**/nlp/**", handle);
  // The daily news host: an empty index, so a sandbox without network logs no 404.
  await page.route("**/news/nl/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ days: [] }),
    }),
  );
}
