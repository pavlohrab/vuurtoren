import { describe, expect, it } from "vitest";
import { coverArtworkFor } from "./coverArtwork.js";

const text = { id: "story-id", title: "Zonder titel", sourceKind: "ai" } as const;

describe("automatic cover artwork", () => {
  it("matches the title before competing subjects in the opening", () => {
    const { coverArtwork } = coverArtworkFor(
      { ...text, title: "De verloren fiets" },
      "Een kat en twee honden.",
    );
    expect([0, 48]).toContain(coverArtwork);
  });

  it("chooses different artwork for the same topic and keeps each book's choice stable", () => {
    const bicycle = { ...text, title: "De verloren fiets" };
    const first = { ...bicycle, id: "text-a" };
    const second = { ...bicycle, id: "text-b" };
    expect(
      new Set([coverArtworkFor(first).coverArtwork, coverArtworkFor(second).coverArtwork]),
    ).toEqual(new Set([0, 48]));
    expect(coverArtworkFor(first, "De fiets is blauw.")).toEqual(coverArtworkFor(first));
  });

  it("selects a new illustration for a new subject", () => {
    expect(coverArtworkFor({ ...text, title: "De slapende vulkaan" })).toEqual({
      coverArtwork: 66,
    });
  });

  it("can find less common subjects in the opening of an imported text", () => {
    expect(
      coverArtworkFor({ ...text, sourceKind: "paste" }, "De dinosaurus ziet een fossiel."),
    ).toEqual({ coverArtwork: 36 });
  });

  it("uses stable, varied abstract covers when the subject is unclear", () => {
    const patterns = new Set(
      Array.from(
        { length: 16 },
        (_, i) =>
          coverArtworkFor({ ...text, id: `text-${String.fromCharCode(65 + i)}` }).coverArtwork,
      ),
    );
    expect(patterns.size).toBe(16);
    expect(coverArtworkFor(text, "De fiets staat naast de boot.")).toEqual(coverArtworkFor(text));
    expect(coverArtworkFor(text, "A".repeat(800) + "een dinosaurus")).toEqual(
      coverArtworkFor(text),
    );
  });

  it("doesn't read the everyday word weer (again) as the weather", () => {
    const plain = coverArtworkFor({ ...text, title: "Mijn zondag" });
    expect(coverArtworkFor({ ...text, title: "Mijn zondag" }, "Ik ben weer thuis.")).toEqual(plain);
    expect(coverArtworkFor({ ...text, title: "Het weerbericht" })).toEqual({ coverArtwork: 19 });
  });

  it("leaves bundled stories to their existing cover", () => {
    expect(
      coverArtworkFor({ ...text, sourceKind: "paste", sourceRef: "story:klaas-vaak" }),
    ).toEqual({});
  });
});
