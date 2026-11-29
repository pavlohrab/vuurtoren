import { describe, expect, it } from "vitest";
import { coverArtworkFor } from "./coverArtwork.js";

const text = { id: "story-id", title: "Zonder titel", sourceKind: "ai" } as const;

describe("automatic cover artwork", () => {
  it("matches the title before competing subjects in the opening", () => {
    expect(
      coverArtworkFor({ ...text, title: "De verloren fiets" }, "Een kat en twee honden."),
    ).toEqual({ coverArtwork: 0 });
  });

  it("can find less common subjects in the opening of an imported text", () => {
    expect(
      coverArtworkFor({ ...text, sourceKind: "paste" }, "De dinosaurus ziet een fossiel."),
    ).toEqual({ coverArtwork: 36 });
  });

  it("uses stable, varied abstract covers when the subject is unclear", () => {
    const patterns = new Set(
      Array.from(
        { length: 48 },
        (_, i) => coverArtworkFor({ ...text, id: `text-${i}` }).coverArtwork,
      ),
    );
    expect(patterns.size).toBe(12);
    expect(coverArtworkFor(text, "De fiets staat naast de boot.")).toEqual(coverArtworkFor(text));
    expect(coverArtworkFor(text, "A".repeat(800) + "een dinosaurus")).toEqual(
      coverArtworkFor(text),
    );
  });

  it("leaves bundled stories to their existing cover", () => {
    expect(
      coverArtworkFor({ ...text, sourceKind: "paste", sourceRef: "story:klaas-vaak" }),
    ).toEqual({});
  });
});
