import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.js";
import { createMockServices } from "../services/mock.js";
import { textImports } from "../services/textImports.js";
import type { AppServices } from "../services/types.js";

function setup(path: string, patch: Partial<AppServices> = {}) {
  const services = { ...createMockServices({ latencyMs: 0 }), ...patch };
  render(<App services={services} history={createMemoryHistory({ initialEntries: [path] })} />);
  return userEvent.setup();
}

/** An import that says its first step and then waits for the test. */
function slowImport() {
  let finish!: (id: string) => void;
  let fail!: (e: unknown) => void;
  const importText = vi.fn<AppServices["importText"]>(
    (_input, onProgress) =>
      new Promise<string>((res, rej) => {
        onProgress?.("Analyzing the text…");
        finish = res;
        fail = rej;
      }),
  );
  return { importText, finish: (id: string) => finish(id), fail: (e: unknown) => fail(e) };
}

afterEach(() => {
  for (const j of textImports.list()) textImports.remove(j.id);
  vi.restoreAllMocks();
});

async function addPasted(user: ReturnType<typeof userEvent.setup>) {
  await user.type(await screen.findByLabelText("Dutch text"), "De buurvrouw koopt kaas.");
  await user.click(screen.getByRole("button", { name: "Add text" }));
}

describe("a text being added", () => {
  it("says on Add text that it is being prepared, with its steps", async () => {
    const slow = slowImport();
    const user = setup("/import", { importText: slow.importText });
    await addPasted(user);
    const status = await screen.findByRole("status", { name: "Preparing your text" });
    expect(within(status).getByText("Analyzing the text…")).toBeVisible();
    expect(within(status).getByText(/You can leave this page/)).toBeVisible();
  });

  it("shows on Read, in Your texts, until it is ready", async () => {
    const slow = slowImport();
    const user = setup("/import", { importText: slow.importText });
    await addPasted(user);
    await screen.findByRole("status", { name: "Preparing your text" });
    await user.click(screen.getAllByRole("link", { name: /Read/ })[0]!);
    const adding = await screen.findByRole("list", { name: "Texts being added" });
    expect(within(adding).getByText("De buurvrouw koopt kaas.")).toBeVisible();
    expect(within(adding).getByText("Analyzing the text…")).toBeVisible();
  });

  it("shows the error on Add text and in Your texts when it fails, until it is removed", async () => {
    const slow = slowImport();
    const user = setup("/import", { importText: slow.importText });
    await addPasted(user);
    await screen.findByRole("status", { name: "Preparing your text" });
    slow.fail(new Error("The server that prepares texts returned an incomplete text analysis."));
    expect(await screen.findByText(/incomplete text analysis/)).toBeVisible();
    await user.click(screen.getAllByRole("link", { name: /Read/ })[0]!);
    const adding = await screen.findByRole("list", { name: "Texts being added" });
    expect(within(adding).getByText("This text could not be added.")).toBeVisible();
    await user.click(within(adding).getByRole("link", { name: /De buurvrouw/ }));
    await user.click(await screen.findByRole("button", { name: /^Remove "De buurvrouw/ }));
    expect(screen.queryByText(/incomplete text analysis/)).toBeNull();
  });
});
