/** The options of Practice: folded, last on the page. */
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";
import { OPTIONS_KEY, readStartOptions } from "../practiceOptions.js";
import { demo, renderApp } from "../today/testKit.js";

function voices(lang: string) {
  vi.stubGlobal(
    "SpeechSynthesisUtterance",
    class {
      constructor(public text: string) {}
    },
  );
  Object.defineProperty(window, "speechSynthesis", {
    configurable: true,
    value: { getVoices: () => [{ lang }], speak: vi.fn(), cancel: vi.fn() },
  });
}

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window, "speechSynthesis");
});

const stored = () => JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? "{}") as object;

async function options(more: Partial<AppServices> = {}, lang = "nl-NL") {
  voices(lang);
  const services = { ...demo({ day: "normal" }), ...more } as AppServices;
  const app = renderApp("/practice", services);
  const user = userEvent.setup();
  await user.click(await screen.findByRole("button", { name: /Practice options/ }));
  return { ...app, user, services };
}

const sw = (name: string | RegExp) => screen.getByRole("switch", { name });
const KINDS = ["Choose the meaning", "Write the Dutch word", "Verb and word forms", "de or het"];

describe("Practice options", () => {
  it("are folded until asked for, with what they are", async () => {
    voices("nl-NL");
    renderApp("/practice", demo({ day: "normal" }));
    const head = await screen.findByRole("button", { name: /Practice options/ });
    expect(head).toHaveAttribute("aria-expanded", "false");
    expect(head).toHaveTextContent("These are the exercises a lesson uses.");
    expect(screen.queryByRole("switch", { name: "Listening" })).toBeNull();
  });

  it("the last switch stays on", async () => {
    const { user } = await options();
    for (const n of KINDS) await user.click(sw(n));
    expect(sw("Listening")).toHaveAttribute("aria-disabled", "true");
    await user.click(sw("Listening"));
    expect(sw("Listening")).toBeChecked();
    expect(readStartOptions().skills).toEqual(["listening"]);
  });

  it("a switch holds for the day's lesson", async () => {
    const start = vi.fn(async () => null);
    const { user, history } = await options({ startToday: start });
    await user.click(sw("Listening"));
    history.push("/lesson");
    await waitFor(() =>
      expect(start).toHaveBeenCalledWith(expect.objectContaining({ off: ["listening"] })),
    );
  });

  it("Listening is off without a Dutch voice, with its reason", async () => {
    await options({}, "en-US");
    await waitFor(() => expect(sw("Listening")).toHaveAttribute("aria-disabled", "true"));
    expect(sw("Listening")).not.toBeChecked();
    expect(sw("Listening")).toHaveAccessibleDescription(/Listening needs a Dutch voice/);
  });

  it("the size is the setting", async () => {
    const services = demo({ day: "normal" });
    const save = vi.fn(services.saveSettings);
    const { user } = await options({ saveSettings: save });
    await user.click(screen.getByRole("radio", { name: "15 words" }));
    expect(save).toHaveBeenCalledWith({ lessonSize: 15 });
    expect(stored()).not.toHaveProperty("size");
  });

  it("shows the size of the settings", async () => {
    await options({
      getSettings: async () => ({
        ...(await createMockServices({ latencyMs: 0 }).getSettings()),
        lessonSize: 20,
      }),
    });
    await waitFor(() => expect(screen.getByRole("radio", { name: "20 words" })).toBeChecked());
  });

  it("an older version's size stays on the device until it is carried over", async () => {
    localStorage.setItem(OPTIONS_KEY, JSON.stringify({ skills: ["recall"], size: 15, ai: false }));
    const { user } = await options({
      saveSettings: async () => Promise.reject(new Error("full")),
    });
    expect(sw("Write the Dutch word")).toBeChecked();
    expect(sw("Choose the meaning")).not.toBeChecked();
    await user.click(sw("Choose the meaning"));
    await user.click(screen.getByRole("radio", { name: "5 words" }));
    expect(stored()).toMatchObject({ size: 15, skills: ["recall", "recognition"] });
  });

  it("AI without a key: off, with the reason", async () => {
    const services = demo({ day: "normal" });
    await options({
      aiStatus: async () => ({ ...(await services.aiStatus()), configured: false }),
    });
    const ai = sw(/Use AI/);
    await waitFor(() =>
      expect(ai).toHaveAccessibleDescription(
        "This needs your AI key. Add it in Settings → AI settings.",
      ),
    );
    expect(ai).toHaveAttribute("aria-disabled", "true");
    expect(ai).not.toBeChecked();
  });

  it("sound and movement are one line with a link to Settings", async () => {
    await options();
    const line = screen.getByText(/Sound and movement are in/);
    expect(within(line).getByRole("link")).toHaveAttribute("href", "/settings?section=words");
    expect(screen.queryByRole("checkbox", { name: /Sounds/ })).toBeNull();
  });

  it("says how many due exercises need a skill that is off", async () => {
    const services = demo({ day: "normal" });
    await options({
      practiceOverview: async () => ({
        ...(await services.practiceOverview()),
        dueSkillOff: 3,
      }),
    });
    expect(
      await screen.findByText("3 more exercises need a skill that’s off or a Dutch voice."),
    ).toBeVisible();
  });

  it("with words in Anki it does not say that", async () => {
    voices("nl-NL");
    const services = demo({ mode: "connected" });
    renderApp("/practice", {
      ...services,
      practiceOverview: async () => ({ ...(await services.practiceOverview()), dueSkillOff: 3 }),
    } as AppServices);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: /Practice options/ }));
    await screen.findByRole("switch", { name: "Listening" });
    expect(screen.queryByText(/more exercises need/)).toBeNull();
  });
});
