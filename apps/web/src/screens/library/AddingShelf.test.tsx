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
  text: "Het weer van morgen.",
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
    void textImports.start(paste, () => Promise.reject(new Error("no")))?.catch?.(() => {});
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
