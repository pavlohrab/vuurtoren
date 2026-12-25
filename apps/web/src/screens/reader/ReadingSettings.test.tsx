import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { hasVolumeKeys } from "../../platform/volumeKeys.js";
import { DEFAULT_PREFS } from "./readerPrefs.js";
import { type ModeSettings, ReadingSettings } from "./ReadingSettings.js";

vi.mock("../../platform/volumeKeys.js", () => ({ hasVolumeKeys: vi.fn(() => false) }));
afterEach(() => vi.unstubAllGlobals());

/** A window that is a computer's, or a phone's. */
function frame(kind: "computer" | "phone") {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: kind === "phone" && query.includes("max-width: 699px"),
    media: query,
    addEventListener() {},
    removeEventListener() {},
  }));
}

const settingsFor = (mode: ModeSettings["mode"], more: Partial<ModeSettings> = {}) => ({
  mode,
  newWords: { value: "auto", onChange: () => {} },
  marks: { on: true, onToggle: () => {} },
  ...more,
});

async function open(settings: ModeSettings, prefs = DEFAULT_PREFS, onChange = vi.fn()) {
  const view = render(<ReadingSettings prefs={prefs} onChange={onChange} settings={settings} />);
  await userEvent.click(screen.getByRole("button", { name: "Reading settings" }));
  const pop = await screen.findByRole("dialog", { name: "Reading settings" });
  return { pop, onChange, ...view };
}

describe("ReadingSettings", () => {
  it("the Aa panel has no English from AI", async () => {
    // An older caller may still pass aiReady: the panel offers no AI English either way.
    const { pop } = await open({ ...settingsFor("side"), aiReady: true } as ModeSettings);
    expect(within(pop).getByRole("radiogroup", { name: "English" })).toBeTruthy();
    expect(within(pop).queryByText(/English from AI/)).toBeNull();
  });

  it("Gloss offers Blanks, and a click asks for them", async () => {
    const onToggle = vi.fn();
    const { pop } = await open(settingsFor("gloss", { blanks: { on: false, onToggle } }));
    await userEvent.click(within(pop).getByLabelText("Blanks"));
    expect(onToggle).toHaveBeenCalled();
  });

  it("Side by side offers the three choices of English", async () => {
    const { pop, onChange } = await open(settingsFor("side"));
    const group = within(pop).getByRole("radiogroup", { name: "English" });
    expect(
      within(group)
        .getAllByRole("radio")
        .map((r) => r.textContent),
    ).toEqual(["Always", "Hard sentences", "Tap to show"]);
    await userEvent.click(within(group).getByRole("radio", { name: "Tap to show" }));
    expect(onChange).toHaveBeenCalledWith({ english: "tap" });
  });

  it("Cloze offers the meaning above blanks, with the hint about ?", async () => {
    const { pop, onChange } = await open(settingsFor("cloze"));
    expect(within(pop).getByText("Press ? in a blank to see its first letter.")).toBeTruthy();
    await userEvent.click(within(pop).getByRole("switch", { name: "English above a blank" }));
    expect(onChange).toHaveBeenCalledWith({ clozeMeaning: false });
  });

  it("is a sheet on a phone, with a handle that closes it", async () => {
    frame("phone");
    const { pop } = await open(settingsFor("read"));
    expect(pop).toHaveClass("k-sheet");
    expect(screen.getByRole("button", { name: "Reading settings", hidden: true })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    // A key's press: a finger's on a sheet that still moves only catches it.
    fireEvent.click(within(pop).getByRole("button", { name: "Close" }));
    expect(screen.getByRole("button", { name: "Reading settings", hidden: true })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("is a panel under the button on a computer", async () => {
    frame("computer");
    const { pop } = await open(settingsFor("read"));
    expect(pop).toHaveClass("aa-pop");
    expect(pop).not.toHaveClass("k-sheet");
  });

  it("no hint about Ctrl on a phone", async () => {
    frame("phone");
    await open(settingsFor("read"));
    expect(screen.queryByText(/changes the size while reading/)).toBeNull();
  });

  it("an on and off setting is a switch that its row names", async () => {
    const onToggle = vi.fn();
    const { pop } = await open(settingsFor("read", { marks: { on: true, onToggle } }));
    const marks = within(pop).getByRole("switch", { name: "Grammar marks" });
    expect(marks).toBeChecked();
    await userEvent.click(within(pop).getByText("Grammar marks"));
    expect(onToggle).toHaveBeenCalledTimes(1);
    const justify = within(pop).getByRole("switch", { name: "Justify" });
    expect(justify).toHaveAccessibleDescription("The lines get straight edges, with hyphens.");
  });

  it("every setting of readerPrefs has its control", async () => {
    vi.mocked(hasVolumeKeys).mockReturnValue(true);
    // `daily` is not a setting of reading: its switch is in Settings.
    const controls: Record<Exclude<keyof typeof DEFAULT_PREFS, "daily">, RegExp> = {
      size: /^Larger text$/,
      leading: /^Line spacing$/,
      margins: /^Margins$/,
      font: /^Font$/,
      theme: /^Theme$/,
      clozeMeaning: /^English above a blank$/,
      english: /^English$/,
      pages: /^Pages$/,
      spread: /^Two pages side by side$/,
      turn: /^Page turn$/,
      justify: /^Justify$/,
      volumeKeys: /^Volume keys/,
      highlightParagraph: /^Fade the other paragraphs$/,
    };
    const missing = new Set(Object.keys(DEFAULT_PREFS).filter((k) => k !== "daily"));
    const views = [
      ["cloze", "turn"],
      ["side", "scroll"],
    ] as const;
    for (const [mode, pages] of views) {
      const { pop, unmount } = await open(settingsFor(mode), { ...DEFAULT_PREFS, pages });
      for (const key of [...missing]) {
        const name = controls[key as keyof typeof controls];
        const found = ["button", "radiogroup", "switch", "combobox"].some(
          (role) => within(pop).queryAllByRole(role, { name }).length > 0,
        );
        if (found) missing.delete(key);
      }
      unmount();
    }
    expect([...missing]).toEqual([]);
    vi.mocked(hasVolumeKeys).mockReturnValue(false);
  });
});
