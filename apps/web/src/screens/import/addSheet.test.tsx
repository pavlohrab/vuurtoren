/** Add text on a computer: one sheet for a text, a link, a file and a story. */
import { createMemoryHistory } from "@tanstack/react-router";
import {
  act,
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { currentDevice } from "../../platform/index.js";
import { installShare } from "../../platform/share.js";
import { createMockAI } from "../../services/mockAI.js";
import { createMockServices } from "../../services/mock.js";
import { textImports } from "../../services/textImports.js";
import type { AppServices } from "../../services/types.js";

vi.mock("../../platform/index.js", async (load) => {
  const real = await load<typeof import("../../platform/index.js")>();
  return { ...real, currentDevice: vi.fn(real.currentDevice) };
});

/** The window, which can become narrow (the layout of a phone) while the page is open. */
let narrow = false;
const listeners = new Set<() => void>();
const resize = (to: boolean) =>
  act(async () => {
    narrow = to;
    for (const l of [...listeners]) l();
  });

beforeEach(() => {
  narrow = false;
  const real = window.matchMedia;
  vi.spyOn(window, "matchMedia").mockImplementation(
    (q: string) =>
      ({
        ...real(q),
        get matches() {
          return narrow && q.includes("max-width: 699px");
        },
        addEventListener: (_: string, l: () => void) => listeners.add(l),
        removeEventListener: (_: string, l: () => void) => listeners.delete(l),
      }) as unknown as MediaQueryList,
  );
});
afterEach(() => {
  cleanup();
  for (const j of textImports.list()) textImports.remove(j.id);
  vi.restoreAllMocks();
  vi.mocked(currentDevice).mockReset();
  localStorage.clear();
  sessionStorage.clear();
  delete window.VuurtorenShare;
});

function setup(path = "/import", patch: Partial<AppServices> = {}) {
  const importText = vi.fn<AppServices["importText"]>(() => new Promise<string>(() => {}));
  const services = { ...createMockServices({ latencyMs: 0 }), importText, ...patch };
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App services={services} history={history} />);
  return { user: userEvent.setup(), importText, history };
}
const field = () => screen.findByRole("textbox", { name: "Dutch text or a web address" });
const add = () => screen.getByRole("button", { name: "Add text" });
const pdf = new File(["%PDF"], "les.pdf", { type: "application/pdf" });
const photo = new File(["x"], "page.jpg", { type: "image/jpeg" });
const docx = new File(["x"], "les.docx");
const drop = (files: File[], at: Element = document.body, text = "") => {
  const dataTransfer = {
    files,
    types: files.length ? ["Files"] : ["text/plain"],
    getData: () => text,
  };
  const over = createEvent.dragOver(at, { dataTransfer });
  fireEvent(at, over);
  const e = createEvent.drop(at, { dataTransfer });
  fireEvent(at, e);
  return [over.defaultPrevented, e.defaultPrevented];
};

