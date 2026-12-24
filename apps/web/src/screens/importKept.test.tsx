/** What a person typed or corrected on Add text and Check the text is not lost on the way. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.js";
import { createMockAI } from "../services/mockAI.js";
import { createMockServices } from "../services/mock.js";
import { CAREFUL_DROPPED } from "../services/errors.js";
import type { OcrReviewDoc } from "../services/ocrReview.js";
import { textImports } from "../services/textImports.js";
import type { AppServices } from "../services/types.js";
import { dropDraft } from "./import/draft.js";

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

describe("a title, a text and a link that were typed", () => {
  /** The page as after a reload: the tab keeps its own store, the screen's memory is gone. */
  const reload = (path: string, patch: Partial<AppServices> = {}) => {
    cleanup();
    return setup(path, patch);
  };
  async function type(user: User) {
    await user.type(await screen.findByLabelText("Dutch text"), "Mijn tekst.");
    await user.type(screen.getByLabelText("Title (optional)"), "Mijn titel");
    await user.click(screen.getByRole("tab", { name: "Link" }));
    await user.type(await screen.findByLabelText("Web address"), "https://a.nl");
  }
  const stored = () => [...Object.values(localStorage), ...Object.values(sessionStorage)].join();

  it.each([
    ["a reload", () => localStorage.clear()],
    ["a closed app", () => sessionStorage.clear()],
  ])("are still there after %s, until the person clears them", async (_what, forget) => {
    await type(setup("/import").user);
    forget();
    const { user } = reload("/import");
    const box = await screen.findByLabelText("Dutch text");
    expect(box).toHaveValue("Mijn tekst.");
    expect(screen.getByLabelText("Title (optional)")).toHaveValue("Mijn titel");
    await user.clear(box);
    await user.clear(screen.getByLabelText("Title (optional)"));
    await user.click(screen.getByRole("tab", { name: "Link" }));
    const link = await screen.findByLabelText("Web address");
    expect(link).toHaveValue("https://a.nl");
    await user.clear(link);
    reload("/import");
    expect(await screen.findByLabelText("Dutch text")).toHaveValue("");
    expect(Object.keys(localStorage).filter((k) => k.includes("add-text"))).toEqual([]);
    expect(Object.keys(sessionStorage).filter((k) => k.includes("add-text"))).toEqual([]);
  });

  it("leave nothing behind once the text was added", async () => {
    const slow = slowImport();
    const { user, history } = setup("/import", { importText: slow.importText });
    await user.type(await screen.findByLabelText("Dutch text"), "Mijn tekst.");
    await user.type(screen.getByLabelText("Title (optional)"), "Mijn titel");
    await user.click(screen.getByRole("button", { name: "Add text" }));
    expect(stored()).toContain("Mijn tekst.");
    await slow.finish("t1");
    await waitFor(() => expect(history.location.pathname).toMatch(/read/));
    expect(stored()).not.toMatch(/Mijn t/);
    reload("/import");
    expect(await screen.findByLabelText("Dutch text")).toHaveValue("");
  });

  it("leave another open tab's text alone when this one's was added", async () => {
    const slow = slowImport();
    const { user } = setup("/import", { importText: slow.importText });
    await user.type(await screen.findByLabelText("Dutch text"), "Mijn tekst.");
    await user.click(screen.getByRole("button", { name: "Add text" }));
    const other = JSON.stringify({ title: "", content: "Uit een ander tabblad.", url: "" });
    localStorage.setItem("vuurtoren-add-text", other);
    await slow.finish("t1");
    await waitFor(() => expect(sessionStorage.getItem("vuurtoren-add-text")).toBeNull());
    expect(localStorage.getItem("vuurtoren-add-text")).toBe(other);
  });

  it("a link changed by hand is not filled in again from the address after a reload", async () => {
    const { user, history } = setup("/import?tab=web&url=https%3A%2F%2Fa.nl%2F1");
    const link = await screen.findByLabelText("Web address");
    expect(link).toHaveValue("https://a.nl/1");
    await user.type(link, "2");
    reload(history.location.href);
    expect(await screen.findByLabelText("Web address")).toHaveValue("https://a.nl/12");
  });

  it("no file or photo is kept", async () => {
    const { user } = setup("/import?tab=pdf");
    await user.upload(
      await screen.findByLabelText("Choose a PDF or drop it here"),
      new File(["%PDF"], "geheim.pdf", { type: "application/pdf" }),
    );
    await user.type(screen.getByLabelText("Title (optional)"), "Titel");
    expect(stored()).toContain("Titel");
    expect(stored()).not.toContain("geheim");
  });

  it.each(["full", "blocked"])("a %s store does not break the page", async (how) => {
    const no = () => {
      throw new DOMException("no", "QuotaExceededError");
    };
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(no);
    if (how === "blocked") {
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(no);
      vi.spyOn(Storage.prototype, "removeItem").mockImplementation(no);
    }
    const { user } = setup("/import");
    await type(user);
    await user.click(screen.getByRole("tab", { name: "Paste" }));
    expect(await screen.findByLabelText("Dutch text")).toHaveValue("Mijn tekst.");
  });
});

