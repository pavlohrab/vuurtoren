import { createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { beforeEach, describe, expect, it } from "vitest";
import { defaultProfile } from "@app/core";
import { markSaved, savedBefore } from "./saved.js";

const DRAFT = "vuurtoren.onboarding";

async function library(has: { profile?: boolean; text?: string }) {
  const repo = await createRepository(await createNodeDriver());
  if (has.profile) await repo.append({ type: "LanguageProfileSet", profile: defaultProfile("nl") });
  if (has.text !== undefined) {
    await repo.append({
      type: "TextImported",
      textId: "t1",
      title: "Een tekst",
      lang: "nl",
      source: { kind: "paste", ...(has.text ? { ref: has.text } : {}) },
      content: "De trein is laat.",
    });
  }
  return repo;
}

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem(DRAFT, JSON.stringify({ step: "starter" }));
  history.replaceState(null, "", "/welcome");
});

describe("the mark that this browser has saved data", () => {
  it("is there after the first start with saved data", async () => {
    expect(savedBefore()).toBe(false);
    await markSaved(await library({}));
    expect(savedBefore()).toBe(true);
  });

  it("drops the draft an empty session left, at the first start that sets the mark", async () => {
    await markSaved(await library({ profile: true, text: "" }));
    expect(localStorage.getItem(DRAFT)).toBeNull();
    expect(location.pathname).toBe("/");
  });

  it.each([
    ["nothing yet", {}],
    ["a profile, no text", { profile: true }],
    ["a profile and the first story", { profile: true, text: "story:de-trein" }],
    ["a profile and a news text", { profile: true, text: "news:2026-12-14:de-trein" }],
  ])("keeps the draft of someone in the middle of onboarding: %s", async (_, has) => {
    await markSaved(await library(has));
    expect(localStorage.getItem(DRAFT)).not.toBeNull();
    expect(location.pathname).toBe("/welcome");
  });

  it("keeps the draft of someone who does onboarding again on purpose", async () => {
    const repo = await library({ profile: true, text: "" });
    localStorage.removeItem(DRAFT);
    await markSaved(repo);
    localStorage.setItem(DRAFT, JSON.stringify({ step: "decks" }));
    history.replaceState(null, "", "/welcome");
    await markSaved(repo);
    expect(localStorage.getItem(DRAFT)).not.toBeNull();
    expect(location.pathname).toBe("/welcome");
  });
});
