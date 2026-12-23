import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import { textImports } from "../../services/textImports.js";

function show() {
  const services = createMockServices({ latencyMs: 0 });
  render(
    <App services={services} history={createMemoryHistory({ initialEntries: ["/library"] })} />,
  );
}
const list = () => screen.findByRole("list", { name: "Texts being added" });
const paste = {
  kind: "paste",
  content: "Het weer van morgen.",
  title: "Het weer van morgen",
} as const;

afterEach(() => {
  for (const j of textImports.list()) textImports.remove(j.id);
});

describe("Texts being added", () => {
  it("shows the step of a text being prepared, and a tap opens Add text", async () => {
    textImports.start(paste, (_i, hooks) => {
      hooks.onProgress("Analyzing the text…");
      return new Promise(() => {});
    });
    show();
    const row = within(await list()).getByRole("link", { name: /Het weer van morgen/ });
    expect(row).toHaveAttribute("href", "/import");
    expect(await list()).toHaveTextContent("Analyzing the text…");
  });

  it("says that a text could not be added", async () => {
    textImports.start(paste, () => Promise.reject(new Error("no"))).done.catch(() => {});
    show();
    expect(await list()).toHaveTextContent("This text could not be added.");
  });

  it("says Check this text while the words wait for a check", async () => {
    textImports.start(paste, async (_i, hooks) => {
      await hooks.review({ pages: [] } as never);
      return new Promise<string>(() => {});
    });
    show();
    expect(await list()).toHaveTextContent("Check this text");
    expect(within(await list()).getByRole("link", { name: /Het weer van morgen/ })).toHaveAttribute(
      "href",
      "/import",
    );
  });
});

describe("A row of a text being added", () => {
  it("is a spinner, the title and the sentence, with the step on a second line", async () => {
    textImports.start(paste, (_i, hooks) => {
      hooks.onProgress("Analyzing the text…");
      return new Promise(() => {});
    });
    show();
    const row = within(await list()).getByRole("link");
    expect(row).toHaveTextContent("This text is being added. You can go on reading.");
    expect(row.querySelector(".k-spinner")).not.toBeNull();
    expect(row.querySelector(".adding-step")).toHaveTextContent("Analyzing the text…");
    expect(row.querySelector(".k-cover")).toBeNull();
  });

  it("a failed text has no spinner", async () => {
    textImports.start(paste, () => Promise.reject(new Error("no"))).done.catch(() => {});
    show();
    const row = within(await list()).getByRole("link");
    await within(row).findByText("This text could not be added.");
    expect(row.querySelector(".k-spinner")).toBeNull();
    expect(row).not.toHaveTextContent("being added");
  });
});

describe("Where the row stands", () => {
  it("is under the shelf chips, above the shelves", async () => {
    textImports.start(paste, () => new Promise(() => {}));
    show();
    const chip = await screen.findByRole("button", { name: /All shelves/ });
    const shelf = await screen.findByRole("heading", { level: 3, name: "To read" });
    const rows = await list();
    expect(chip.compareDocumentPosition(rows) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(rows.compareDocumentPosition(shelf) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
