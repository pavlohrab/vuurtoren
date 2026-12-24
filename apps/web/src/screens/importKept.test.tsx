/** What a person typed or corrected on Add text and Check the text is not lost on the way. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.js";
import { createMockServices } from "../services/mock.js";
import { CAREFUL_DROPPED } from "../services/errors.js";
import type { OcrReviewDoc } from "../services/ocrReview.js";
import { textImports } from "../services/textImports.js";
import type { AppServices } from "../services/types.js";

function setup(path: string, patch: Partial<AppServices> = {}) {
  const services = { ...createMockServices({ latencyMs: 0 }), ...patch };
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App services={services} history={history} />);
  return { user: userEvent.setup(), history };
}
type User = ReturnType<typeof userEvent.setup>;

afterEach(() => {
  cleanup();
  for (const j of textImports.list()) textImports.remove(j.id);
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
});

const doc = (): OcrReviewDoc => ({
  text: "De verkoqer gaf kaas.",
  pages: [{ n: 1 }],
  flags: [
    {
      start: 3,
      end: 11,
      word: "verkoqer",
      reason: "unknown",
      conf: 0.4,
      suggestions: ["verkoper"],
      box: { page: 1, x: 0.1, y: 0.2, w: 0.2, h: 0.03 },
    },
  ],
});

/** A scanned PDF that opens the check screen; the checked texts land in `got`. */
function scannedPdf() {
  const got: (string | undefined)[] = [];
  const importText = vi.fn<AppServices["importText"]>(async (_input, _step, opts) => {
    const checked = await opts?.review?.(doc());
    got.push(checked?.text);
    return new Promise<string>(() => {});
  });
  return { importText, got };
}

async function addPdf(user: User) {
  await user.upload(
    await screen.findByLabelText("Choose a PDF or drop it here"),
    new File(["%PDF"], "krant.pdf", { type: "application/pdf" }),
  );
  await user.click(screen.getByRole("button", { name: "Add text" }));
  await screen.findByRole("heading", { name: "Check the text" });
}
const takeSuggestion = async (user: User) => {
  await user.click(await screen.findByRole("button", { name: /verkoper/ }));
  expect(await screen.findByText(/All 1 words checked/)).toBeVisible();
};
const checkBar = () => screen.getByRole("button", { name: "Cancel" }).parentElement!;

describe("the corrections of a scan", () => {
  it("are still there after another tab of the app", async () => {
    const pdf = scannedPdf();
    const { user } = setup("/import?tab=pdf", { importText: pdf.importText });
    await addPdf(user);
    await takeSuggestion(user);
    await user.click(screen.getAllByRole("link", { name: "Library" })[0]!);
    await user.click(await screen.findByRole("link", { name: "Check this text: krant.pdf" }));
    await screen.findByRole("heading", { name: "Check the text" });
    expect(screen.getByText(/All 1 words checked/)).toBeVisible();
    await user.click(within(checkBar()).getByRole("button", { name: "Add text" }));
    await waitFor(() => expect(pdf.got).toEqual(["De verkoper gaf kaas."]));
  });

  it("are still there after the way back to Add text, which drops nothing", async () => {
    const pdf = scannedPdf();
    const { user } = setup("/import?tab=pdf", { importText: pdf.importText });
    await addPdf(user);
    await takeSuggestion(user);
    await user.click(document.querySelector<HTMLElement>(".k-back")!);
    expect(await screen.findByRole("heading", { name: "Add text" })).toBeVisible();
    expect(pdf.got).toEqual([]);
    // Another text can be added meanwhile, as before.
    expect(screen.getByRole("button", { name: "Add text" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Check this text" }));
    await screen.findByRole("heading", { name: "Check the text" });
    expect(screen.getByText(/All 1 words checked/)).toBeVisible();
  });

  it("keep the whole text that is being edited too", async () => {
    const pdf = scannedPdf();
    const { user } = setup("/import?tab=pdf", { importText: pdf.importText });
    await addPdf(user);
    await user.click(screen.getByRole("button", { name: "Menu of this text" }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit the whole text" }));
    const box = screen.getByRole("textbox");
    await user.type(box, " En brood.");
    await user.click(screen.getAllByRole("link", { name: "Library" })[0]!);
    await user.click(await screen.findByRole("link", { name: "Check this text: krant.pdf" }));
    await screen.findByRole("heading", { name: "Check the text" });
    expect(screen.getByRole("textbox")).toHaveValue("De verkoqer gaf kaas. En brood.");
  });
});

describe("Try again after the check", () => {
  it("goes on from the checked text, without careful mode or its message", async () => {
    const importText = vi.fn<AppServices["importText"]>(async (_input, _step, opts) => {
      if (importText.mock.calls.length > 1) return new Promise<string>(() => {});
      const checked = await opts?.review?.(doc());
      opts?.onChecked?.({ ...checked!, title: "De winkel" });
      throw new Error("offline");
    });
    const careful = { available: true, provider: "Mistral" };
    const { user } = setup("/import?tab=photo", {
      importText,
      carefulStatus: async () => careful,
      readsPhotoPages: async () => true,
    });
    await user.click(await screen.findByRole("checkbox"));
    await user.upload(
      screen.getByLabelText("Choose a photo or drop it here"),
      new File(["x"], "page.jpg", { type: "image/jpeg" }),
    );
    await user.click(screen.getByRole("button", { name: "Add text" }));
    await takeSuggestion(user);
    await user.click(within(checkBar()).getByRole("button", { name: "Add text" }));
    // The provider changed meanwhile: of no matter, nothing goes to it.
    careful.provider = "OpenAI";
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(importText).toHaveBeenCalledTimes(2));
    const [input, , opts] = importText.mock.calls[1]!;
    expect(input).toMatchObject({
      kind: "image",
      checked: { text: "De verkoper gaf kaas.", outline: [], title: "De winkel" },
    });
    expect(opts).not.toMatchObject({ careful: true });
    expect(screen.queryByText(CAREFUL_DROPPED)).toBeNull();
  });
});

/** An import of a text that the test finishes by hand. */
function slowImport() {
  let finish!: (id: string) => void;
  const importText = vi.fn<AppServices["importText"]>(() => new Promise((r) => (finish = r)));
  return { importText, finish: (id: string) => act(async () => finish(id)) };
}

describe("what is typed for a second text while the first is prepared", () => {
  it("is still there after the first one opened", async () => {
    const slow = slowImport();
    const { user, history } = setup("/import", { importText: slow.importText });
    const box = await screen.findByLabelText("Dutch text");
    await user.type(box, "Eerste tekst.");
    await user.type(screen.getByLabelText("Title (optional)"), "Eerste");
    await user.click(screen.getByRole("button", { name: "Add text" }));
    await user.clear(box);
    await user.type(box, "Tweede tekst.");
    await user.click(screen.getByRole("tab", { name: "Link" }));
    await user.type(await screen.findByLabelText("Web address"), "https://a.nl");
    await user.click(screen.getByRole("tab", { name: "Paste" }));
    await slow.finish("t1");
    await waitFor(() => expect(history.location.pathname).toMatch(/read/));
    await waitFor(() => expect(screen.queryByLabelText("Dutch text")).toBeNull());
    act(() => history.back());
    expect(await screen.findByLabelText("Dutch text")).toHaveValue("Tweede tekst.");
    // The first text's own title went with it.
    expect(screen.getByLabelText("Title (optional)")).toHaveValue("");
    await user.click(screen.getByRole("tab", { name: "Link" }));
    expect(await screen.findByLabelText("Web address")).toHaveValue("https://a.nl");
  });
});
