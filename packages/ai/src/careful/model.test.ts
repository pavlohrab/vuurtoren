import { describe, expect, it } from "vitest";
import { PRESETS } from "../presets.js";
import { carefulModel, readsImages } from "./model.js";

describe("readsImages", () => {
  const defaults: Record<string, boolean> = {
    anthropic: true,
    openai: true,
    gemini: true,
    openrouter: true,
    groq: false,
    deepseek: false,
    mistral: false,
    ollama: false,
    lmstudio: false,
    custom: false,
  };
  for (const p of PRESETS) {
    it(`preset default of ${p.id}`, () => {
      expect(readsImages(p.id, p.defaultModel)).toBe(defaults[p.id]);
    });
  }
  it("pins the preset defaults named in the brief", () => {
    expect(PRESETS.find((p) => p.id === "openai")?.defaultModel).toBe("gpt-6.2-sol");
    expect(PRESETS.find((p) => p.id === "groq")?.defaultModel).toBe("llama-3.3-70b-versatile");
  });
  it("vision models", () => {
    expect(readsImages("groq", "meta-llama/llama-4-scout-17b-16e-instruct")).toBe(true);
    expect(readsImages("mistral", "pixtral-large-latest")).toBe(true);
    expect(readsImages("mistral", "mistral-medium-latest")).toBe(true);
    expect(readsImages("openrouter", "anthropic/claude-sonnet-5.5")).toBe(true);
    expect(readsImages("openai", "o3")).toBe(true);
  });
  it("text-only and unknown models", () => {
    expect(readsImages("openai", "gpt-3.5-turbo")).toBe(false);
    expect(readsImages("openrouter", "meta-llama/llama-3.3-70b-instruct")).toBe(false);
    expect(readsImages("ollama", "llava")).toBe(false);
    expect(readsImages("anthropic", "")).toBe(false);
  });
});

describe("readsImages text-only models of a vision family", () => {
  it("is false for them", () => {
    expect(readsImages("openai", "o3-mini")).toBe(false);
    expect(readsImages("openai", "o3-mini-high")).toBe(false);
    expect(readsImages("anthropic", "claude-2.1")).toBe(false);
    expect(readsImages("anthropic", "claude-instant-1.2")).toBe(false);
    expect(readsImages("openrouter", "anthropic/claude-2.1")).toBe(false);
    expect(readsImages("openrouter", "anthropic/claude-instant-1.2")).toBe(false);
    expect(readsImages("mistral", "mistral-medium-2312")).toBe(false);
    expect(readsImages("gemini", "gemini-embedding-001")).toBe(false);
    expect(readsImages("openrouter", "google/gemini-embedding-001")).toBe(false);
  });
  it("stays true for the vision models next to them", () => {
    expect(readsImages("openai", "o3")).toBe(true);
    expect(readsImages("openai", "o3-pro")).toBe(true);
    expect(readsImages("openai", "o4-mini")).toBe(true);
    expect(readsImages("anthropic", "claude-3-5-sonnet-20241022")).toBe(true);
    expect(readsImages("anthropic", "claude-opus-4-1")).toBe(true);
    expect(readsImages("anthropic", "claude-haiku-5-5")).toBe(true);
    expect(readsImages("openrouter", "anthropic/claude-3.5-sonnet")).toBe(true);
    expect(readsImages("openrouter", "anthropic/claude-opus-4.5")).toBe(true);
    expect(readsImages("mistral", "mistral-medium-2505")).toBe(true);
  });
});

describe("carefulModel", () => {
  it("anthropic always gets Sonnet", () => {
    expect(carefulModel("anthropic", "claude-haiku-5-5")).toBe("claude-sonnet-5-5");
  });
  it("openrouter gets the pinned Sonnet id", () => {
    expect(carefulModel("openrouter", "google/gemini-2.5-flash")).toBe(
      "anthropic/claude-sonnet-5.5",
    );
  });
  it("others keep the chosen model", () => {
    expect(carefulModel("gemini", "gemini-2.5-flash")).toBe("gemini-2.5-flash");
    expect(carefulModel("custom", "x")).toBe("x");
  });
});
