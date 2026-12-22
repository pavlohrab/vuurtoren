import { postJson } from "./http.js";
import { presetFor } from "./presets.js";
import {
  AIError,
  type AIProvider,
  type ChatMessage,
  type ChatRequest,
  type ChatResult,
  type FetchLike,
  type ProviderConfig,
  splitSystem,
} from "./types.js";

interface CompletionBody {
  choices?: { message?: { content?: string | null }; finish_reason?: string }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number };
  };
}

/**
 * Adapter for any OpenAI Chat Completions compatible endpoint (OpenAI, OpenRouter, Groq,
 * DeepSeek, Mistral, Gemini's compat layer, Ollama, LM Studio, ...).
 */
/** The least answer length a reasoning model gets: its thinking plus the text. */
const REASONING_MIN_TOKENS = 16_000;

function wireMessage(m: ChatMessage): unknown {
  if (typeof m.content === "string") return m;
  return {
    role: m.role,
    content: m.content.map((p) =>
      p.type === "text"
        ? p
        : { type: "image_url", image_url: { url: `data:${p.mediaType};base64,${p.data}` } },
    ),
  };
}

export function createOpenAICompatible(
  config: ProviderConfig,
  fetchImpl: FetchLike = (...a) => globalThis.fetch(...a),
): AIProvider {
  const base = config.baseUrl.replace(/\/$/, "");
  const jsonMode = presetFor(config.provider).jsonMode;
  // OpenAI's newer models reject `max_tokens`; every other host still expects it.
  const limitField = config.provider === "openai" ? "max_completion_tokens" : "max_tokens";
  // OpenAI's reasoning models (gpt-5 and up, o-series) think at medium by default and can spend the
  // whole answer length on it before writing a word (gpt-5-mini on a short story). Low thinking is
  // plenty for Vuurtoren's tasks.
  const reasoning =
    config.provider === "openai" && /^(gpt-[5-9]|o\d)/.test(config.model) ? "low" : null;
  return {
    config,
    async chat(req: ChatRequest): Promise<ChatResult> {
      const sys = splitSystem(req.system);
      const system = sys.extra ? `${sys.cached}\n\n${sys.extra}` : sys.cached;
      const body: Record<string, unknown> = {
        model: config.model,
        messages: [{ role: "system", content: system }, ...req.messages.map(wireMessage)],
        // Thinking counts against the limit too: a reasoning model gets room for both (gpt-5 ran
        // out at 4,096 on a 400-word dialogue). Only what it uses is billed.
        [limitField]: reasoning
          ? Math.max(req.maxTokens ?? 2048, REASONING_MIN_TOKENS)
          : (req.maxTokens ?? 2048),
        ...(reasoning ? { reasoning_effort: reasoning } : {}),
        ...(req.json && jsonMode ? { response_format: { type: "json_object" } } : {}),
      };
      const headers: Record<string, string> = config.apiKey
        ? { authorization: `Bearer ${config.apiKey}` }
        : {};
      const res = (await postJson(
        fetchImpl,
        `${base}/chat/completions`,
        headers,
        body,
        req.signal,
      )) as CompletionBody;
      const choice = res.choices?.[0];
      const text = choice?.message?.content;
      if (typeof text !== "string" || !text.trim()) {
        if (choice?.finish_reason === "length")
          throw new AIError(
            "The model used its whole answer length before writing any text (reasoning models think first). Choose a model without long thinking, or try again.",
            "unusable",
          );
        throw new AIError("The model returned no text.", "unusable");
      }
      const u = res.usage;
      return {
        text,
        ...(u
          ? {
              usage: {
                inputTokens: u.prompt_tokens ?? 0,
                outputTokens: u.completion_tokens ?? 0,
                ...(u.prompt_tokens_details?.cached_tokens !== undefined
                  ? { cachedTokens: u.prompt_tokens_details.cached_tokens }
                  : {}),
              },
            }
          : {}),
      };
    },
  };
}
