import { describe, expect, it } from "vitest";
import { postJson } from "./http.js";
import type { AIError } from "./types.js";

const answering = (status: number, body: unknown) =>
  (async () =>
    new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status,
    })) as unknown as typeof fetch;

const failure = (fetchImpl: typeof fetch, url = "https://api.example.com/v1/x") =>
  postJson(fetchImpl, url, {}, {}).then(
    () => {
      throw new Error("expected a failure");
    },
    (e: unknown) => e as AIError,
  );

const down = (async () => {
  throw new TypeError("Failed to fetch");
}) as unknown as typeof fetch;

describe("postJson", () => {
  it.each([
    [401, { error: { message: "bad key" } }, "auth"],
    [403, { error: { message: "no access" } }, "auth"],
    [402, { error: { message: "Payment required" } }, "quota"],
    [429, { error: { code: "insufficient_quota", message: "x" } }, "quota"],
    [429, { error: { type: "insufficient_quota", message: "x" } }, "quota"],
    [400, { error: { message: "Your credit balance is too low to access the API." } }, "quota"],
    [429, { error: { message: "You exceeded your current quota." } }, "quota"],
    [403, "Your credit balance is too low", "quota"],
    [429, { error: { message: "Too many requests" } }, "rate-limit"],
    [500, "oops", "server"],
    [529, { error: { type: "overloaded_error" } }, "server"],
    [400, { error: { message: "bad" } }, "bad-request"],
    [404, { error: { message: "model: x" } }, "bad-request"],
  ])("maps status %i with %j to %s", async (status, body, kind) => {
    const e = await failure(answering(status, body));
    expect(e.name).toBe("AIError");
    expect(e.kind).toBe(kind);
    expect(e.status).toBe(status);
  });

  it("calls a reply that is not JSON unusable", async () => {
    const e = await failure(answering(200, "<html>"));
    expect(e.kind).toBe("unusable");
    expect(e.status).toBeUndefined();
  });

  it.each([
    ["https://api.anthropic.com/v1/messages", "api.anthropic.com", false],
    ["https://api.openai.com/v1/chat/completions", "api.openai.com", false],
    ["https://openrouter.ai/api/v1/x", "openrouter.ai", false],
    // Not one of the app's own presets: a mistyped address is likely.
    ["https://api.opnai.com/v1/x", "api.opnai.com", true],
    ["http://localhost:11434/v1/x", "localhost:11434", true],
    ["http://127.0.0.1:1234/v1/x", "127.0.0.1:1234", true],
    ["http://[::1]:1234/v1/x", "[::1]:1234", true],
    ["http://10.0.0.2/v1/x", "10.0.0.2", true],
    ["http://172.16.0.1/v1/x", "172.16.0.1", true],
    ["http://172.31.9.1/v1/x", "172.31.9.1", true],
    ["http://192.168.1.5:1234/v1/x", "192.168.1.5:1234", true],
    ["http://nas.local/v1/x", "nas.local", true],
    ["http://nas:8000/v1/x", "nas:8000", true],
  ])("an unreachable %s: its host and whether to check the address", async (url, host, check) => {
    const e = await failure(down, url);
    expect(e.kind).toBe("cors");
    expect(e.address).toEqual({ host, check });
  });
});
