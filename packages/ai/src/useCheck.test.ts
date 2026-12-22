import { describe, expect, it } from "vitest";
import { fakeProvider } from "./test-util.js";
import type { AIProvider } from "./types.js";
import { checkUse } from "./useCheck.js";

const answering = (text: string) =>
  ({
    config: { provider: "test", model: "m", baseUrl: "" },
    chat: async () => ({ text }),
  }) as unknown as AIProvider;

describe("checkUse", () => {
  it("fails as an unusable answer when there is no verdict", async () => {
    await expect(
      checkUse(answering("no json here"), { word: "fiets", sentence: "Ik fiets." }),
    ).rejects.toMatchObject({ name: "AIError", kind: "unusable" });
  });
  it("hands the abort signal to the provider", async () => {
    const stop = new AbortController();
    const ai = fakeProvider(['{"verdict":"right"}']);
    await checkUse(ai, { word: "fiets", sentence: "Ik fiets." }, stop.signal);
    expect(ai.calls[0]!.signal).toBe(stop.signal);
  });
  it("reads a right answer without extras", async () => {
    expect(
      await checkUse(answering('{"verdict":"right","better":"x"}'), {
        word: "fiets",
        sentence: "Ik fiets.",
      }),
    ).toEqual({ verdict: "right" });
  });
  it("reads an almost with the better sentence and why", async () => {
    const r = await checkUse(
      answering('{"verdict":"almost","better":"Gisteren ging ik.","why":"The verb goes second."}'),
      { word: "fiets", sentence: "Gisteren ik ging." },
    );
    expect(r).toEqual({
      verdict: "almost",
      better: "Gisteren ging ik.",
      why: "The verb goes second.",
    });
  });
  it("keeps the grammar point when it is one of Practice's, and the words used wrong", async () => {
    const r = await checkUse(
      answering(
        '{"verdict":"almost","better":"Het grote huis.","why":"Adjectives take -e.","point":"adjective-e","wrong":["groot"]}',
      ),
      { word: "huis", sentence: "Het groot huis." },
    );
    expect(r).toMatchObject({ point: "adjective-e", wrong: ["groot"] });
    const other = await checkUse(answering('{"verdict":"almost","point":"spelling"}'), {
      word: "huis",
      sentence: "x",
    });
    expect(other.point).toBeUndefined();
  });

  it("says so when the answer can't be read", async () => {
    await expect(checkUse(answering("no json"), { word: "x", sentence: "y" })).rejects.toThrow(
      /could not be read/,
    );
  });
});
