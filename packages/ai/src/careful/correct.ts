import { AIError, type AIProvider, type ChatResult, type Usage } from "../types.js";
import {
  applyCorrections,
  broughtInWords,
  isPoorPage,
  type CarefulChange,
  type CarefulLeftOutResult,
} from "./apply.js";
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
  | {
      status: "reread";
      ours: CarefulBlock[];
      /** The first pass's changes, brought-in words and left-out blocks that made `ours`. */
      changes: CarefulChange[];
      broughtIn: string[];
      leftOut: CarefulLeftOutResult[];
      theirs: CarefulBlock[];
      /** The copies of words `theirs` holds beyond the page's blocks and left-out blocks. */
      theirsBroughtIn: string[];
      usage?: Usage;
      ms: number;
    }
  | {
      status: "unchanged";
      reason: "not-json" | "provider" | "empty";
      error?: AIError;
      usage?: Usage;
    };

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
 * as we read it (isPoorPage on the page as sent), is read again whole from the photo and both
 * readings are returned: `ours` is the corrected blocks with the changes, brought-in words and
 * left-out blocks of that pass, or the page's blocks when the answer was a `reread` op; `theirs` is
 * the second reading with the words it brings in. If that second reading fails or is empty, a poor
 * page keeps its corrections and a `reread` op leaves the page unchanged. A provider error or an
 * answer that is not JSON leaves the page unchanged; usage already spent is carried on. An abort
 * and any error that is not an AIError are rethrown.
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
  const spent = first.usage ? { usage: first.usage } : {};
  if (!first.text.trim()) return { status: "unchanged", reason: "empty", ...spent };
  const ops = parseCorrections(first.text);
  if (!ops) return { status: "unchanged", reason: "not-json", ...spent };

  const result = applyCorrections(page, ops);
  const wantsReread = result.reread !== undefined || isPoorPage(page, opts.flags);
  if (!wantsReread) {
    return {
      status: "corrected",
      result,
      ...spent,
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
  const usage = add(first.usage, second instanceof AIError ? undefined : second.usage);
  if (theirs.length === 0) {
    // A failed or empty second reading: a poor page keeps its corrections; a reread op has none.
    if (result.reread === undefined) {
      return {
        status: "corrected",
        result,
        ...(usage ? { usage } : {}),
        ms: Date.now() - t0,
      };
    }
    return {
      status: "unchanged",
      reason: second instanceof AIError ? "provider" : "empty",
      ...(second instanceof AIError ? { error: second } : {}),
      ...(usage ? { usage } : {}),
    };
  }
  const poor = result.reread === undefined;
  return {
    status: "reread",
    ours: poor ? result.blocks : page.blocks,
    changes: poor ? result.changes : [],
    broughtIn: poor ? result.broughtIn : [],
    leftOut: poor ? result.leftOut : [...page.leftOut],
    theirs,
    theirsBroughtIn: broughtInWords(page, theirs),
    ...(usage ? { usage } : {}),
    ms: Date.now() - t0,
  };
}