describe("a text that was being prepared when Vuurtoren closed", () => {
  it("is out of the form's store once it is added after all", () => {
    const paste = { title: "Mijn titel", content: "Mijn tekst.", url: "https://b.nl" };
    localStorage.setItem("vuurtoren-add-text", JSON.stringify(paste));
    dropDraft({ kind: "paste", title: "Mijn titel", content: "Mijn tekst." });
    expect(JSON.parse(localStorage.getItem("vuurtoren-add-text")!)).toEqual({
      title: "",
      content: "",
      url: "https://b.nl",
    });
  });
});

describe("a story's topic, options and notes", () => {
  const ai = () => createMockAI(() => Promise.resolve(), { configured: true });
  const paste = async (user: User) => {
    await user.click(screen.getByRole("tab", { name: "Paste" }));
    await screen.findByLabelText("Dutch text");
    await user.click(screen.getByRole("tab", { name: "AI" }));
  };

  it("stay across the tabs, with the words of the unit it came from", async () => {
    const { user } = setup("/import?tab=story&course=c1&unit=2", ai());
    await user.type(await screen.findByLabelText("Topic (optional)"), "een lange reis");
    await user.click(screen.getByRole("tab", { name: "Letter" }));
    await user.click(screen.getByText("Story options"));
    await user.type(screen.getByLabelText("Notes (optional)"), "grappig");
    await user.click(screen.getByRole("checkbox", { name: /Check the Dutch/ }));
    await paste(user);
    expect(await screen.findByLabelText("Topic (optional)")).toHaveValue("een lange reis");
    expect(screen.getByRole("tab", { name: "Letter" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByLabelText("Notes (optional)")).toHaveValue("grappig");
    expect(screen.getByLabelText(/Check the Dutch/)).not.toBeChecked();
    expect(screen.getByText("This unit's words")).toHaveAttribute("aria-pressed", "true");
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toContain("lange reis");
  });

  it.each(["still open", "opened again meanwhile"])(
    "are empty again once the story is written, with the form %s",
    async (how) => {
      let written!: () => void;
      const mock = ai();
      const { user, history } = setup("/import?tab=story", {
        ...mock,
        createStory: async (...args) => {
          await new Promise<void>((r) => (written = r));
          return mock.createStory(...args);
        },
      });
      await user.type(await screen.findByLabelText("Topic (optional)"), "een lange reis");
      await user.click(screen.getByRole("button", { name: /^Write/ }));
      if (how !== "still open") await paste(user);
      await act(async () => written());
      if (how === "still open") {
        await waitFor(() => expect(history.location.pathname).toMatch(/read/));
        await waitFor(() => expect(screen.queryByLabelText("Topic (optional)")).toBeNull());
        act(() => history.back());
      }
      await waitFor(() => expect(screen.getByLabelText("Topic (optional)")).toHaveValue(""));
    },
  );
});
