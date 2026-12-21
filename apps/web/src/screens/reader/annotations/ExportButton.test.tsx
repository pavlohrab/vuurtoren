/** The Export button in the Highlights tab: saves the Markdown file, or says why it cannot. */
import type { OutlineEntry } from "@app/core";
import type { Annotation } from "@app/db";
import { ToastProvider } from "@app/ui";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { currentDevice } from "../../../platform/index.js";
import { saveFile } from "../../../saveFile.js";
import { ExportButton } from "./ExportButton.js";
import { notesMarkdown } from "./exportNotes.js";

vi.mock("../../../saveFile.js", () => ({ saveFile: vi.fn() }));
vi.mock("../../../platform/index.js", async (load) => {
  const real = await load<typeof import("../../../platform/index.js")>();
  return { ...real, currentDevice: vi.fn(real.currentDevice) };
});

const CONTENT = "Kop\n\nDe kat slaapt.";
const OUTLINE: OutlineEntry[] = [{ level: 2, text: "Kop", char: 0 }];
const KAT: Annotation = {
  annId: "h1",
  textId: "t",
  kind: "highlight",
  start: CONTENT.indexOf("kat"),
  end: CONTENT.indexOf("kat") + 3,
  segment: 0,
  quote: "kat",
  color: "yellow",
  note: "Een dier.",
  createdAt: 1,
};

function show(highlights: Annotation[]) {
  render(
    <ToastProvider>
      <ExportButton
        title="Zeeland: dag 1/2"
        outline={OUTLINE}
        highlights={highlights}
        content={CONTENT}
      />
    </ToastProvider>,
  );
}

describe("ExportButton", () => {
  beforeEach(() => vi.mocked(saveFile).mockClear());
  afterEach(() => vi.mocked(currentDevice).mockRestore());

  it("saves the highlights and notes as «<title> - notes.md», and says where", async () => {
    show([KAT]);
    await userEvent.click(screen.getByRole("button", { name: "Export" }));
    expect(saveFile).toHaveBeenCalledWith(
      notesMarkdown("Zeeland: dag 1/2", OUTLINE, [KAT], CONTENT),
      "Zeeland- dag 1-2 - notes.md",
      "text/markdown",
    );
    expect(
      await screen.findByText("Your highlights and notes are saved in Zeeland- dag 1-2 - notes.md."),
    ).toBeInTheDocument();
  });

  it("with no highlights the button is off, and a line says why", async () => {
    show([]);
    const button = screen.getByRole("button", { name: "Export" });
    expect(button).toBeDisabled();
    expect(button).toHaveAccessibleDescription("You have no highlights to export.");
    expect(screen.getByText("You have no highlights to export.")).toBeVisible();
    await userEvent.click(button);
    expect(saveFile).not.toHaveBeenCalled();
  });

  it("bookmarks alone are nothing to export", () => {
    show([{ ...KAT, kind: "bookmark" }]);
    expect(screen.getByRole("button", { name: "Export" })).toBeDisabled();
  });

  it("the Android app has no Export yet: it cannot save the file there", () => {
    const real = currentDevice();
    vi.mocked(currentDevice).mockReturnValue({ ...real, kind: "android" });
    show([KAT]);
    expect(screen.queryByRole("button", { name: "Export" })).toBeNull();
    expect(screen.queryByText("You have no highlights to export.")).toBeNull();
  });
});
