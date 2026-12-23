/** Core and @app/anki each hold the bands of the starter list; core imports nothing of anki. */
import { starterBand, starterLevelOfRank } from "@app/anki";
import { levelKnown } from "@app/core";
import { describe, expect, it } from "vitest";
import { loadStarterWords } from "./starterWords.js";

describe("the starter bands of core and @app/anki", () => {
  it("are the same for every rank of the list", async () => {
    const differ = (await loadStarterWords()).filter(
      ({ rank }) =>
        levelKnown(
          [{ key: "w", rank, credit: 1, use: false }],
          starterBand(starterLevelOfRank(rank)),
        ) !== 1,
    );
    expect(differ.map((w) => w.rank)).toEqual([]);
  });
});