describe("the one field", () => {
  it("adds a text as a text and a link as a web page", async () => {
    const { user, importText } = setup();
    expect(screen.queryByRole("tab")).toBeNull();
    const box = await field();
    expect(add()).toBeDisabled();
    expect(add()).toHaveAccessibleDescription("Paste a text or a link first.");
    await user.click(box);
    await user.paste("www.nos.nl/artikel/1");
    expect(await field()).toHaveAccessibleDescription("A web page from nos.nl");
    await user.type(screen.getByLabelText("Title (optional)"), "De brug");
    await user.click(add());
    expect(importText.mock.calls[0]![0]).toEqual({
      kind: "url",
      url: "https://www.nos.nl/artikel/1",
      title: "De brug",
    });
  });

  it("keeps a text that begins with a link a text", async () => {
    const { user, importText } = setup();
    await user.click(await field());
    await user.paste("https://nos.nl/a De brug is open.");
    await user.click(add());
    expect(importText.mock.calls[0]![0]).toEqual({
      kind: "paste",
      content: "https://nos.nl/a De brug is open.",
    });
  });

  it("a typed link keeps the focus, and Enter adds it", async () => {
    const { user, importText } = setup();
    await user.type(await field(), "https://nos.nl/a");
    expect(await field()).toHaveValue("https://nos.nl/a");
    expect(await field()).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(importText).toHaveBeenCalledOnce();
  });

  it("a second press of Enter adds nothing while the first text is added", async () => {
    const { user, importText } = setup();
    await user.type(await field(), "https://nos.nl/a{Enter}{Enter}{Enter}");
    expect(importText).toHaveBeenCalledOnce();
    await user.clear(await field());
    await user.type(await field(), "Een tweede tekst.{Control>}{Enter}{/Control}");
    expect(importText).toHaveBeenCalledOnce();
    expect(await field()).toHaveValue("Een tweede tekst.");
  });

  it("a screen reader hears that a link is read as a web page", async () => {
    const { user } = setup();
    await field();
    const said = () => screen.getAllByRole("status").map((r) => r.textContent);
    const regions = screen.getAllByRole("status");
    expect(said().join("")).toBe("");
    await user.type(await field(), "https://nos.nl/a");
    // The region was there before its line, or nothing is read out.
    expect(screen.getAllByRole("status")).toEqual(regions);
    expect(said()).toContain("A web page from nos.nl");
    await user.type(await field(), " en meer");
    expect(said().join("")).toBe("");
    expect(screen.getByText("3 words")).toBeVisible();
  });

  it("the title and Clear have their place in the foot before anything is typed", async () => {
    const { user } = setup();
    await field();
    expect(screen.getByLabelText("Title (optional)")).not.toBeVisible();
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
    await user.type(await field(), "D");
    expect(screen.getByLabelText("Title (optional)")).toBeVisible();
    expect(screen.getByRole("button", { name: "Clear" })).toBeVisible();
  });

  it("clears with a way back", async () => {
    const { user } = setup();
    await user.type(await field(), "De brug is open.");
    await user.type(screen.getByLabelText("Title (optional)"), "Brug");
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(await field()).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(await field()).toHaveValue("De brug is open.");
    expect(screen.getByLabelText("Title (optional)")).toHaveValue("Brug");
  });

  it("a text pasted while no field has the focus goes in, and never over another", async () => {
    setup();
    await field();
    const paste = (text: string) =>
      fireEvent.paste(document.body, { clipboardData: { files: [], getData: () => text } });
    paste("De brug is open.");
    await waitFor(async () => expect(await field()).toHaveValue("De brug is open."));
    paste("Iets anders.");
    expect(await field()).toHaveValue("De brug is open.");
  });
});

