import type { ProviderId } from "../types.js";

/**
 * OpenRouter's Sonnet id, checked against https://openrouter.ai/api/v1/models
 * on 2026-12-18 (input_modalities: text, image, file).
 */
export const CAREFUL_OPENROUTER = "anthropic/claude-sonnet-5.5";

const CAREFUL_ANTHROPIC = "claude-sonnet-5-5";

/** The model careful mode uses: Sonnet on Anthropic and OpenRouter, the chosen one elsewhere. */
export function carefulModel(provider: ProviderId, chosen: string): string {
  if (provider === "anthropic") return CAREFUL_ANTHROPIC;
  if (provider === "openrouter") return CAREFUL_OPENROUTER;
  return chosen;
}

/**
 * Model ids known to accept image parts, per provider. Text-only providers
 * (deepseek, ollama, lmstudio, custom) are absent, and an unknown provider or
 * model means false. Every caller must check this before sending a page image.
 */
const VISION: Partial<Record<ProviderId, RegExp>> = {
  anthropic: /^claude-([3-9]|opus-|sonnet-|haiku-)/,
  openai: /^(gpt-4o|gpt-4\.1|gpt-5|gpt-6|o3(?!-mini)(?=$|-)|o4(?=$|-))/,
  gemini: /^gemini-(?!embedding)/,
  openrouter:
    /^(anthropic\/claude-([3-9]|opus-|sonnet-|haiku-)|openai\/gpt-(4o|4\.1|5|6)|google\/gemini-(?!embedding))/,
  mistral: /^(pixtral-|mistral-medium-(?!2312))/,
  groq: /^meta-llama\/llama-4-/,
};

export function readsImages(provider: ProviderId, model: string): boolean {
  return VISION[provider]?.test(model) ?? false;
}
