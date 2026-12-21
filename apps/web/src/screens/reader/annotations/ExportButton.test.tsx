/** The Export button in the Highlights tab: saves the Markdown file, or says why it cannot. */
import type { OutlineEntry } from "@app/core";
import type { Annotation } from "@app/db";
import { ToastProvider } from "@app/ui";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { saveFile } from "../../../saveFile.js";
import { ExportButton } from "./ExportButton.js";
import { notesMarkdown } from "./exportNotes.js";

vi.mock("../../../saveFile.js", () => ({ saveFile: vi.fn() }));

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

  it("saves the highlights and notes as «<title> - notes.md», and says where", async () => {
    show([KAT]);
    await userEvent.click(screen.getByRole("button", { name: "Export" }));
    expect(saveFile).toHaveBeenCalledWith(
      notesMarkdown("Zeeland: dag 1/2", OUTLINE, [KAT], CONTENT),
      "Zeeland- dag 1-2 - notes.md",
      "text/markdown",
    );
    expect(
      await screen.findByText(
        "Your highlights and notes are saved as Zeeland- dag 1-2 - notes.md in your Downloads folder.",
      ),
    ).toBeInTheDocument();
  });

  it("says it is saved only when the save went through", async () => {
    vi.mocked(saveFile).mockImplementationOnce(() => {
      throw new Error("The download was blocked.");
    });
    show([KAT]);
    await userEvent.click(screen.getByRole("button", { name: "Export" }));
    expect(
      await screen.findByText(
        "Your highlights and notes could not be saved. Press Export to try again.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("The download was blocked.")).toBeInTheDocument();
    expect(screen.queryByText(/are saved as/)).toBeNull();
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
});
