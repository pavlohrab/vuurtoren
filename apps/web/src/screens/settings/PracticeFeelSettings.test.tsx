import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFeel } from "../../practice/feel.js";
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

const row = () => screen.queryByRole("checkbox", { name: /^Keys for answers/ });

describe("the switch for the keys that answer", () => {
  it("the row shows with a mouse and not on a phone", () => {
    pointer("fine");
    render(<PracticeFeelSettings />);
    expect(row()).toBeChecked();
    expect(
      screen.getByText("The number keys, Enter, Space and Z answer in a lesson and in Review."),
    ).toBeInTheDocument();
    cleanup();
    pointer("coarse");
    render(<PracticeFeelSettings />);
    expect(row()).toBeNull();
  });

  it("is remembered on this device", async () => {
    pointer("fine");
    render(<PracticeFeelSettings />);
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
    render(<PracticeFeelSettings />);
    const before = readFeel();
    await userEvent.click(screen.getByRole("checkbox", { name }));
    expect(readFeel()).toEqual({ ...before, [key]: !before[key] });
  });
});
