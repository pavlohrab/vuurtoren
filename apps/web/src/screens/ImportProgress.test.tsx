import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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

const anyWindow = window.matchMedia;
/** The five tabs are a narrow window's; a computer has one sheet (import/addSheet.test.tsx). */
beforeEach(() => {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (q: string) => ({ ...anyWindow(q), matches: q.includes("max-width: 699px") }) as MediaQueryList,
  );
});

afterEach(() => {
  for (const j of textImports.list()) textImports.remove(j.id);
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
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
    expect(within(status).getByText(/You can go back to Library/)).toHaveTextContent(
      "You can go back to Library. The text appears there when it is ready.",
    );
  });

  it("shows in Library, in Your texts, until it is ready", async () => {
    const slow = slowImport();
    const user = setup("/import", { importText: slow.importText });
    await addPasted(user);
    await screen.findByRole("status", { name: "Preparing your text" });
    await user.click(screen.getAllByRole("link", { name: "Library" })[0]!);
    const adding = await screen.findByRole("list", { name: "Texts being added" });
    expect(within(adding).getByText("De buurvrouw koopt kaas.")).toBeVisible();
    expect(within(adding).getByText("Analyzing the text…")).toBeVisible();
  });

  it("says where the text is when it is ready after Add text was left", async () => {
    const slow = slowImport();
    const user = setup("/import", { importText: slow.importText });
    await addPasted(user);
    await screen.findByRole("status", { name: "Preparing your text" });
    await user.click(screen.getAllByRole("link", { name: "Library" })[0]!);
    slow.finish("t-utrecht");
    expect(await screen.findByText("It is in Library.")).toBeVisible();
  });

  it("says where to look when it fails after Add text was left", async () => {
    const slow = slowImport();
    const user = setup("/import", { importText: slow.importText });
    await addPasted(user);
    await screen.findByRole("status", { name: "Preparing your text" });
    await user.click(screen.getAllByRole("link", { name: "Library" })[0]!);
    slow.fail(new Error("offline"));
    expect(await screen.findByText("Open it in Library to see why.")).toBeVisible();
  });

  it("shows the error on Add text and in Your texts when it fails, until it is removed", async () => {
    const slow = slowImport();
    const user = setup("/import", { importText: slow.importText });
    await addPasted(user);
    await screen.findByRole("status", { name: "Preparing your text" });
    slow.fail(new Error("The server that prepares texts returned an incomplete text analysis."));
    expect(await screen.findByText(/incomplete text analysis/)).toBeVisible();
    await user.click(screen.getAllByRole("link", { name: "Library" })[0]!);
    const adding = await screen.findByRole("list", { name: "Texts being added" });
    expect(within(adding).getByText("This text could not be added.")).toBeVisible();
    await user.click(within(adding).getByRole("link", { name: /De buurvrouw/ }));
    await user.click(await screen.findByRole("button", { name: /^Remove "De buurvrouw/ }));
    expect(screen.queryByText(/incomplete text analysis/)).toBeNull();
  });

  it("says in our words that the server could not finish it, with the way to tell us", async () => {
    vi.stubEnv("VITE_FEEDBACK_KEY", "k");
    const slow = slowImport();
    const user = setup("/import", { importText: slow.importText });
    await addPasted(user);
    const status = await screen.findByRole("status", { name: "Preparing your text" });
    expect(status).toHaveTextContent("Vuurtoren is finding the words you know.");
    slow.fail(new Error("NLP /analyze/text: HTTP 500"));
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The server that prepares texts could not finish it.");
    expect(alert).toHaveTextContent(
      "Press Try again. If it fails again, open Settings → This app → Send feedback and add the technical details below.",
    );
    expect(within(alert).getByText("Technical details")).toBeInTheDocument();
    expect(alert).toHaveTextContent("NLP /analyze/text: HTTP 500");
  });

  it("keeps a scanned PDF's check of the words when Add text is left, and imports it after", async () => {
    const user = setup("/import?tab=pdf");
    const file = new File(["%PDF"], "krant.pdf", { type: "application/pdf" });
    await user.upload(await screen.findByLabelText("Choose a PDF or drop it here"), file);
    await user.click(screen.getByRole("button", { name: "Add text" }));
    expect(await screen.findByRole("heading", { name: "Check the text" })).toBeVisible();
    await user.click(screen.getAllByRole("link", { name: "Library" })[0]!);
    const adding = await screen.findByRole("list", { name: "Texts being added" });
    expect(within(adding).getByText("Check this text")).toBeVisible();
    await user.click(within(adding).getByRole("link", { name: "Check this text: krant.pdf" }));
    expect(await screen.findByRole("heading", { name: "Check the text" })).toBeVisible();
    // The back link above the title is also "Add text": press the one beside Cancel.
    const checkActions = screen.getByRole("button", { name: "Cancel" }).parentElement!;
    await user.click(within(checkActions).getByRole("button", { name: "Add text" }));
    await waitFor(() => expect(textImports.list()).toEqual([]));
  });

  it("says that a photo or a PDF may ask to check some words", async () => {
    const slow = slowImport();
    const user = setup("/import?tab=pdf", { importText: slow.importText });
    const file = new File(["%PDF"], "krant.pdf", { type: "application/pdf" });
    await user.upload(await screen.findByLabelText("Choose a PDF or drop it here"), file);
    await user.click(screen.getByRole("button", { name: "Add text" }));
    const status = await screen.findByRole("status", { name: "Preparing your text" });
    expect(within(status).getByText(/check/)).toBeVisible();
  });

  it("cancels a text being prepared", async () => {
    const slow = slowImport();
    const user = setup("/import", { importText: slow.importText });
    await addPasted(user);
    const status = await screen.findByRole("status", { name: "Preparing your text" });
    await user.click(within(status).getByRole("button", { name: /^Cancel/ }));
    expect(screen.queryByRole("status", { name: "Preparing your text" })).toBeNull();
    expect(textImports.list()).toEqual([]);
  });

  it("cannot retry a failed text while another one is being prepared", async () => {
    const slow = slowImport();
    const user = setup("/import", { importText: slow.importText });
    await addPasted(user);
    await screen.findByRole("status", { name: "Preparing your text" });
    slow.fail(new Error("offline"));
    await screen.findByText(/could not be added/);
    await user.type(screen.getByLabelText("Dutch text"), " Nog een.");
    await user.click(screen.getByRole("button", { name: "Add text" }));
    await screen.findByRole("status", { name: "Preparing your text" });
    expect(screen.getByRole("button", { name: "Try again" })).toBeDisabled();
  });

  it("does not say there are no texts while one is being added", async () => {
    const slow = slowImport();
    const user = setup("/import", { importText: slow.importText, listTexts: async () => [] });
    await addPasted(user);
    await screen.findByRole("status", { name: "Preparing your text" });
    await user.click(screen.getAllByRole("link", { name: "Library" })[0]!);
    await screen.findByRole("list", { name: "Texts being added" });
    expect(screen.queryByText("No texts of your own yet")).toBeNull();
  });

  it("shows a failure from an earlier visit without announcing it", async () => {
    localStorage.setItem(
      "vuurtoren-text-imports",
      JSON.stringify([
        {
          id: "imp-old",
          title: "Kaas",
          kind: "pdf",
          state: "failed",
          steps: [],
          error: "Vuurtoren closed before this text was ready. Add it again.",
          startedAt: 1,
          owner: "",
        },
      ]),
    );
    act(() => {
      window.dispatchEvent(new StorageEvent("storage", { key: "vuurtoren-text-imports" }));
    });
    setup("/import");
    const notice = await screen.findByText(/Vuurtoren closed before this text was ready/);
    expect(notice.closest("[role]")).toHaveAttribute("role", "status");
  });
});
