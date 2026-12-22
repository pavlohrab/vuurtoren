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
    [408, "", "timeout"],
    // A model the provider does not have, whatever status it comes with.
    [404, { error: { message: "model: x" } }, "model"],
    [404, "Not Found", "model"],
    [400, { error: { message: "The model `gpt-x` does not exist" } }, "model"],
    [400, { error: { message: "model not found" } }, "model"],
    [400, { error: { message: "Model Not Exist" } }, "model"],
    [400, { error: { code: "model_decommissioned", message: "x" } }, "model"],
    [403, { error: { code: "model_not_found", message: "No access to it" } }, "model"],
    [400, { error: { message: "max_tokens is too large for this model" } }, "bad-request"],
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

  const GEMINI = {
    error: {
      code: 400,
      message: "API key not valid. Please pass a valid API key.",
      status: "INVALID_ARGUMENT",
      details: [{ reason: "API_KEY_INVALID" }],
    },
  };

  it.each([
    ["as an object", GEMINI],
    ["inside an array", [GEMINI]],
  ])("takes Gemini's refused key %s as a refused key", async (_name, body) => {
    const e = await failure(answering(400, body));
    expect(e.kind).toBe("auth");
    expect(e.message).toBe("400: API key not valid. Please pass a valid API key.");
  });

  it.each([
    ["the connection drops", new TypeError("network error")],
    ["the stream breaks", new TypeError("Error in input stream")],
  ])("says the provider can't be reached when %s while the answer is read", async (_n, cause) => {
    for (const status of [200, 500]) {
      const dropped = (async () => ({
        ok: status === 200,
        status,
        text: () => Promise.reject(cause),
      })) as unknown as typeof fetch;
      // Also for a local address: it answered, so the address is right.
      const e = await failure(dropped, "http://localhost:11434/v1/x");
      expect(e.kind).toBe("network");
      expect(e.address).toBeUndefined();
      expect(e.message).toBe(cause.message);
    }
  });

  it("asks to check an address that is not a URL", async () => {
    const e = await failure(down, "192.168.1.5:8000/v1/x");
    expect(e.kind).toBe("cors");
    expect(e.address).toEqual({ host: "192.168.1.5:8000", check: true });
  });

  it("leaves an abort while the answer is read an abort", async () => {
    const stop = (async () => ({
      ok: true,
      status: 200,
      text: () => Promise.reject(new DOMException("stopped", "AbortError")),
    })) as unknown as typeof fetch;
    await expect(failure(stop)).resolves.toMatchObject({ name: "AbortError" });
  });

  const SENTENCE = "Gisteren ik ben met de fiets naar mijn werk gegaan.";
  const send = (reply: unknown, key = "sk-proj-AbC123dEf456GhI789") =>
    postJson(
      answering(400, reply),
      "https://api.example.com/v1/x",
      { authorization: `Bearer ${key}` },
      {
        model: "gpt-x",
        messages: [
          { role: "system", content: "You check one Dutch sentence written by a learner." },
          { role: "user", content: `Word: fiets (bike)\nSentence: ${SENTENCE}` },
        ],
      },
    ).then(
      () => "",
      (e: unknown) => (e as AIError).message,
    );

  it.each([
    ["the key it sent", "Incorrect API key: sk-proj-AbC123dEf456GhI789", "AbC123"],
    ["a masked key", "Received=sk-proj-AbC1********GhI7", "AbC1"],
    ["someone's Google key", "bad key AIzaSyA1234567890abcdefghijk", "AIza"],
    ["the sentence", `Invalid input: ${SENTENCE}`, "fiets"],
    ["part of the sentence", "Bad text near 'met de fiets naar mijn werk'", "fiets"],
    ["the instructions", "Rejected: check one Dutch sentence written by a learner", "Dutch"],
  ])("keeps %s out of the error", async (_name, said, secret) => {
    const message = await send({ error: { message: said } });
    expect(message).toMatch(/^400: /);
    expect(message).not.toContain(secret);
  });

  it("takes a short key out too, and a whole request echoed as the body", async () => {
    expect(await send({ error: { message: "bad key hunter2" } }, "hunter2")).toBe(
      "400: bad key <removed>",
    );
    const echoed = await send(`{"input":"Sentence: ${SENTENCE}"}`);
    expect(echoed).not.toContain("fiets");
  });

  it("knows the case also when what it is judged by is taken out", async () => {
    // The key is a word of the provider's own sentence.
    const e = await postJson(
      answering(400, { error: { message: "The model x does not exist" } }),
      "https://api.example.com/v1/x",
      { authorization: "Bearer model" },
      {},
    ).catch((x: unknown) => x as AIError);
    expect(e).toMatchObject({ kind: "model", message: "400: The <removed> x does not exist" });
  });

  it("keeps the provider's own words", async () => {
    expect(await send({ error: { message: "The model `gpt-x` does not exist" } })).toBe(
      "400: The model `gpt-x` does not exist",
    );
  });
});
