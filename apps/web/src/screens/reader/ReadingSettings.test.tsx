import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { DEFAULT_PREFS } from "./readerPrefs.js";
import { type ModeSettings, ReadingSettings } from "./ReadingSettings.js";

describe("ReadingSettings", () => {
  it("the Aa panel has no English from AI", async () => {
    // An older caller may still pass aiReady: the panel offers no AI English either way.
    const settings = {
      mode: "side",
      newWords: { value: "auto", onChange: () => {} },
      marks: { on: true, onToggle: () => {} },
      aiReady: true,
    } as ModeSettings;
    render(<ReadingSettings prefs={DEFAULT_PREFS} onChange={() => {}} settings={settings} />);
    await userEvent.click(screen.getByRole("button", { name: "Reading settings" }));
    const pop = await screen.findByRole("dialog", { name: "Reading settings" });
    expect(within(pop).getByRole("radiogroup", { name: "English" })).toBeTruthy();
    expect(within(pop).queryByText(/English from AI/)).toBeNull();
  });
});