describe("a file", () => {
  it("dropped anywhere is on the sheet, and the text is there again without it", async () => {
    const { user, importText } = setup();
    await user.type(await field(), "Mijn tekst.");
    expect(drop([pdf], screen.getByRole("navigation", { name: /main/i }))).toEqual([true, true]);
    expect(await screen.findByRole("heading", { name: "les.pdf" })).toHaveFocus();
    await user.click(add());
    expect(importText.mock.calls[0]![0]).toEqual({ kind: "pdf", file: pdf });
    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(await field()).toHaveValue("Mijn tekst.");
    await user.click(screen.getByRole("button", { name: "Undo" }));
    expect(await screen.findByRole("heading", { name: "les.pdf" })).toBeVisible();
  });

  it("has Replace, which keeps the file when none is chosen", async () => {
    const { user } = setup();
    await field();
    drop([pdf]);
    await screen.findByRole("heading", { name: "les.pdf" });
    const open = vi.spyOn(HTMLInputElement.prototype, "click").mockImplementation(() => {});
    await press(user, "Replace");
    expect(open.mock.contexts[0]).toBe(screen.getByLabelText("Choose a file"));
    open.mockRestore();
    fireEvent.change(screen.getByLabelText("Choose a file"), { target: { files: [] } });
    expect(screen.getByRole("heading", { name: "les.pdf" })).toBeVisible();
    await user.upload(screen.getByLabelText("Choose a file"), photo);
    expect(await screen.findByRole("heading", { name: "page.jpg" })).toHaveFocus();
    expect(screen.queryByRole("heading", { name: "les.pdf" })).toBeNull();
  });

  it("chosen with the button is added as a photo", async () => {
    const { user, importText } = setup();
    await field();
    await user.upload(screen.getByLabelText("Choose a file"), photo);
    await screen.findByRole("heading", { name: "page.jpg" });
    await user.click(add());
    expect(importText.mock.calls[0]![0]).toEqual({ kind: "image", file: photo });
  });

  it("pasted is on the sheet, also with the focus in the field, and its text goes first", async () => {
    setup();
    const box = await field();
    const paste = (text: string) =>
      fireEvent.paste(box, { clipboardData: { files: [photo], getData: () => text } });
    // A cell of a sheet or a line of a document has its picture with it.
    expect(paste("De brug.")).toBe(true);
    expect(await field()).toBeVisible();
    expect(paste("")).toBe(false);
    expect(await screen.findByRole("heading", { name: "page.jpg" })).toHaveFocus();
  });

  it("that can't be opened says so and takes nothing away", async () => {
    const { user } = setup();
    await user.type(await field(), "Mijn tekst.");
    expect(drop([docx])).toEqual([true, true]);
    expect(
      await screen.findByText("Vuurtoren can't open this file. Use a PDF or a photo."),
    ).toBeVisible();
    expect(await field()).toHaveValue("Mijn tekst.");
    drop([new File(["x"], "woorden.apkg")]);
    expect(await screen.findByText(/^This is an Anki deck\./)).toBeVisible();
    drop([docx, pdf]);
    expect(await screen.findByText("You can add one file at a time.")).toBeVisible();
    expect(screen.getByRole("heading", { name: "les.pdf" })).toBeVisible();
  });

  it("a photo that the server can't read stays, with the reason", async () => {
    const { importText } = setup("/import", { ocrAvailable: async () => false });
    expect(await screen.findByText("You can also drop a PDF here.")).toBeVisible();
    drop([photo]);
    await screen.findByRole("heading", { name: "page.jpg" });
    drop([docx]);
    expect(await screen.findByText("Vuurtoren can't open this file. Use a PDF.")).toBeVisible();
    expect(add()).toBeDisabled();
    expect(add()).toHaveAccessibleDescription(
      "The server that prepares texts can't read photos. A PDF with text in it works.",
    );
    expect(importText).not.toHaveBeenCalled();
  });
});

describe("nothing is lost", () => {
  it("a link and a text are in their own tabs once the window is narrow, and back", async () => {
    const { user } = setup();
    await user.type(await field(), "https://nos.nl/a");
    await resize(true);
    expect(await screen.findByLabelText("Web address")).toHaveValue("https://nos.nl/a");
    await user.click(screen.getByRole("tab", { name: "Paste" }));
    await user.type(await screen.findByLabelText("Dutch text"), "Mijn tekst.");
    await resize(false);
    expect(await field()).toHaveValue("Mijn tekst.");
    // Typed as a link here, it does not go over the other one.
    await user.clear(await field());
    await user.paste("https://nos.nl/b");
    expect(await field()).toHaveValue("https://nos.nl/b");
    expect(JSON.parse(sessionStorage.getItem("vuurtoren-add-text")!)).toMatchObject({
      content: "https://nos.nl/b",
      url: "https://nos.nl/a",
    });
  });

  it("a file stays when the window becomes narrow and wide again", async () => {
    setup();
    await field();
    drop([pdf]);
    await screen.findByRole("heading", { name: "les.pdf" });
    await resize(true);
    expect(await screen.findByText("les.pdf")).toBeVisible();
    expect(screen.getByRole("tab", { name: "PDF" })).toHaveAttribute("aria-selected", "true");
    await resize(false);
    expect(await screen.findByRole("heading", { name: "les.pdf" })).toBeVisible();
  });

  it("a text whose import failed is still in the field, with Try again", async () => {
    const { user } = setup("/import", {
      importText: async () => {
        throw new Error("offline");
      },
    });
    await user.type(await field(), "Mijn tekst.");
    await user.click(add());
    expect(await screen.findByRole("button", { name: "Try again" })).toBeVisible();
    expect(await field()).toHaveValue("Mijn tekst.");
  });
});

const ai = () => createMockAI(() => Promise.resolve(), { configured: true });
const store = (typed: { title?: string; content?: string; url?: string }) =>
  sessionStorage.setItem(
    "vuurtoren-add-text",
    JSON.stringify({ title: "", content: "", url: "", ...typed }),
  );
const press = async (user: ReturnType<typeof userEvent.setup>, name: string) =>
  user.click(await screen.findByRole("button", { name }));

