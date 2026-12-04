// The job's settings read from the environment.

/** NEWS_PROVIDER: openai (the default) or anthropic; null for anything else. */
export function providerOf(value: string | undefined): "openai" | "anthropic" | null {
  if (!value) return "openai";
  return value === "openai" || value === "anthropic" ? value : null;
}
