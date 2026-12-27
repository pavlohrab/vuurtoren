import { meaningKey } from "@app/core";
import { expect, it } from "vitest";
import { withArticles } from "./starterList.js";

it("a unit's second meaning has the starter list's article, or none", async () => {
  const words = [
    {
      lemma: meaningKey("stuk", "broken, rendered useless; out of order"),
      article: "het",
      source: "anki" as const,
    },
    { lemma: "weer~weather", source: "anki" as const },
    { lemma: "huis", article: "het", source: "wordlist" as const },
  ];
  expect((await withArticles(words)).map((w) => w.article)).toEqual([undefined, "het", "het"]);
});
