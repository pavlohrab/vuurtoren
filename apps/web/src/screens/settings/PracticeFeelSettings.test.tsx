import { ToastProvider } from "@app/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFeel } from "../../practice/feel.js";
import { ServicesProvider } from "../../services/context.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";
import { PracticeFeelSettings } from "./PracticeFeelSettings.js";

const pointer = (kind: "fine" | "coarse") =>
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: q === "(hover: hover) and (pointer: fine)" && kind === "fine",
    media: q,
  }));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

const show = (services: AppServices = createMockServices({ latencyMs: 0, native: true })) =>
  render(
    <ToastProvider>
      <ServicesProvider services={services}>
        <QueryClientProvider client={new QueryClient()}>
          <PracticeFeelSettings />
        </QueryClientProvider>
      </ServicesProvider>
    </ToastProvider>,
  );

const row = () => screen.queryByRole("switch", { name: /^Keys for answers/ });

describe("the switch for the keys that answer", () => {
  it("the row shows with a mouse and not on a phone", () => {
    pointer("fine");
    show();
    expect(row()).toBeChecked();
    expect(
      screen.getByText("The number keys, Enter, Space and Z answer in a lesson and in Review."),
    ).toBeInTheDocument();
    cleanup();
    pointer("coarse");
    show();
    expect(row()).toBeNull();
  });

  it("is remembered on this device", async () => {
    pointer("fine");
    show();
    await userEvent.click(row()!);
    expect(readFeel().keysForAnswers).toBe(false);
  });
});

describe("each switch of this device saves its own setting", () => {
  it.each([
    ["F3", /^Sounds/, "sounds"],
    ["F4", /^Movement/, "movement"],
    ["F5", /^Say the word when its details open/, "sayOnCard"],
    ["F6", /^Buzz on a/, "vibrate"],
  ] as const)("%s %s", async (_, name, key) => {
    pointer("coarse");
    show();
    const before = readFeel();
    await userEvent.click(screen.getByRole("switch", { name }));
    expect(readFeel()).toEqual({ ...before, [key]: !before[key] });
  });
});

describe("Sound and movement", () => {
  const find = (name: RegExp) => screen.findByRole("switch", { name });
  const word = () => find(/^Say the word when a card shows/);
  const sentence = () => find(/^Then say its sentence/);

  it("buzz only on a phone, keys only on a computer", () => {
    const buzz = () => screen.queryByRole("switch", { name: "Buzz on a wrong answer" });
    pointer("coarse");
    show();
    expect(buzz()).not.toBeNull();
    expect(row()).toBeNull();
    cleanup();
    pointer("fine");
    show();
    expect(buzz()).toBeNull();
    expect(row()).not.toBeNull();
  });

  it("F2 each card switch saves only its own field, also when two are turned quickly", async () => {
    const base = createMockServices({ latencyMs: 20, native: true });
    const saveSettings = vi.fn(base.saveSettings);
    show({ ...base, saveSettings });
    const first = await word();
    const second = await sentence();
    await userEvent.click(second);
    await userEvent.click(first);
    await waitFor(() => expect(saveSettings).toHaveBeenCalledTimes(2));
    expect(saveSettings.mock.calls.map((c) => c[0])).toEqual([
      { autoplaySentence: false },
      { autoplayWord: false },
    ]);
    expect(first).not.toBeChecked();
  });

  it("the sentence is off while the word is off, and says why", async () => {
    const base = createMockServices({ latencyMs: 0, native: true });
    await base.saveSettings({ autoplayWord: false, autoplaySentence: true });
    show(base);
    const second = await sentence();
    expect(second).not.toBeChecked();
    expect(second).toHaveAttribute("aria-disabled", "true");
    expect(second).toHaveAccessibleDescription(/Say the word when a card shows/);
    await userEvent.click(second);
    expect((await base.getSettings()).autoplaySentence).toBe(true);
  });

  it("a failed save stays told until that setting is saved", async () => {
    const base = createMockServices({ latencyMs: 0, native: true });
    let fail = true;
    show({
      ...base,
      saveSettings: async (patch) => {
        if (patch.autoplaySentence !== undefined && fail) throw new Error("disk full");
        return base.saveSettings(patch);
      },
    });
    const [first, second] = [await word(), await sentence()];
    await userEvent.click(second);
    expect(await screen.findByText(/^Not saved:/)).toBeInTheDocument();
    await userEvent.click(first);
    await waitFor(async () => expect((await base.getSettings()).autoplayWord).toBe(false));
    await waitFor(() => expect(first).not.toBeChecked());
    expect(screen.getByText(/^Not saved:/)).toBeInTheDocument();
    await userEvent.click(first);
    fail = false;
    await userEvent.click(second);
    await waitFor(() => expect(screen.queryByText(/^Not saved:/)).toBeNull());
  });

  it("a save that fails shows the saved value and says so", async () => {
    const base = createMockServices({ latencyMs: 0, native: true });
    show({
      ...base,
      saveSettings: async () => {
        throw new Error("disk full");
      },
    });
    const first = await word();
    await userEvent.click(first);
    expect(await screen.findByText(/^Not saved:/)).toBeInTheDocument();
    await waitFor(() => expect(first).toBeChecked());
  });
});
