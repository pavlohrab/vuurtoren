import { describe, expect, it } from "vitest";
import pageJson from "./fixtures/page.json";
import replyClean from "./fixtures/reply-clean.json";
import replyFixes from "./fixtures/reply-fixes.json";
import replyInvented from "./fixtures/reply-invented.json";
import replyReread from "./fixtures/reply-reread.json";
import notJson from "./fixtures/reply-not-json.txt?raw";
import { applyCorrections } from "./apply.js";
import { correctPage } from "./correct.js";
import { parseCorrections, type CarefulPage } from "./page.js";
import { CORRECT_PROMPT, READ_PROMPT } from "./prompts.js";
import { fakeProvider } from "../test-util.js";
import { AIError } from "../types.js";

const page = pageJson as CarefulPage;
const reply = (r: unknown): string => JSON.stringify(r);
const MD = "# Het bijenhuisje\n\nEen alinea.";

describe("correctPage", () => {
  it("applies the corrections of one answer", async () => {
    const ai = fakeProvider([reply(replyFixes)]);
    const out = await correctPage(ai, page, { flags: 0 });
    expect(out.status).toBe("corrected");
    if (out.status !== "corrected") return;
    expect(out.result.changes.length).toBeGreaterThan(0);
    expect(out.usage).toEqual({ inputTokens: 10, outputTokens: 5 });
    expect(out.ms).toBeGreaterThanOrEqual(0);
    expect(ai.calls).toHaveLength(1);
  });

  it("sends the prompt, the image and the options", async () => {
    const ai = fakeProvider([reply(replyClean)]);
    const ctl = new AbortController();
    await correctPage(ai, page, { flags: 0, signal: ctl.signal });
    const req = ai.calls[0]!;
    expect(req.system).toBe(CORRECT_PROMPT);
    expect(req.json).toBe(true);
    expect(req.maxTokens).toBe(4096);
    expect(req.signal).toBe(ctl.signal);
    const parts = req.messages[0]!.content;
    expect(Array.isArray(parts) && parts[0]).toEqual({ type: "image", ...page.image });
  });

  it("a reread op reads the page again and returns both readings", async () => {
    const ai = fakeProvider([reply(replyReread), MD]);
    const out = await correctPage(ai, page, { flags: 0 });
    expect(out.status).toBe("reread");
    if (out.status !== "reread") return;
    expect(out.ours).toEqual(page.blocks);
    expect(out.theirs.map((b) => b.text)).toEqual(["Het bijenhuisje", "Een alinea."]);
    expect(out.usage).toEqual({ inputTokens: 20, outputTokens: 10 });
    expect(ai.calls[1]!.system).toBe(READ_PROMPT);
    expect(ai.calls[1]!.messages[0]!.content).toEqual([{ type: "image", ...page.image }]);
  });

  it("a poor page is read again", async () => {
    const ai = fakeProvider([reply(replyClean), MD]);
    const out = await correctPage(ai, page, { flags: 1000 });
    expect(out.status).toBe("reread");
    expect(ai.calls).toHaveLength(2);
  });

  it("a poor page keeps its corrections when the second reading fails", async () => {
    const ai = fakeProvider([reply(replyClean), new AIError("down", "server")]);
    const out = await correctPage(ai, page, { flags: 1000 });
    expect(out.status).toBe("corrected");
  });

  it("an answer that is not JSON leaves the page unchanged", async () => {
    const out = await correctPage(fakeProvider([notJson]), page, { flags: 0 });
    expect(out).toEqual({
      status: "unchanged",
      reason: "not-json",
      usage: { inputTokens: 10, outputTokens: 5 },
    });
  });

  it("a blank answer leaves the page unchanged", async () => {
    const out = await correctPage(fakeProvider(["  "]), page, { flags: 0 });
    expect(out).toEqual({
      status: "unchanged",
      reason: "empty",
      usage: { inputTokens: 10, outputTokens: 5 },
    });
  });

  it("a provider error leaves the page unchanged", async () => {
    const err = new AIError("down", "server");
    const out = await correctPage(fakeProvider([err]), page, { flags: 0 });
    expect(out).toEqual({ status: "unchanged", reason: "provider", error: err });
  });

  it("an abort is rethrown", async () => {
    const ctl = new AbortController();
    ctl.abort();
    const abort = new DOMException("aborted", "AbortError");
    await expect(
      correctPage(fakeProvider([abort]), page, { flags: 0, signal: ctl.signal }),
    ).rejects.toBe(abort);
  });

  it("a poor page reads the corrected blocks as ours", async () => {
    const ai = fakeProvider([reply(replyFixes), MD]);
    const out = await correctPage(ai, page, { flags: 1000 });
    expect(out.status).toBe("reread");
    if (out.status !== "reread") return;
    const corrected = applyCorrections(page, parseCorrections(reply(replyFixes))!);
    expect(out.ours).toEqual(corrected.blocks);
    expect(out.ours).not.toEqual(page.blocks);
  });

  it("a poor page keeps its corrections when the second reading is empty", async () => {
    const ai = fakeProvider([reply(replyFixes), "  "]);
    const out = await correctPage(ai, page, { flags: 1000 });
    expect(out.status).toBe("corrected");
  });

  it("a reread op whose second reading fails is unchanged and carries the first usage", async () => {
    const err = new AIError("down", "server");
    const out = await correctPage(fakeProvider([reply(replyReread), err]), page, { flags: 0 });
    expect(out).toEqual({
      status: "unchanged",
      reason: "provider",
      error: err,
      usage: { inputTokens: 10, outputTokens: 5 },
    });
  });

  it("a reread op whose second reading is empty is unchanged and carries both usages", async () => {
    const out = await correctPage(fakeProvider([reply(replyReread), " "]), page, { flags: 0 });
    expect(out).toEqual({
      status: "unchanged",
      reason: "empty",
      usage: { inputTokens: 20, outputTokens: 10 },
    });
  });

  it("a second reading marks the words it brings in", async () => {
    const ai = fakeProvider([
      reply(replyReread),
      "# Het bijenhuisje\n\nEen alinea over Buitenleven.",
    ]);
    const out = await correctPage(ai, page, { flags: 0 });
    expect(out.status).toBe("reread");
    if (out.status !== "reread") return;
    // "het", "een" and "over" are on the page, "buitenleven" in a left-out block.
    expect(out.theirsBroughtIn).toEqual(["alinea"]);
    expect(out.changes).toEqual([]);
    expect(out.broughtIn).toEqual([]);
    expect(out.leftOut).toEqual(page.leftOut);
  });

  it("a poor page keeps its first pass's changes, brought-in words and left-out blocks", async () => {
    const ai = fakeProvider([reply(replyInvented), MD]);
    const out = await correctPage(ai, page, { flags: 1000 });
    expect(out.status).toBe("reread");
    if (out.status !== "reread") return;
    const corrected = applyCorrections(page, parseCorrections(reply(replyInvented))!);
    expect(corrected.broughtIn).not.toEqual([]);
    expect(out.ours).toEqual(corrected.blocks);
    expect(out.changes).toEqual(corrected.changes);
    expect(out.broughtIn).toEqual(corrected.broughtIn);
    expect(out.leftOut).toEqual(corrected.leftOut);
  });

  it("an error that is not an AIError or an abort is rethrown", async () => {
    const boom = new TypeError("boom");
    await expect(correctPage(fakeProvider([boom]), page, { flags: 0 })).rejects.toBe(boom);
  });
});