describe("the ways to a file and to a story, with a text in the field", () => {
  it.each([
    ["a text", "Mijn tekst."],
    ["a link", "https://nos.nl/a"],
  ])("%s is there again after the story", async (_what, typed) => {
    const { user } = setup("/import", ai());
    await user.type(await field(), typed);
    await press(user, "Write a text with AI");
    await press(user, "Paste a text or a link");
    expect(await field()).toHaveValue(typed);
    expect(await field()).toHaveFocus();
  });

  it("the link that was shown is there again, and not the text behind it", async () => {
    store({ content: "Mijn tekst.", url: "https://nos.nl/a" });
    const { user } = setup("/import?tab=web", ai());
    expect(await field()).toHaveValue("https://nos.nl/a");
    await press(user, "Write a text with AI");
    await press(user, "Paste a text or a link");
    expect(await field()).toHaveValue("https://nos.nl/a");
    await user.upload(screen.getByLabelText("Choose a file"), pdf);
    await screen.findByRole("heading", { name: "les.pdf" });
    await press(user, "Clear");
    expect(await field()).toHaveValue("https://nos.nl/a");
  });

  it("Choose a file keeps the text behind the file", async () => {
    const { user } = setup();
    await user.type(await field(), "Mijn tekst.");
    expect(screen.getByRole("button", { name: "Choose a file" })).toBeVisible();
    await user.upload(screen.getByLabelText("Choose a file"), pdf);
    await screen.findByRole("heading", { name: "les.pdf" });
    await press(user, "Clear");
    expect(await field()).toHaveValue("Mijn tekst.");
  });

  it("Undo of Clear waits through the story and a chosen file, until something is typed", async () => {
    const { user } = setup("/import", ai());
    await user.type(await field(), "Mijn tekst.");
    await press(user, "Clear");
    await press(user, "Write a text with AI");
    await press(user, "Paste a text or a link");
    await user.upload(screen.getByLabelText("Choose a file"), pdf);
    await screen.findByRole("heading", { name: "les.pdf" });
    await press(user, "Undo");
    expect(await field()).toHaveValue("Mijn tekst.");
    await waitFor(async () => expect(await field()).toHaveFocus());
    await press(user, "Clear");
    // The file waited behind the text.
    expect(await screen.findByRole("heading", { name: "les.pdf" })).toHaveFocus();
    await press(user, "Clear");
    await user.type(await field(), "Iets nieuws.");
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("Undo of a second Clear leaves the Undo of the first", async () => {
    store({ content: "Mijn tekst.", url: "https://nos.nl/a" });
    const { user } = setup();
    expect(await field()).toHaveValue("Mijn tekst.");
    await press(user, "Clear");
    expect(await field()).toHaveValue("https://nos.nl/a");
    await press(user, "Clear");
    expect(await field()).toHaveValue("");
    await press(user, "Undo");
    expect(await field()).toHaveValue("https://nos.nl/a");
    await press(user, "Undo");
    expect(await field()).toHaveValue("Mijn tekst.");
  });

  it("a file that can't be opened leaves the Undo of Clear", async () => {
    const { user } = setup();
    await user.type(await field(), "Mijn tekst.");
    await press(user, "Clear");
    drop([docx]);
    expect(await screen.findByText(/^Vuurtoren .* open this file/)).toBeVisible();
    await press(user, "Undo");
    expect(await field()).toHaveValue("Mijn tekst.");
  });
});

describe("what waits behind something else", () => {
  it("a text shows once the link before it is cleared", async () => {
    store({ content: "Mijn tekst." });
    const { user } = setup("/import?tab=web&url=https%3A%2F%2Fnos.nl%2Fc");
    await waitFor(async () => expect(await field()).toHaveValue("https://nos.nl/c"));
    await press(user, "Clear");
    expect(await field()).toHaveValue("Mijn tekst.");
    expect(await field()).toHaveFocus();
  });

  it("a PDF shows again after another tab of a narrow window", async () => {
    const { user } = setup();
    // The field was used and is empty again.
    await user.type(await field(), "a{Backspace}");
    drop([pdf]);
    await screen.findByRole("heading", { name: "les.pdf" });
    await resize(true);
    await user.click(await screen.findByRole("tab", { name: "Paste" }));
    await screen.findByLabelText("Dutch text");
    await resize(false);
    expect(await screen.findByRole("heading", { name: "les.pdf" })).toBeVisible();
  });

  it("a photo in the place of a PDF has the focus, with a text behind both", async () => {
    const { user } = setup();
    await user.type(await field(), "Mijn tekst.");
    drop([pdf]);
    expect(await screen.findByRole("heading", { name: "les.pdf" })).toHaveFocus();
    drop([photo]);
    expect(await screen.findByRole("heading", { name: "page.jpg" })).toHaveFocus();
    await press(user, "Clear");
    expect(await field()).toHaveValue("Mijn tekst.");
  });
});

it("a file that can't be opened says so on the story too", async () => {
  setup("/import?tab=story", ai());
  await screen.findByLabelText("Topic (optional)");
  drop([docx]);
  expect(await screen.findByText(/^Vuurtoren .* open this file/)).toBeVisible();
  expect(screen.getByLabelText("Topic (optional)")).toBeVisible();
});

describe("the old addresses", () => {
  it.each(["paste", "web", "pdf", "photo"])("?tab=%s opens the sheet", async (tab) => {
    setup(`/import?tab=${tab}`);
    expect(await field()).toBeVisible();
    expect(screen.getByRole("button", { name: "Choose a file" })).toBeVisible();
  });

  it("?tab=story opens the story with its topic, and the text waits behind it", async () => {
    store({ content: "Mijn tekst." });
    const { user } = setup("/import?tab=story&topic=markt", ai());
    expect(await screen.findByLabelText("Topic (optional)")).toHaveValue("markt");
    await user.click(screen.getByRole("button", { name: "Paste a text or a link" }));
    expect(await field()).toHaveValue("Mijn tekst.");
    expect(await field()).toHaveFocus();
  });

  it("a shared link and ?url= are in the field", async () => {
    const waiting = ["De brug https://b.nl/2"];
    window.VuurtorenShare = { take: () => waiting.pop() ?? "" };
    let id = "";
    installShare((_s, given) => (id = given))();
    setup(`/import?tab=web&shared=${id}`);
    await waitFor(async () => expect(await field()).toHaveValue("https://b.nl/2"));
    cleanup();
    sessionStorage.clear();
    localStorage.clear();
    setup("/import?tab=web&url=https%3A%2F%2Fnos.nl%2Fc");
    await waitFor(async () => expect(await field()).toHaveValue("https://nos.nl/c"));
  });
});

describe("an Android tablet", () => {
  const tablet = (patch: Partial<AppServices> = {}) => {
    const scanner = {
      available: async () => ({ ok: true as const }),
      scan: vi.fn(async () => ({ id: "s1", pages: 2 })),
      list: async () => [{ id: "s0", pages: 3, created: Date.now() }],
      discard: vi.fn(async () => {}),
      photo: async () => null,
    };
    const real = currentDevice();
    vi.mocked(currentDevice).mockReturnValue({
      ...real,
      kind: "android",
      pageScanner: scanner,
    } as never);
    return { scanner, ...setup("/import?tab=photo", patch) };
  };

  it("has Scan pages and Saved scans, also over a typed text", async () => {
    const { user, scanner, importText } = tablet({
      syncStatus: async () => ({ place: { kind: "server", label: "Your server" } }) as never,
    });
    await user.type(await field(), "Mijn tekst.");
    expect(await screen.findByRole("heading", { name: "Saved scans" })).toBeVisible();
    await user.click(await screen.findByRole("button", { name: "Scan pages" }));
    expect(scanner.scan).toHaveBeenCalledOnce();
    await waitFor(() =>
      expect(importText.mock.calls[0]?.[0]).toEqual({
        kind: "scan",
        scan: { id: "s1", pages: 2 },
      }),
    );
    expect(await field()).toHaveValue("Mijn tekst.");
  });

  it("says what a new text needs without a server, and keeps what is typed", async () => {
    const { user } = tablet({ syncStatus: async () => ({ place: null }) as never });
    expect(await screen.findByText(/^Your phone needs your computer or a server/)).toBeVisible();
    await user.type(await field(), "Mijn tekst.");
    expect(add()).toBeDisabled();
    expect(add()).toHaveAccessibleDescription(/^Your phone needs your computer or a server/);
  });
});
