import { AIError, type AIProvider, type ChatResult, type Usage } from "../types.js";
import { applyCorrections, isPoorPage } from "./apply.js";
import {
  markdownBlocks,
  pageMessage,
  parseCorrections,
  type CarefulBlock,
  type CarefulPage,
} from "./page.js";
import { CORRECT_PROMPT, READ_PROMPT } from "./prompts.js";

export type CarefulOutcome =
  | { status: "corrected"; result: ReturnType<typeof applyCorrections>; usage?: Usage; ms: number }
  | { status: "reread"; ours: CarefulBlock[]; theirs: CarefulBlock[]; usage?: Usage; ms: number }
  | { status: "unchanged"; reason: "not-json" | "provider" | "empty"; error?: AIError };

const MAX_TOKENS = 4096;

function add(a: Usage | undefined, b: Usage | undefined): Usage | undefined {
  if (!a || !b) return a ?? b;
  const cached = (a.cachedTokens ?? 0) + (b.cachedTokens ?? 0);
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    ...(a.cachedTokens !== undefined || b.cachedTokens !== undefined
      ? { cachedTokens: cached }
      : {}),
  };
}

/**
 * One page, end to end: ask for corrections and apply them. A `reread` op, or a page that is poor
 * after the corrections, is read again whole from the photo and both readings are returned. A
 * provider error or an unreadable answer leaves the page unchanged; an abort is rethrown.
 */
export async function correctPage(
  ai: AIProvider,
  page: CarefulPage,
  opts: { flags: number; signal?: AbortSignal },
): Promise<CarefulOutcome> {
  const t0 = Date.now();
  const signal = opts.signal;
  const ask = async (req: Parameters<AIProvider["chat"]>[0]): Promise<ChatResult | AIError> => {
    try {
      return await ai.chat(req);
    } catch (e) {
      if (signal?.aborted || (e instanceof Error && e.name === "AbortError")) throw e;
      if (e instanceof AIError) return e;
      throw e;
    }
  };

  const first = await ask({
    system: CORRECT_PROMPT,
    messages: [pageMessage(page)],
    json: true,
    maxTokens: MAX_TOKENS,
    ...(signal ? { signal } : {}),
  });
  if (first instanceof AIError) return { status: "unchanged", reason: "provider", error: first };
  if (!first.text.trim()) return { status: "unchanged", reason: "empty" };
  const ops = parseCorrections(first.text);
  if (!ops) return { status: "unchanged", reason: "not-json" };

  const result = applyCorrections(page, ops);
  const wantsReread = result.reread !== undefined || isPoorPage(page, opts.flags);
  if (!wantsReread) {
    return {
      status: "corrected",
      result,
      ...(first.usage ? { usage: first.usage } : {}),
      ms: Date.now() - t0,
    };
  }

  const second = await ask({
    system: READ_PROMPT,
    messages: [{ role: "user", content: [{ type: "image", ...page.image }] }],
    maxTokens: MAX_TOKENS,
    ...(signal ? { signal } : {}),
  });
  const theirs = second instanceof AIError ? [] : markdownBlocks(second.text);
  if (theirs.length === 0) {
    // A failed or empty second reading: keep the corrections, unless the model itself asked to reread.
    if (result.reread === undefined) {
      return {
        status: "corrected",
        result,
        ...(first.usage ? { usage: first.usage } : {}),
        ms: Date.now() - t0,
      };
    }
    return second instanceof AIError
      ? { status: "unchanged", reason: "provider", error: second }
      : { status: "unchanged", reason: "empty" };
  }
  const usage = add(first.usage, second instanceof AIError ? undefined : second.usage);
  return {
    status: "reread",
    ours: page.blocks,
    theirs,
    ...(usage ? { usage } : {}),
    ms: Date.now() - t0,
  };
}
