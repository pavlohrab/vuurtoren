import { describe, expect, it } from "vitest";
import { providerOf } from "./config.js";

describe("providerOf", () => {
  it("defaults to openai", () => {
    expect(providerOf(undefined)).toBe("openai");
    expect(providerOf("")).toBe("openai");
  });

  it("accepts openai and anthropic", () => {
    expect(providerOf("openai")).toBe("openai");
    expect(providerOf("anthropic")).toBe("anthropic");
  });

  it("rejects any other provider", () => {
    expect(providerOf("ollama")).toBeNull();
    expect(providerOf("Anthropic")).toBeNull();
  });
});
