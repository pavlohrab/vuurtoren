import { describe, expect, it } from "vitest";
import { makeAnalyze, probeNlp } from "./nlp.js";

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status }));

describe("makeAnalyze", () => {
  it("returns the tokens and counts failures", async () => {
    let n = 0;
    const nlp = makeAnalyze("http://x.test/", (() =>
      ++n === 1 ? json([{ tokens: [{ text: "a" }] }]) : json({}, 500)) as typeof fetch);
    expect(await nlp.analyze("a")).toEqual([{ text: "a" }]);
    await expect(nlp.analyze("b")).rejects.toThrow("analyze 500");
    expect(nlp.failures()).toBe(1);
  });
});

describe("probeNlp", () => {
  it("is true when /health answers ok, false otherwise", async () => {
    const seen: string[] = [];
    const ok = (async (u: string) => (
      seen.push(u),
      json({ status: "ok" })
    )) as unknown as typeof fetch;
    expect(await probeNlp("http://x.test", ok)).toBe(true);
    expect(seen).toEqual(["http://x.test/health"]);
    expect(await probeNlp("http://x.test", (() => json({}, 503)) as typeof fetch)).toBe(false);
    expect(
      await probeNlp("http://x.test", (() => Promise.reject(new Error("down"))) as typeof fetch),
    ).toBe(false);
  });
});
