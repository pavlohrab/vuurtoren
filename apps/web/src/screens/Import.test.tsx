import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { shortDay } from "../format.js";
import { App } from "../App.js";
import { currentDevice } from "../platform/index.js";
import {
  CAREFUL_DROPPED,
  CAREFUL_SKIPPED,
  COMPUTER_AWAY,
  NO_LANGUAGE_SERVER_SAID,
  SCAN_WORDS_NO_PHOTOS,
} from "../services/errors.js";
import { createMockServices } from "../services/mock.js";
import { ImportCancelledError, ScanKeptError } from "../services/ocrReview.js";
import { createRepository } from "@app/db";
import { NlpClient } from "@app/nlp-client";
import { createNodeDriver } from "@app/db/node";
import {
  clearDegraded,
  degradedEntries,
  reportDegraded,
  resetDegraded,
} from "../services/degraded.js";
import { createLearnerCache } from "../services/liveLearner.js";
import { DEFAULT_SETTINGS, createLiveSettings } from "../services/liveSettings.js";
import { createLiveTexts } from "../services/liveTexts.js";
import { textImports } from "../services/textImports.js";
import type { AppServices } from "../services/types.js";

const anyWindow = window.matchMedia;
/** A phone: matchMedia says the pointer is coarse and the window narrow. */
function touchScreen() {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (q: string) =>
      ({ ...anyWindow(q), matches: /pointer: coarse|max-width: 699px/.test(q) }) as MediaQueryList,
  );
}

function setup(path: string, patch: Partial<AppServices> = {}) {
  const services = { ...createMockServices({ latencyMs: 0 }), ...patch };
  render(<App services={services} history={createMemoryHistory({ initialEntries: [path] })} />);
  return userEvent.setup();
}

vi.mock("../platform/index.js", async (load) => {
  const real = await load<typeof import("../platform/index.js")>();
  return { ...real, currentDevice: vi.fn(real.currentDevice) };
});

/** The five tabs are a narrow window's; a computer has one sheet (import/addSheet.test.tsx). */
beforeEach(() => {
  vi.spyOn(window, "matchMedia").mockImplementation(
    (q: string) => ({ ...anyWindow(q), matches: q.includes("max-width: 699px") }) as MediaQueryList,
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(currentDevice).mockReset();
  // The texts being added outlive a page; each test starts with none.
  for (const j of textImports.list()) textImports.remove(j.id);
});

describe("Add text from a link", () => {
  it("fills the web address from ?url", async () => {
    const url = "https://example.nl/nieuws/koud-weekend";
    setup(`/import?tab=web&url=${encodeURIComponent(url)}`);
    expect(await screen.findByLabelText("Web address")).toHaveValue(url);
  });
});

describe("Add text on a phone", () => {
  it("offers Choose photo and Take photo (the camera), then a preview with Replace and Remove", async () => {
    touchScreen();
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:photo");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const user = setup("/import?tab=photo");
    expect(await screen.findByRole("button", { name: /Choose photo/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /Take photo/ })).toBeVisible();
    expect(screen.queryByText(/drop it here/)).toBeNull();
    const camera = screen.getByLabelText("Take photo");
    expect(camera).toHaveAttribute("capture", "environment");
    expect(camera).toHaveAttribute("accept", "image/*");
    await user.upload(camera, new File(["x"], "page.jpg", { type: "image/jpeg" }));
    expect(screen.getByRole("img", { name: /page\.jpg/ })).toHaveAttribute("src", "blob:photo");
    expect(screen.getByRole("button", { name: "Replace" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Remove" }));
    expect(screen.queryByRole("img", { name: /page\.jpg/ })).toBeNull();
    expect(screen.getByRole("button", { name: /Choose photo/ })).toBeVisible();
  });

  it("says Choose PDF, and keeps the chosen file in view when the import fails", async () => {
    touchScreen();
    const importText = vi.fn(async () => {
      throw new Error("The server could not read the PDF.");
    });
    const user = setup("/import?tab=pdf", { importText });
    await user.upload(
      await screen.findByLabelText("Choose PDF"),
      new File(["%PDF"], "les-3.pdf", { type: "application/pdf" }),
    );
    await user.click(screen.getByRole("button", { name: "Add text" }));
    expect(await screen.findByText(/could not read the PDF/)).toBeVisible();
    expect(screen.getByText("les-3.pdf")).toBeVisible();
    expect(screen.getByRole("button", { name: "Replace" })).toBeVisible();
  });
});

describe("Add a photo on the computer", () => {
  it("the check screen shows the photo from the computer, read like a scan's page", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:photo");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const sent: string[] = [];
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      sent.push(path);
      if (path.endsWith("/ocr/page")) {
        const form = init?.body as FormData;
        expect(form.get("hint")).toBeNull();
        return Response.json({ n: 1, width: 10, height: 14, words: [], engine: "e" });
      }
      if (path.endsWith("/ocr/pages")) {
        const box = { page: 1, x: 0, y: 0, w: 0.1, h: 0.1 };
        return Response.json({
          text: "Het huis.",
          confidence: 0.9,
          pages: 1,
          review: {
            pages: [{ n: 1, confidence: 0.9, image: "", width: 10, height: 14 }],
            flags: [
              { start: 4, end: 8, word: "huis", reason: "low", conf: 0.3, suggestions: [], box },
            ],
          },
        });
      }
      return Response.json({
        status: "ok",
        version: "1",
        ocr: true,
        scanEngine: true,
        layoutDetector: true,
      });
    }) as typeof globalThis.fetch;
    const repo = await createRepository(await createNodeDriver());
    const client = new NlpClient({ url: "http://nlp.test", fetch });
    const texts = createLiveTexts({
      deviceKind: () => "desktop",
      repo,
      settings: async () => DEFAULT_SETTINGS,
      nlp: async () => client,
      learner: createLearnerCache(repo, async () => "nl" as const),
      dictionary: {} as never,
      autoCover: async () => undefined,
    });
    const user = setup("/import?tab=photo", { importText: texts.services.importText });
    await user.upload(
      await screen.findByLabelText("Choose a photo or drop it here"),
      new File(["x"], "page.jpg", { type: "image/jpeg" }),
    );
    await user.click(screen.getByRole("button", { name: "Add text" }));
    expect(await screen.findByRole("img", { name: "The scanned page" })).toHaveAttribute(
      "src",
      "blob:photo",
    );
    expect(sent.filter((p) => p.startsWith("/ocr"))).toEqual(["/ocr/page", "/ocr/pages"]);
    await repo.close();
  });
});

describe("Careful mode on Add text", () => {
  const LABEL = /Make the sentences better with AI/;
  const available = async () => ({ available: true, provider: "Mistral" });

  it("careful: the tick shows only when careful mode is available", async () => {
    const user = setup("/import?tab=photo", { carefulStatus: available });
    const tick = await screen.findByRole("checkbox", { name: LABEL });
    expect(tick).toHaveAccessibleName(
      "Make the sentences better with AI (about 50% fewer mistakes). The page photos and the text we read go to Mistral.",
    );
    for (const tab of ["Paste", "Link", "PDF"]) {
      await user.click(screen.getByRole("tab", { name: tab }));
      expect(screen.queryByRole("checkbox", { name: LABEL })).toBeNull();
    }
    await user.click(screen.getByRole("tab", { name: "Photo" }));
    expect(await screen.findByRole("checkbox", { name: LABEL })).toBeVisible();
    cleanup();
    const unavailable = vi.fn(async () => ({ available: false, provider: "Mistral" }));
    setup("/import?tab=photo", { carefulStatus: unavailable });
    await screen.findByLabelText("Choose a photo or drop it here");
    await waitFor(() => expect(unavailable).toHaveResolved());
    await act(async () => {});
    expect(screen.queryByRole("checkbox", { name: LABEL })).toBeNull();
    cleanup();
    // A server that reads a chosen photo the old way: careful mode would not run.
    const oldWay = vi.fn(async () => false);
    const status = vi.fn(available);
    setup("/import?tab=photo", { carefulStatus: status, readsPhotoPages: oldWay });
    await screen.findByLabelText("Choose a photo or drop it here");
    await waitFor(() => expect(oldWay).toHaveResolved());
    await waitFor(() => expect(status).toHaveResolved());
    await act(async () => {});
    expect(screen.queryByRole("checkbox", { name: LABEL })).toBeNull();
  });

  it("careful: the tick starts off on every visit", async () => {
    const user = setup("/import?tab=photo", { carefulStatus: available });
    const tick = await screen.findByRole("checkbox", { name: LABEL });
    expect(tick).not.toBeChecked();
    await user.click(tick);
    expect(tick).toBeChecked();
    cleanup();
    setup("/import?tab=photo", { carefulStatus: available });
    expect(await screen.findByRole("checkbox", { name: LABEL })).not.toBeChecked();
  });

  // That nothing is sent without it is tested in live.test.ts ("careful mode").
  it("careful: without the tick the import is not careful", async () => {
    const importText = vi.fn(async () => new Promise<string>(() => {}));
    const user = setup("/import?tab=photo", { carefulStatus: available, importText });
    await screen.findByRole("checkbox", { name: LABEL });
    await user.upload(
      screen.getByLabelText("Choose a photo or drop it here"),
      new File(["x"], "page.jpg", { type: "image/jpeg" }),
    );
    await user.click(screen.getByRole("button", { name: "Add text" }));
    await waitFor(() => expect(importText).toHaveBeenCalledTimes(1));
    expect(importText.mock.calls[0]).toEqual([
      expect.objectContaining({ kind: "image" }),
      expect.anything(),
      expect.not.objectContaining({ careful: true }),
    ]);
  });

  it("careful: Try again keeps the tick of the first try", async () => {
    const importText = vi
      .fn()
      .mockRejectedValueOnce(new Error("The server did not answer."))
      .mockReturnValue(new Promise<string>(() => {}));
    const user = setup("/import?tab=photo", { carefulStatus: available, importText });
    const tick = await screen.findByRole("checkbox", { name: LABEL });
    await user.click(tick);
    await user.upload(
      screen.getByLabelText("Choose a photo or drop it here"),
      new File(["x"], "page.jpg", { type: "image/jpeg" }),
    );
    await user.click(screen.getByRole("button", { name: "Add text" }));
    const retry = await screen.findByRole("button", { name: "Try again" });
    await user.click(tick);
    expect(tick).not.toBeChecked();
    await user.click(retry);
    await waitFor(() => expect(importText).toHaveBeenCalledTimes(2));
    expect(importText.mock.calls[1]?.[2]).toMatchObject({ careful: true });
  });

  it.each([
    ["the provider changed", { available: true, provider: "OpenAI" }],
    ["careful mode went", { available: false, provider: "Mistral" }],
  ])("careful: Try again is not careful once %s", async (_why, later) => {
    const importText = vi
      .fn()
      .mockRejectedValueOnce(new Error("The server did not answer."))
      .mockReturnValue(new Promise<string>(() => {}));
    const status = vi.fn(available);
    const user = setup("/import?tab=photo", { carefulStatus: status, importText });
    await user.click(await screen.findByRole("checkbox", { name: LABEL }));
    await user.upload(
      screen.getByLabelText("Choose a photo or drop it here"),
      new File(["x"], "page.jpg", { type: "image/jpeg" }),
    );
    await user.click(screen.getByRole("button", { name: "Add text" }));
    const retry = await screen.findByRole("button", { name: "Try again" });
    // Settings → AI settings changed while the text waited.
    status.mockImplementation(async () => later);
    await user.click(retry);
    await waitFor(() => expect(importText).toHaveBeenCalledTimes(2));
    expect(importText.mock.calls[0]?.[2]).toMatchObject({ careful: true });
    expect(importText.mock.calls[1]?.[2]).not.toMatchObject({ careful: true });
    expect(await screen.findByText(CAREFUL_DROPPED)).toBeVisible();
  });

  it("careful: a tick before Try again does not make the retry careful", async () => {
    const importText = vi
      .fn()
      .mockRejectedValueOnce(new Error("The server did not answer."))
      .mockReturnValue(new Promise<string>(() => {}));
    const user = setup("/import?tab=photo", { carefulStatus: available, importText });
    const tick = await screen.findByRole("checkbox", { name: LABEL });
    await user.upload(
      screen.getByLabelText("Choose a photo or drop it here"),
      new File(["x"], "page.jpg", { type: "image/jpeg" }),
    );
    await user.click(screen.getByRole("button", { name: "Add text" }));
    const retry = await screen.findByRole("button", { name: "Try again" });
    await user.click(tick);
    await user.click(retry);
    await waitFor(() => expect(importText).toHaveBeenCalledTimes(2));
    expect(importText.mock.calls[1]?.[2]).not.toMatchObject({ careful: true });
  });

  it("careful: the check screen says when the photo was not sent", async () => {
    const box = { page: 1, x: 0, y: 0, w: 0.1, h: 0.1 };
    const importText = vi.fn(
      async (_i: unknown, _p: unknown, opts: { review?: (d: unknown) => Promise<unknown> }) => {
        await opts.review?.({
          text: "Het huis.",
          flags: [
            { start: 4, end: 8, word: "huis", reason: "low", conf: 0.3, suggestions: [], box },
          ],
          pages: [{ n: 1, confidence: 0.9, image: "data:,", width: 10, height: 14 }],
          carefulSkipped: true,
        });
        return new Promise<string>(() => {});
      },
    ) as unknown as AppServices["importText"];
    const user = setup("/import?tab=photo", { carefulStatus: available, importText });
    await user.click(await screen.findByRole("checkbox", { name: LABEL }));
    await user.upload(
      screen.getByLabelText("Choose a photo or drop it here"),
      new File(["x"], "page.jpg", { type: "image/jpeg" }),
    );
    await user.click(screen.getByRole("button", { name: "Add text" }));
    await screen.findByRole("heading", { name: "Check the text" });
    expect(screen.getByText(CAREFUL_SKIPPED)).toBeVisible();
  });

  it("careful: Add text waits until every AI change is accepted or undone", async () => {
    const text = "Mijn dag\n\nDe kat zat op de rnat.";
    const blocks = [
      { page: 1, kind: "para", text: "Mijn dag", offset: 0 },
      { page: 1, kind: "para", text: "De kat zat op de rnat.", offset: 10 },
    ];
    const fix = (i: number, block: string, before: string, after: string) => ({
      i,
      op: "fix",
      block,
      blocks: [block],
      before,
      after,
      broughtIn: [],
    });
    let checked: unknown;
    const importText = vi.fn(
      async (_i: unknown, _p: unknown, opts: { review?: (d: unknown) => Promise<unknown> }) => {
        checked = await opts.review?.({
          text,
          flags: [],
          pages: [{ n: 1, confidence: 0.9, image: "data:,", width: 10, height: 14 }],
          blocks,
          careful: [
            {
              n: 1,
              outcome: {
                status: "corrected",
                result: {
                  blocks: [],
                  leftOut: [],
                  changes: [fix(0, "2", "rnat", "mat"), fix(1, "1", "dag", "Dag")],
                  refused: [],
                  broughtIn: [],
                },
                ms: 1,
              },
            },
          ],
        });
        return new Promise<string>(() => {});
      },
    ) as unknown as AppServices["importText"];
    const user = setup("/import?tab=photo", { carefulStatus: available, importText });
    await user.click(await screen.findByRole("checkbox", { name: LABEL }));
    await user.upload(
      screen.getByLabelText("Choose a photo or drop it here"),
      new File(["x"], "page.jpg", { type: "image/jpeg" }),
    );
    await user.click(screen.getByRole("button", { name: "Add text" }));
    await screen.findByRole("heading", { name: "Check the text" });
    const actions = screen.getByRole("button", { name: "Cancel" }).parentElement!;
    const add = within(actions).getByRole("button", { name: "Add text" });
    expect(add).toBeDisabled();
    // Why it is off, and how many are left: said with the button too.
    expect(add).toHaveAccessibleDescription("2 AI changes to check");
    const lede = document.querySelector(".k-pagehead-line");
    expect(lede).toHaveTextContent(
      "A solid line marks a word the AI changed. Accept or undo each change, then press Add text.",
    );
    // No Skip review while a change waits: it would add the text.
    await user.click(screen.getByRole("button", { name: "Menu of this text" }));
    expect(screen.queryByRole("menuitem", { name: "Skip review" })).toBeNull();
    await user.keyboard("{Escape}");
    await user.click(
      within(screen.getByRole("group", { name: "Chosen AI change" })).getByRole("button", {
        name: "Undo",
      }),
    );
    expect(add).toHaveAccessibleDescription("1 AI change to check");
    expect(add).toBeDisabled();
    await user.click(within(actions).getByRole("button", { name: "Accept all AI changes" }));
    expect(within(actions).queryByRole("button", { name: "Accept all AI changes" })).toBeNull();
    expect(add).toBeEnabled();
    // Nothing is left: the lede says so.
    expect(lede).toHaveTextContent("Nothing is left to check. Press Add text.");
    await user.click(add);
    await waitFor(() =>
      expect(checked).toEqual({ text: "Mijn Dag\n\nDe kat zat op de rnat.", outline: [] }),
    );
  });

  it("careful: with words to check too, the lede tells the two lines apart", async () => {
    const text = "Mijn dag\n\nDe kat zat op de rnat.";
    const box = { page: 1, x: 0, y: 0, w: 0.1, h: 0.1 };
    const importText = vi.fn(
      async (_i: unknown, _p: unknown, opts: { review?: (d: unknown) => Promise<unknown> }) => {
        await opts.review?.({
          text,
          flags: [
            { start: 5, end: 8, word: "dag", reason: "low", conf: 0.3, suggestions: [], box },
          ],
          pages: [{ n: 1, confidence: 0.9, image: "data:,", width: 10, height: 14 }],
          blocks: [
            { page: 1, kind: "para", text: "Mijn dag", offset: 0 },
            { page: 1, kind: "para", text: "De kat zat op de rnat.", offset: 10 },
          ],
          careful: [
            {
              n: 1,
              outcome: {
                status: "corrected",
                result: {
                  blocks: [],
                  leftOut: [],
                  changes: [
                    {
                      i: 0,
                      op: "fix",
                      block: "2",
                      blocks: ["2"],
                      before: "rnat",
                      after: "mat",
                      broughtIn: [],
                    },
                  ],
                  refused: [],
                  broughtIn: [],
                },
                ms: 1,
              },
            },
          ],
        });
        return new Promise<string>(() => {});
      },
    ) as unknown as AppServices["importText"];
    const user = setup("/import?tab=photo", { carefulStatus: available, importText });
    await user.click(await screen.findByRole("checkbox", { name: LABEL }));
    await user.upload(
      screen.getByLabelText("Choose a photo or drop it here"),
      new File(["x"], "page.jpg", { type: "image/jpeg" }),
    );
    await user.click(screen.getByRole("button", { name: "Add text" }));
    await screen.findByRole("heading", { name: "Check the text" });
    const lede = document.querySelector(".k-pagehead-line");
    expect(lede).toHaveTextContent(
      "A solid line marks a word the AI changed, and a dotted line marks a word we may have misread. Check them, then press Add text.",
    );
    await user.click(screen.getByRole("button", { name: "Accept all AI changes" }));
    expect(lede).toHaveTextContent(
      "Underlined words may be misread. Fix them, then press Add text.",
    );
  });

  it("careful: with only a reading to pick, the lede says to pick it", async () => {
    const text = "Mijn dag\n\nDe kat zat op de rnat.";
    const blocks = [
      { page: 1, kind: "para", text: "Mijn dag", offset: 0 },
      { page: 1, kind: "para", text: "De kat zat op de rnat.", offset: 10 },
    ];
    const importText = vi.fn(
      async (_i: unknown, _p: unknown, opts: { review?: (d: unknown) => Promise<unknown> }) => {
        await opts.review?.({
          text,
          flags: [],
          pages: [{ n: 1, confidence: 0.9, image: "data:,", width: 10, height: 14 }],
          blocks,
          careful: [
            {
              n: 1,
              outcome: {
                status: "reread",
                ours: [],
                changes: [
                  {
                    i: 0,
                    op: "fix",
                    block: "2",
                    blocks: ["2"],
                    before: "rnat",
                    after: "mat",
                    broughtIn: [],
                  },
                ],
                broughtIn: [],
                leftOut: [],
                theirs: [
                  { id: "x0", kind: "para", text: "Mijn dag" },
                  { id: "x1", kind: "para", text: "De kat zat op de mat." },
                ],
                theirsBroughtIn: [],
                ms: 1,
              },
            },
          ],
        });
        return new Promise<string>(() => {});
      },
    ) as unknown as AppServices["importText"];
    const user = setup("/import?tab=photo", { carefulStatus: available, importText });
    await user.click(await screen.findByRole("checkbox", { name: LABEL }));
    await user.upload(
      screen.getByLabelText("Choose a photo or drop it here"),
      new File(["x"], "page.jpg", { type: "image/jpeg" }),
    );
    await user.click(screen.getByRole("button", { name: "Add text" }));
    await screen.findByRole("heading", { name: "Check the text" });
    expect(document.querySelector(".k-pagehead-line")).toHaveTextContent(
      "Pick our reading or the AI's, then press Add text.",
    );
  });

  it("careful: with the tick the import is careful", async () => {
    const importText = vi.fn(async () => new Promise<string>(() => {}));
    const user = setup("/import?tab=photo", { carefulStatus: available, importText });
    await user.click(await screen.findByRole("checkbox", { name: LABEL }));
    await user.upload(
      screen.getByLabelText("Choose a photo or drop it here"),
      new File(["x"], "page.jpg", { type: "image/jpeg" }),
    );
    await user.click(screen.getByRole("button", { name: "Add text" }));
    await waitFor(() =>
      expect(importText).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "image" }),
        expect.anything(),
        expect.objectContaining({ careful: true }),
      ),
    );
  });
});

describe("Add a photo on the computer, with headings", () => {
  it("a photo whose title was fixed on the check screen keeps it as its heading", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:photo");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = new URL(String(input)).pathname;
      if (path.endsWith("/ocr/page"))
        return Response.json({ n: 1, width: 10, height: 14, words: [], engine: "e" });
      if (path.endsWith("/ocr/pages")) {
        const box = { page: 1, x: 0, y: 0, w: 0.1, h: 0.1 };
        return Response.json({
          text: "De zec\n\nHet huis.",
          confidence: 0.9,
          pages: 1,
          outline: [{ level: 1, text: "De zec", char: 0 }],
          review: {
            pages: [{ n: 1, confidence: 0.9, image: "", width: 10, height: 14 }],
            flags: [
              {
                start: 3,
                end: 6,
                word: "zec",
                reason: "unknown",
                conf: 0.3,
                suggestions: ["zee"],
                box,
              },
            ],
          },
        });
      }
      if (path.endsWith("/analyze/text")) {
        const { texts } = JSON.parse(String(init?.body)) as { texts: string[] };
        return Response.json(texts.map(() => ({ tokens: [] })));
      }
      return Response.json({
        status: "ok",
        version: "1",
        ocr: true,
        scanEngine: true,
        layoutDetector: true,
      });
    }) as typeof globalThis.fetch;
    const repo = await createRepository(await createNodeDriver());
    const client = new NlpClient({ url: "http://nlp.test", fetch });
    const texts = createLiveTexts({
      deviceKind: () => "desktop",
      repo,
      settings: async () => DEFAULT_SETTINGS,
      nlp: async () => client,
      learner: createLearnerCache(repo, async () => "nl" as const),
      dictionary: {} as never,
      autoCover: async () => undefined,
    });
    const saved = vi.fn(async (...args: Parameters<typeof texts.services.importText>) =>
      texts.services.importText(...args),
    );
    const user = setup("/import?tab=photo", { importText: saved });
    await user.upload(
      await screen.findByLabelText("Choose a photo or drop it here"),
      new File(["x"], "page.jpg", { type: "image/jpeg" }),
    );
    await user.click(screen.getByRole("button", { name: "Add text" }));
    await screen.findByRole("img", { name: "The scanned page" });
    // The fix is in the title: the title stays a heading with its new text.
    await user.click(screen.getByRole("button", { name: "Menu of this text" }));
    await user.click(await screen.findByRole("menuitem", { name: "Accept all suggestions" }));
    // The check screen's Add text, not its back link of the same name.
    const add = screen
      .getAllByRole("button", { name: "Add text" })
      .find((b) => !b.classList.contains("k-back"));
    await user.click(add!);
    await waitFor(() => expect(saved).toHaveResolved());
    const id = await saved.mock.results[0]!.value;
    const text = await repo.getText(id as string);
    expect(text?.content).toBe("De zee\n\nHet huis.");
    expect(text?.outline).toEqual([{ level: 1, text: "De zee", char: 0 }]);
    await repo.close();
  });
});

describe("Scan pages on Android", () => {
  type Fake = {
    available: ReturnType<typeof vi.fn>;
    scan: ReturnType<typeof vi.fn>;
    list: ReturnType<typeof vi.fn>;
    read: ReturnType<typeof vi.fn>;
    photo: ReturnType<typeof vi.fn>;
    keepText: ReturnType<typeof vi.fn>;
    discard: ReturnType<typeof vi.fn>;
  };
  let fake: Fake;
  const CREATED = new Date(2026, 11, 17).getTime();

  beforeEach(() => {
    fake = {
      available: vi.fn(async () => ({ ok: true })),
      scan: vi.fn(async () => ({ cancelled: true })),
      list: vi.fn(async () => []),
      read: vi.fn(),
      photo: vi.fn(),
      keepText: vi.fn(async () => {}),
      discard: vi.fn(async () => {}),
    };
    Object.defineProperty(window, "__VUURTOREN_DESKTOP__", {
      value: { home: "/data", os: "android", pageScan: fake } as unknown,
      configurable: true,
    });
    touchScreen();
  });
  afterEach(() => {
    Reflect.deleteProperty(window, "__VUURTOREN_DESKTOP__");
  });

  /** A phone synced with a server; `patch` on top. */
  function phone(patch: Partial<AppServices> = {}) {
    const mock = createMockServices({ latencyMs: 0 });
    return setup("/import?tab=photo", {
      syncStatus: async () => ({
        ...(await mock.syncStatus()),
        place: { kind: "server", label: "vuurtoren.example" },
      }),
      ...patch,
    });
  }

  it("says why Add text is off, with the scan only where pages can be scanned", async () => {
    phone();
    expect(await screen.findByRole("button", { name: /Scan pages/ })).toBeVisible();
    expect(await screen.findByText("Choose a photo or scan pages first.")).toBeVisible();
    cleanup();
    fake.available.mockResolvedValue({ ok: false, reason: "play-services" });
    phone();
    expect(await screen.findByText("Choose a photo first.")).toBeVisible();
  });

  it("offers Scan pages and Choose photo, and no Take photo", async () => {
    let ready: (v: { ok: true }) => void = () => {};
    fake.available.mockReturnValue(new Promise((r) => (ready = r)));
    phone();
    await screen.findByRole("tab", { name: "Photo" });
    expect(screen.queryByRole("button", { name: /Take photo/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Choose photo/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Scan pages/ })).toBeNull();
    ready({ ok: true });
    expect(await screen.findByRole("button", { name: /Scan pages/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /Choose photo/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Take photo/ })).toBeNull();
  });

  it("starts reading as soon as the scanner is done", async () => {
    fake.scan.mockResolvedValue({ id: "s1", pages: 2 });
    const importText = vi.fn(async () => new Promise<string>(() => {}));
    const user = phone({ importText });
    await user.click(await screen.findByRole("button", { name: /Scan pages/ }));
    await waitFor(() =>
      expect(importText).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "scan", scan: { id: "s1", pages: 2 } }),
        expect.anything(),
        expect.anything(),
      ),
    );
  });

  it("careful: a scan made with the tick is careful", async () => {
    fake.scan.mockResolvedValue({ id: "s1", pages: 2 });
    const importText = vi.fn(async () => new Promise<string>(() => {}));
    const user = phone({
      importText,
      carefulStatus: async () => ({ available: true, provider: "Anthropic" }),
      // Scan pages reads every page as a page, whatever a chosen photo needs.
      readsPhotoPages: async () => false,
    });
    await user.click(
      await screen.findByRole("checkbox", { name: /Make the sentences better with AI/ }),
    );
    await user.click(screen.getByRole("button", { name: /Scan pages/ }));
    await waitFor(() =>
      expect(importText).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "scan" }),
        expect.anything(),
        expect.objectContaining({ careful: true }),
      ),
    );
  });

  it("a scan shows Preparing your text with its steps", async () => {
    fake.scan.mockResolvedValue({ id: "s1", pages: 2 });
    const importText = vi.fn(async (_input: unknown, onProgress?: (m: string) => void) => {
      onProgress?.("Reading the pages…");
      return new Promise<string>(() => {});
    });
    const user = phone({ importText: importText as unknown as AppServices["importText"] });
    await user.click(await screen.findByRole("button", { name: /Scan pages/ }));
    const status = await screen.findByRole("status", { name: "Preparing your text" });
    expect(within(status).getByText("Reading the pages…")).toBeVisible();
  });

  it("Scan pages cannot start twice", async () => {
    fake.scan.mockReturnValue(new Promise(() => {}));
    const user = phone();
    const button = await screen.findByRole("button", { name: /Scan pages/ });
    await user.click(button);
    await user.click(button);
    expect(fake.scan).toHaveBeenCalledTimes(1);
  });

  it("Choose photo opens Google's scanner, and its pages go the way of Scan pages", async () => {
    fake.scan.mockResolvedValue({ id: "s1", pages: 1 });
    const importText = vi.fn(async () => new Promise<string>(() => {}));
    const user = phone({ importText });
    await user.click(await screen.findByRole("button", { name: /Choose photo/ }));
    expect(fake.scan).toHaveBeenCalledTimes(1);
    // No file picker of the WebView: the photo comes through the scanner.
    expect(screen.queryByLabelText("Choose photo")).toBeNull();
    await waitFor(() =>
      expect(importText).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "scan", scan: { id: "s1", pages: 1 } }),
        expect.anything(),
        expect.anything(),
      ),
    );
  });

  it("Choose photo cannot open the scanner while Scan pages has it open", async () => {
    fake.scan.mockReturnValue(new Promise(() => {}));
    const user = phone();
    await user.click(await screen.findByRole("button", { name: /Scan pages/ }));
    expect(screen.getByRole("button", { name: /Choose photo/ })).toBeDisabled();
    expect(fake.scan).toHaveBeenCalledTimes(1);
  });

  it("without Play services, Choose photo picks a file as before", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:photo");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    fake.available.mockResolvedValue({ ok: false, reason: "no-play-services" });
    const user = phone();
    expect(await screen.findByRole("button", { name: /Choose photo/ })).toBeVisible();
    await user.upload(
      screen.getByLabelText("Choose photo"),
      new File(["x"], "page.jpg", { type: "image/jpeg" }),
    );
    expect(await screen.findByRole("img", { name: /page\.jpg/ })).toBeVisible();
    expect(fake.scan).not.toHaveBeenCalled();
  });

  /** The file inputs opened by a tap (`click()` on them), in order. */
  function fileInputsOpened() {
    const click = vi.spyOn(HTMLInputElement.prototype, "click");
    return () =>
      click.mock.contexts.filter((el): el is HTMLInputElement => el instanceof HTMLInputElement);
  }

  it("Choose photo on a phone the scanner does not support opens the file picker in the same tap", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:photo");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    fake.scan.mockResolvedValue({ unavailable: "unsupported" });
    const opened = fileInputsOpened();
    const user = phone();
    await user.click(await screen.findByRole("button", { name: /Choose photo/ }));
    await waitFor(() => expect(opened()).toHaveLength(1));
    const input = opened()[0]!;
    expect(input).toHaveAttribute("accept", "image/*");
    expect(input).not.toHaveAttribute("capture");
    await user.upload(input, new File(["x"], "page.jpg", { type: "image/jpeg" }));
    expect(await screen.findByRole("img", { name: /page\.jpg/ })).toBeVisible();
    expect(fake.scan).toHaveBeenCalledTimes(1);
  });

  it("Choose photo when the scanner could not be downloaded: the file picker, and not the scanner again", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:photo");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    fake.scan.mockResolvedValue({ unavailable: "module" });
    const opened = fileInputsOpened();
    const user = phone();
    await user.click(await screen.findByRole("button", { name: /Choose photo/ }));
    await waitFor(() => expect(opened()).toHaveLength(1));
    await user.click(screen.getByRole("button", { name: /Choose photo/ }));
    expect(opened()).toHaveLength(2);
    expect(fake.scan).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: /Scan pages/ })).toBeVisible();
    await user.upload(opened()[1]!, new File(["x"], "page.jpg", { type: "image/jpeg" }));
    expect(await screen.findByRole("img", { name: /page\.jpg/ })).toBeVisible();
  });

  it("says why when the scanner is not there, and keeps Take photo", async () => {
    fake.available.mockResolvedValue({ ok: false, reason: "no-play-services" });
    phone();
    expect(
      await screen.findByText("Scanning needs Google Play services. You can take a photo instead."),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: /Take photo/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Scan pages/ })).toBeNull();
  });

  it("a server without photo reading: Scan pages and no photo buttons", async () => {
    phone({ ocrAvailable: async () => false });
    expect(await screen.findByRole("button", { name: /Scan pages/ })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Choose photo/ })).toBeNull();
  });

  it("a server that reads scans from the phone's words: Scan pages works and the line says so", async () => {
    phone({ ocrAvailable: async () => false, scanNote: async () => SCAN_WORDS_NO_PHOTOS });
    expect(await screen.findByText(SCAN_WORDS_NO_PHOTOS)).toBeVisible();
    expect(screen.getByRole("button", { name: /Scan pages/ })).toBeEnabled();
  });

  it("a server that reads the photos: no line", async () => {
    const scanNote = vi.fn(async () => null);
    phone({ scanNote });
    expect(await screen.findByRole("button", { name: /Scan pages/ })).toBeVisible();
    await waitFor(() => expect(scanNote).toHaveBeenCalled());
    expect(screen.queryByText(/words your phone found/)).toBeNull();
  });

  it("a server without photo reading and no scanner: the line alone", async () => {
    fake.available.mockResolvedValue({ ok: false, reason: "no-play-services" });
    phone({ ocrAvailable: async () => false });
    expect(await screen.findByText("Scanning needs Google Play services.")).toBeVisible();
    expect(screen.queryByRole("button", { name: /Choose photo|Take photo|Scan pages/ })).toBeNull();
  });

  it("Try again reads the same scan again", async () => {
    fake.scan.mockResolvedValue({ id: "s1", pages: 2 });
    const importText = vi
      .fn()
      .mockRejectedValueOnce(new Error("The server did not answer."))
      .mockReturnValue(new Promise<string>(() => {}));
    const user = phone({ importText });
    await user.click(await screen.findByRole("button", { name: /Scan pages/ }));
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(importText).toHaveBeenCalledTimes(2));
    expect(importText.mock.calls[1]?.[0]).toMatchObject({ kind: "scan", scan: { id: "s1" } });
    expect(fake.scan).toHaveBeenCalledTimes(1);
  });

  const withReview = vi.fn(
    async (_input: unknown, _p: unknown, opts: { review?: (d: unknown) => Promise<unknown> }) => {
      const text = "Het huis.";
      const box = { page: 1, x: 0, y: 0, w: 0.1, h: 0.1 };
      const flags = [
        { start: 4, end: 8, word: "huis", reason: "low", conf: 0.3, suggestions: [], box },
      ];
      const pages = [{ n: 1, confidence: 0.9, image: "data:,", width: 10, height: 14 }];
      await opts.review?.({ text, flags, pages });
      return new Promise<string>(() => {});
    },
  );

  it("leaving the check screen keeps the scan; Cancel deletes it", async () => {
    fake.scan.mockResolvedValue({ id: "s1", pages: 1 });
    let user = phone({ importText: withReview as unknown as AppServices["importText"] });
    await user.click(await screen.findByRole("button", { name: /Scan pages/ }));
    await screen.findByText("Check the text");
    cleanup();
    expect(fake.discard).not.toHaveBeenCalled();
    // The scan still waits for its check, so Add text opens on it again.
    user = phone({ importText: withReview as unknown as AppServices["importText"] });
    await screen.findByText("Check the text");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(fake.discard).toHaveBeenCalledWith("s1");
  });

  /** A scan read with no words to check; `text` "" when nothing was read at all. */
  const checkScreen = (text: string, emptyPages: number[] = []) =>
    vi.fn(async (_i: unknown, _p: unknown, opts: { review?: (d: unknown) => Promise<unknown> }) => {
      const pages = [1, 2].map((n) => ({ n, image: `data:,p${n}`, width: 10, height: 14 }));
      const checked = await opts.review?.({ text, flags: [], pages, emptyPages });
      if (checked === null) throw new ImportCancelledError();
      return new Promise<string>(() => {});
    }) as unknown as AppServices["importText"];

  it("no words to check: the original and no lede", async () => {
    fake.scan.mockResolvedValue({ id: "s1", pages: 2 });
    const user = phone({ importText: checkScreen("Het huis.", [2]) });
    await user.click(await screen.findByRole("button", { name: /Scan pages/ }));
    await screen.findByRole("heading", { name: "Check the text" });
    expect(screen.queryByText(/Underlined words/)).toBeNull();
    expect(document.querySelector(".k-pagehead-line")).toBeNull();
    expect(screen.getByText("No text was found on page 2.")).toBeVisible();
    expect(screen.getByRole("img", { name: "The scanned page" })).toHaveAttribute(
      "src",
      "data:,p1",
    );
    expect(screen.getByText("Page 1 of 2")).toBeVisible();
  });

  it("loads each page's photo as the pager reaches it; one that fails shows no picture", async () => {
    fake.scan.mockResolvedValue({ id: "s1", pages: 3 });
    const photo = vi.fn(async (n: number) => {
      if (n === 3) throw new Error("gone");
      return { src: `data:,p${n}`, width: 10, height: 14 };
    });
    const importText = vi.fn(
      async (_i: unknown, _p: unknown, opts: { review?: (d: unknown) => Promise<unknown> }) => {
        const pages = [1, 2, 3].map((n) => ({ n }));
        await opts.review?.({ text: "Het huis.", flags: [], pages, photo });
        return new Promise<string>(() => {});
      },
    ) as unknown as AppServices["importText"];
    const user = phone({ importText });
    await user.click(await screen.findByRole("button", { name: /Scan pages/ }));
    expect(await screen.findByRole("img", { name: "The scanned page" })).toHaveAttribute(
      "src",
      "data:,p1",
    );
    expect(photo).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await waitFor(() =>
      expect(screen.getByRole("img", { name: "The scanned page" })).toHaveAttribute(
        "src",
        "data:,p2",
      ),
    );
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(await screen.findByText("The photo of this page could not be loaded.")).toBeVisible();
    expect(screen.queryByRole("img", { name: "The scanned page" })).toBeNull();
    // Back on page 1: its photo is not loaded again.
    await user.click(screen.getByRole("button", { name: "Previous page" }));
    await user.click(screen.getByRole("button", { name: "Previous page" }));
    expect(screen.getByRole("img", { name: "The scanned page" })).toHaveAttribute(
      "src",
      "data:,p1",
    );
    expect(photo).toHaveBeenCalledTimes(3);
  });

  it("a scan waiting for its check stands in Your texts as Check this text, which opens it", async () => {
    fake.scan.mockResolvedValue({ id: "s1", pages: 2 });
    const user = phone({ importText: checkScreen("Het huis.") });
    await user.click(await screen.findByRole("button", { name: /Scan pages/ }));
    await screen.findByRole("heading", { name: "Check the text" });
    await user.click(screen.getAllByRole("link", { name: "Library" })[0]!);
    // The row moves under the chips once the shelves are there: take it from that place.
    await screen.findByRole("region", { name: "To read" });
    const adding = await screen.findByRole("list", { name: "Texts being added" });
    expect(within(adding).getByText("Check this text")).toBeVisible();
    expect(within(adding).queryByText(/Waiting for you/)).toBeNull();
    await user.click(within(adding).getByRole("link", { name: "Check this text: Scanned pages" }));
    expect(await screen.findByRole("heading", { name: "Check the text" })).toBeVisible();
    expect(screen.getByText("Het huis.")).toBeVisible();
  });

  it("the check screen is still open when the learner comes back to Add text", async () => {
    fake.scan.mockResolvedValue({ id: "s1", pages: 2 });
    const user = phone({ importText: checkScreen("Het huis.") });
    await user.click(await screen.findByRole("button", { name: /Scan pages/ }));
    await screen.findByRole("heading", { name: "Check the text" });
    await user.click(screen.getAllByRole("link", { name: "Library" })[0]!);
    await screen.findByRole("list", { name: "Texts being added" });
    await user.click(screen.getAllByRole("link", { name: /^Add text/ })[0]!);
    expect(await screen.findByRole("heading", { name: "Check the text" })).toBeVisible();
  });

  it("nothing read: No text found, Try again scans again", async () => {
    let second: (r: unknown) => void = () => {};
    fake.scan
      .mockResolvedValueOnce({ id: "s1", pages: 2 })
      .mockReturnValue(new Promise((r) => (second = r)));
    const user = phone({ importText: checkScreen("", [1, 2]) });
    await user.click(await screen.findByRole("button", { name: /Scan pages/ }));
    expect(await screen.findByRole("heading", { name: "No text found" })).toBeVisible();
    expect(screen.getByText("Scan the pages again, or choose a photo of them.")).toBeVisible();
    expect(screen.queryByText(/No text was found on pages 1 and 2/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(fake.scan).toHaveBeenCalledTimes(2));
    // The first scan stays until the new one is there.
    expect(fake.discard).not.toHaveBeenCalled();
    await act(async () => second({ id: "s2", pages: 1 }));
    await waitFor(() => expect(fake.discard).toHaveBeenCalledWith("s1"));
  });

  it("nothing read: Try again keeps the scan when the scanner is closed", async () => {
    fake.scan.mockResolvedValueOnce({ id: "s1", pages: 2 }).mockResolvedValue({ cancelled: true });
    const user = phone({ importText: checkScreen("", [1, 2]) });
    await user.click(await screen.findByRole("button", { name: /Scan pages/ }));
    await screen.findByRole("heading", { name: "No text found" });
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(fake.scan).toHaveBeenCalledTimes(2));
    expect(await screen.findByRole("button", { name: /Scan pages/ })).toBeVisible();
    expect(fake.discard).not.toHaveBeenCalled();
  });

  it("nothing read: Try again waits while another text is being prepared", async () => {
    fake.scan.mockResolvedValue({ id: "s1", pages: 2 });
    const user = phone({ importText: checkScreen("", [1, 2]) });
    await user.click(await screen.findByRole("button", { name: /Scan pages/ }));
    await screen.findByRole("heading", { name: "No text found" });
    act(() => {
      textImports.start(
        { kind: "paste", content: "Een andere tekst." },
        () => new Promise(() => {}),
      );
    });
    expect(screen.getByRole("button", { name: "Try again" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(fake.scan).toHaveBeenCalledTimes(1);
  });

  it("nothing read: Add text leaves and keeps the scan; Cancel deletes it", async () => {
    fake.scan.mockResolvedValue({ id: "s1", pages: 2 });
    let user = phone({ importText: checkScreen("", [1, 2]) });
    await user.click(await screen.findByRole("button", { name: /Scan pages/ }));
    await screen.findByRole("heading", { name: "No text found" });
    await user.click(screen.getByRole("button", { name: "Add text" }));
    expect(await screen.findByRole("button", { name: /Scan pages/ })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "No text found" })).toBeNull();
    expect(fake.discard).not.toHaveBeenCalled();
    cleanup();
    user = phone({ importText: checkScreen("", [1, 2]) });
    await user.click(await screen.findByRole("button", { name: /Scan pages/ }));
    await screen.findByRole("heading", { name: "No text found" });
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("button", { name: /Scan pages/ })).toBeVisible();
    expect(fake.discard).toHaveBeenCalledWith("s1");
  });

  it("nothing read: Try again opens the scanner, so there is no Choose photo", async () => {
    fake.scan.mockResolvedValue({ id: "s1", pages: 2 });
    const user = phone({ importText: checkScreen("", [1, 2]) });
    await user.click(await screen.findByRole("button", { name: /Scan pages/ }));
    await screen.findByRole("heading", { name: "No text found" });
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Choose photo" })).toBeNull();
  });

  it("nothing read without Play services: Choose photo picks a photo for the Photo tab", async () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:photo");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    fake.available.mockResolvedValue({ ok: false, reason: "no-play-services" });
    const user = phone({ importText: checkScreen("") });
    await user.upload(
      await screen.findByLabelText("Choose photo"),
      new File(["x"], "page.jpg", { type: "image/jpeg" }),
    );
    await user.click(screen.getByRole("button", { name: "Add text" }));
    await screen.findByRole("heading", { name: "No text found" });
    expect(screen.getByRole("button", { name: "Choose photo" })).toBeVisible();
    await user.upload(
      screen.getByLabelText("Choose photo"),
      new File(["y"], "other.jpg", { type: "image/jpeg" }),
    );
    expect(await screen.findByRole("img", { name: /other\.jpg/ })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "No text found" })).toBeNull();
    expect(fake.scan).not.toHaveBeenCalled();
  });

  it("nothing read, and the server reads no photos: only Try again", async () => {
    fake.scan.mockResolvedValue({ id: "s1", pages: 2 });
    const user = phone({ ocrAvailable: async () => false, importText: checkScreen("", [1, 2]) });
    await user.click(await screen.findByRole("button", { name: /Scan pages/ }));
    await screen.findByRole("heading", { name: "No text found" });
    expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Choose photo" })).toBeNull();
    expect(screen.queryByLabelText("Choose photo")).toBeNull();
  });

  it("Finish of a saved scan keeps the typed title", async () => {
    fake.list.mockResolvedValue([{ id: "a", created: CREATED, pages: 3 }]);
    const importText = vi.fn(async () => new Promise<string>(() => {}));
    const user = phone({ importText });
    await user.type(await screen.findByLabelText("Title (optional)"), "Les 4");
    await user.click(await screen.findByRole("button", { name: "Finish" }));
    expect(importText).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "scan", scan: { id: "a", pages: 3 }, title: "Les 4" }),
      expect.anything(),
      expect.anything(),
    );
  });

  it("Try again keeps the typed title", async () => {
    fake.scan.mockResolvedValue({ id: "s1", pages: 2 });
    const importText = vi
      .fn()
      .mockRejectedValueOnce(new Error("The server did not answer."))
      .mockReturnValue(new Promise<string>(() => {}));
    const user = phone({ importText });
    await user.type(await screen.findByLabelText("Title (optional)"), "Les 4");
    await user.click(await screen.findByRole("button", { name: /Scan pages/ }));
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    await waitFor(() => expect(importText).toHaveBeenCalledTimes(2));
    expect(importText.mock.calls[1]?.[0]).toMatchObject({ scan: { id: "s1" }, title: "Les 4" });
  });

  it("after Cancel deleted a scan and the scanner then fails, Try again opens the scanner", async () => {
    fake.scan
      .mockResolvedValueOnce({ id: "s1", pages: 1 })
      .mockRejectedValueOnce(new Error("The scanner stopped."))
      .mockReturnValue(new Promise(() => {}));
    const importText = vi.fn(
      async (_i: unknown, _p: unknown, opts: { review?: (d: unknown) => Promise<unknown> }) => {
        const box = { page: 1, x: 0, y: 0, w: 0.1, h: 0.1 };
        const flags = [
          { start: 4, end: 8, word: "huis", reason: "low", conf: 0.3, suggestions: [], box },
        ];
        const pages = [{ n: 1, confidence: 0.9, image: "data:,", width: 10, height: 14 }];
        const text = await opts.review?.({ text: "Het huis.", flags, pages });
        if (text === null) throw new ImportCancelledError();
        return "t1";
      },
    );
    const user = phone({ importText: importText as unknown as AppServices["importText"] });
    await user.click(await screen.findByRole("button", { name: /Scan pages/ }));
    await screen.findByText("Check the text");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(fake.discard).toHaveBeenCalledWith("s1");
    await user.click(await screen.findByRole("button", { name: /Scan pages/ }));
    await screen.findByText(/The scanner stopped/);
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(fake.scan).toHaveBeenCalledTimes(3));
    expect(importText).toHaveBeenCalledTimes(1);
  });

  it("a scanner that could not be downloaded can be tried again", async () => {
    fake.scan.mockResolvedValueOnce({ unavailable: "module" });
    const user = phone();
    await user.click(await screen.findByRole("button", { name: /Scan pages/ }));
    expect(await screen.findByText(/Google's scanner could not be downloaded/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: /Scan pages/ }));
    expect(fake.scan).toHaveBeenCalledTimes(2);
  });

  it("a phone that can't run the scanner hides Scan pages", async () => {
    fake.scan.mockResolvedValueOnce({ unavailable: "unsupported" });
    const user = phone();
    await user.click(await screen.findByRole("button", { name: /Scan pages/ }));
    expect(await screen.findByText(/This phone can't run Google's scanner/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /Scan pages/ })).toBeNull();
  });

  it("lists saved scans with Finish and Delete", async () => {
    fake.list.mockResolvedValue([
      { id: "a", created: CREATED, pages: 3 },
      { id: "b", created: CREATED, pages: 1 },
    ]);
    phone();
    expect(await screen.findByRole("heading", { name: "Saved scans" })).toBeVisible();
    expect(screen.getByText(/^3 pages, /)).toBeVisible();
    expect(screen.getByText(`1 page, ${shortDay(CREATED)}`)).toBeVisible();
    expect(screen.getAllByRole("button", { name: "Finish" })).toHaveLength(2);
    expect(screen.getAllByRole("button", { name: "Delete" })).toHaveLength(2);
  });

  it("Finish reads a saved scan", async () => {
    fake.list.mockResolvedValue([{ id: "a", created: CREATED, pages: 3 }]);
    const importText = vi.fn(async () => new Promise<string>(() => {}));
    const user = phone({ importText });
    await user.click(await screen.findByRole("button", { name: "Finish" }));
    expect(importText).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "scan", scan: { id: "a", pages: 3 } }),
      expect.anything(),
      expect.anything(),
    );
  });

  it("a saved scan being added leaves the list, so it can't be deleted meanwhile", async () => {
    fake.list.mockResolvedValue([
      { id: "a", created: CREATED, pages: 3 },
      { id: "b", created: CREATED, pages: 1 },
    ]);
    const importText = vi.fn(async () => new Promise<string>(() => {}));
    const user = phone({ importText });
    await screen.findByText(/^3 pages, /);
    await user.click(screen.getAllByRole("button", { name: "Finish" })[0]!);
    await waitFor(() => expect(screen.queryByText(/^3 pages, /)).toBeNull());
    expect(screen.getByText(/^1 page, /)).toBeVisible();
    expect(screen.getAllByRole("button", { name: "Delete" })).toHaveLength(1);
  });

  it("Delete asks first, then removes the scan", async () => {
    fake.list.mockResolvedValue([{ id: "a", created: CREATED, pages: 3 }]);
    const user = phone();
    await user.click(await screen.findByRole("button", { name: "Delete" }));
    expect(fake.discard).not.toHaveBeenCalled();
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Its pages are removed from your phone.");
    fake.list.mockResolvedValue([]);
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    expect(fake.discard).toHaveBeenCalledWith("a");
    await waitFor(() => expect(screen.queryByRole("heading", { name: "Saved scans" })).toBeNull());
  });

  it("a scan restored after Android closed the app is listed", async () => {
    fake.list.mockResolvedValue([{ id: "r1", created: CREATED, pages: 3 }]);
    phone();
    expect(await screen.findByText(/^3 pages, /)).toBeVisible();
    expect(screen.getByRole("button", { name: "Finish" })).toBeEnabled();
  });

  it("a scan whose answer never comes back does not lock Scan pages", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      fake.scan.mockReturnValue(new Promise(() => {}));
      const user = phone();
      const button = await screen.findByRole("button", { name: /Scan pages/ });
      await user.click(button);
      expect(button).toBeDisabled();
      const lists = fake.list.mock.calls.length;
      Object.defineProperty(document, "visibilityState", { value: "visible", configurable: true });
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      await waitFor(() => expect(button).toBeEnabled());
      expect(fake.list.mock.calls.length).toBeGreaterThan(lists);
    } finally {
      vi.useRealTimers();
    }
  });

  const SAVED_SERVER = "Saved on your phone. Finish it here when your server can be reached.";
  const FINISH_NO_SERVER =
    "You can finish this scan when your phone is connected to your server or your computer.";
  const SAVED_COMPUTER =
    "Saved on your phone. Finish it here when your computer is on the same Wi-Fi, with Vuurtoren open.";

  it("a phone alone reaches both ways, and Back leads to Add text", async () => {
    const base = await createMockServices().syncStatus();
    const importText = vi.fn(async () => "never");
    const user = phone({
      syncStatus: async () => ({ ...base, place: null, paired: null, scan: true }),
      importText,
    });
    expect(
      await screen.findByText(
        "Your phone needs your computer or a server to read new texts. Stories, news and practice work without one.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("tab", { name: "Paste" })).toBeVisible();
    await user.click(screen.getByRole("tab", { name: "Paste" }));
    await user.type(screen.getByLabelText("Dutch text"), "Ik bel mijn zus op.");
    const add = screen.getByRole("button", { name: "Add text" });
    expect(add).toBeDisabled();
    expect(add).toHaveAccessibleDescription(/Your phone needs your computer or a server/);
    for (const way of [
      /Connect your computer With a pairing code, in Your devices\./,
      /Use your own server With a username and password, in Your devices\./,
    ]) {
      await user.click(screen.getByRole("link", { name: way }));
      expect(
        await screen.findByRole("heading", { name: "Connect with a pairing code" }),
      ).toBeVisible();
      await user.click(screen.getByRole("button", { name: /Your devices|Back/ }));
      expect(await screen.findByRole("heading", { name: "Add text" })).toBeVisible();
      expect(screen.getByLabelText("Dutch text")).toHaveValue("Ik bel mijn zus op.");
    }
    expect(importText).not.toHaveBeenCalled();
  });

  it("without a server: Scan pages works, the scan is saved, Finish waits", async () => {
    fake.scan.mockResolvedValue({ id: "s1", pages: 2 });
    const importText = vi.fn(async () => {
      throw new ScanKeptError(false);
    });
    const user = phone({
      syncStatus: async () => ({ ...(await createMockServices().syncStatus()), place: null }),
      importText,
    });
    const scan = await screen.findByRole("button", { name: /Scan pages/ });
    expect(scan).toBeEnabled();
    fake.list.mockResolvedValue([
      { id: "s1", created: CREATED, pages: 2, text: null, title: null },
    ]);
    await user.click(scan);
    expect(await screen.findByText(SAVED_SERVER)).toBeVisible();
    expect(screen.queryByText("This text could not be added.")).toBeNull();
    expect(await screen.findByRole("button", { name: "Finish" })).toBeDisabled();
    const saved = screen.getByRole("region", { name: "Saved scans" });
    expect(await within(saved).findByText(FINISH_NO_SERVER)).toBeVisible();
    expect(scan).toBeEnabled();
  });

  it("a phone paired with a computer: Scan pages works when the computer answers, saves a draft and says what is needed when it does not", async () => {
    fake.scan.mockResolvedValue({ id: "s1", pages: 2 });
    const paired = (ready: boolean, importText: AppServices["importText"]) =>
      phone({
        syncStatus: async () =>
          ({ place: { kind: "server", label: "Your computer", computer: true } }) as never,
        computerState: async () =>
          ready ? { ready: true } : { ready: false, message: COMPUTER_AWAY },
        importText,
      });

    const importText = vi.fn(async () => new Promise<string>(() => {}));
    let user = paired(true, importText);
    await user.click(await screen.findByRole("button", { name: /Scan pages/ }));
    await waitFor(() =>
      expect(importText).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "scan", scan: { id: "s1", pages: 2 } }),
        expect.anything(),
        expect.anything(),
      ),
    );
    cleanup();
    for (const j of textImports.list()) textImports.remove(j.id);

    user = paired(false, async () => {
      throw new ScanKeptError(true);
    });
    const scan = await screen.findByRole("button", { name: /Scan pages/ });
    await waitFor(() => expect(scan).toBeEnabled());
    fake.list.mockResolvedValue([
      { id: "s1", created: CREATED, pages: 2, text: null, title: null },
    ]);
    await user.click(scan);
    expect(await screen.findByText(SAVED_COMPUTER)).toBeVisible();
    expect(await screen.findByRole("button", { name: "Finish" })).toBeDisabled();
    // The line at the top of Add text says what the computer needs; Saved scans does not repeat it.
    expect(screen.getAllByText(COMPUTER_AWAY)).toHaveLength(1);
    const saved = screen.getByRole("region", { name: "Saved scans" });
    expect(within(saved).queryByRole("note")).toBeNull();
  });

  it("a server that can't be reached: Finish waits for it", async () => {
    reportDegraded("nlp", "The server that prepares texts is not answering.");
    try {
      fake.list.mockResolvedValue([
        { id: "s1", created: CREATED, pages: 2, text: null, title: null },
      ]);
      phone();
      expect(await screen.findByRole("button", { name: "Finish" })).toBeDisabled();
      const saved = screen.getByRole("region", { name: "Saved scans" });
      // One line for both ways of being away.
      expect(within(saved).getByText(FINISH_NO_SERVER)).toBeVisible();
      expect(within(saved).queryByText(/when your server can be reached/)).toBeNull();
    } finally {
      clearDegraded("nlp");
    }
  });

  it("a server that can't be reached: a submitted form sends nothing", async () => {
    const importText = vi.fn(async () => new Promise<string>(() => {}));
    const user = phone({ importText });
    await user.click(await screen.findByRole("tab", { name: "Paste" }));
    await user.type(screen.getByLabelText("Dutch text"), "Het huis is groot.");
    act(() => reportDegraded("nlp", "The server that prepares texts is not answering."));
    try {
      expect(screen.getByRole("button", { name: "Add text" })).toBeDisabled();
      // Enter in a field, or a submit from code: the form's own submit path.
      fireEvent.submit(screen.getByRole("button", { name: "Add text" }).closest("form")!);
      await act(async () => {});
      expect(importText).not.toHaveBeenCalled();
    } finally {
      clearDegraded("nlp");
    }
  });

  it("a server that can't be reached: Try again of a failed text waits for it", async () => {
    const importText = vi.fn(async () => {
      throw new Error("The server did not answer.");
    });
    const user = phone({ importText });
    await user.click(await screen.findByRole("tab", { name: "Paste" }));
    await user.type(screen.getByLabelText("Dutch text"), "Het huis is groot.");
    await user.click(screen.getByRole("button", { name: "Add text" }));
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(retry).toBeEnabled();
    act(() => reportDegraded("nlp", "The server that prepares texts is not answering."));
    try {
      expect(retry).toBeDisabled();
      fireEvent.click(retry);
      await act(async () => {});
      expect(importText).toHaveBeenCalledTimes(1);
    } finally {
      clearDegraded("nlp");
    }
    await waitFor(() => expect(retry).toBeEnabled());
  });

  it("a server that can't be reached while it still says it reads photos: Scan pages stays, Choose photo waits", async () => {
    // `/health` answered with ocr before the outage was reported.
    phone({ ocrAvailable: async () => true });
    expect(await screen.findByRole("button", { name: /Choose photo/ })).toBeVisible();
    act(() => reportDegraded("nlp", "The server that prepares texts is not answering."));
    try {
      await waitFor(() =>
        expect(screen.queryByRole("button", { name: /Choose photo/ })).toBeNull(),
      );
      expect(screen.getByRole("button", { name: /Scan pages/ })).toBeEnabled();
      expect(screen.getByRole("button", { name: "Add text" })).toBeDisabled();
    } finally {
      clearDegraded("nlp");
    }
  });

  it("a server that can't be reached, on a phone without the scanner: a chosen photo waits for it", async () => {
    fake.available.mockResolvedValue({ ok: false, reason: "no-play-services" });
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:photo");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const importText = vi.fn(async () => new Promise<string>(() => {}));
    const user = phone({ importText, ocrAvailable: async () => true });
    await user.upload(
      await screen.findByLabelText("Choose photo"),
      new File(["x"], "page.jpg", { type: "image/jpeg" }),
    );
    const add = screen.getByRole("button", { name: "Add text" });
    expect(add).toBeEnabled();
    act(() => reportDegraded("nlp", "The server that prepares texts is not answering."));
    try {
      expect(add).toBeDisabled();
      expect(
        screen.queryAllByRole("note").some((n) => n.textContent === NO_LANGUAGE_SERVER_SAID),
      ).toBe(true);
      fireEvent.submit(add.closest("form")!);
      await act(async () => {});
      expect(importText).not.toHaveBeenCalled();
    } finally {
      clearDegraded("nlp");
    }
  });

  it("a server back after a scan made away from it: Finish works again, without a restart", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    // The scan made away from the server reported it away.
    reportDegraded("nlp", "The server that prepares texts is not answering.");
    try {
      fake.list.mockResolvedValue([
        { id: "s1", created: CREATED, pages: 2, text: null, title: null },
      ]);
      let back = false;
      const languageHealth = vi.fn(async () => {
        // The live service ends the outage when the server answers (liveSettings.test.ts).
        if (!back) return { where: "server" as const, url: "u", error: "Failed to fetch" };
        clearDegraded("nlp");
        return { where: "server" as const, url: "u", health: { status: "ok", version: "1" } };
      });
      phone({ languageHealth });
      const finish = await screen.findByRole("button", { name: "Finish" });
      expect(finish).toBeDisabled();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(finish).toBeDisabled();
      // The cable is back in.
      back = true;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      await waitFor(() => expect(finish).toBeEnabled());
    } finally {
      clearDegraded("nlp");
      vi.useRealTimers();
    }
  });

  /**
   * The phone's own live paths for adding a scan and asking the server's health, against a
   * fake server: `up` answers `/health` and keeps `/ocr/page` waiting until Cancel stops it,
   * `down` gets no answer at all (away from home).
   */
  async function liveServer(mode: "up" | "down") {
    const server = { mode };
    const fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
      if (server.mode === "down") return Promise.reject(new TypeError("Failed to fetch"));
      if (String(input).endsWith("/health"))
        return Promise.resolve(
          new Response(
            JSON.stringify({ status: "ok", version: "1", ocr: true, scanEngine: true }),
            {
              headers: { "content-type": "application/json" },
            },
          ),
        );
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
      });
    }) as typeof globalThis.fetch;
    const config = createLiveSettings({
      repo: { setting: async () => ({ nlpUrl: "http://nlp.test" }) } as never,
      platform: { fetch, storage: { getItem: () => null, setItem: () => undefined } as never },
      changed: () => undefined,
      noOwnLanguageServer: true,
    });
    const repo = await createRepository(await createNodeDriver());
    const texts = createLiveTexts({
      deviceKind: () => "android",
      repo,
      settings: config.settings,
      nlp: config.nlp,
      learner: createLearnerCache(repo, async () => "nl" as const),
      dictionary: {} as never,
      autoCover: async () => undefined,
      pageScanner: () => fake as never,
    });
    fake.read.mockImplementation(async (_id: string, n: number) => ({
      n,
      width: 10,
      height: 14,
      words: [],
    }));
    fake.photo.mockImplementation(async () => ({
      src: "data:image/jpeg;base64,AA",
      width: 10,
      height: 14,
    }));
    return {
      server,
      services: {
        importText: texts.services.importText,
        languageHealth: config.services.languageHealth,
        ocrAvailable: config.services.ocrAvailable,
        scanNote: config.services.scanNote,
      } satisfies Partial<AppServices>,
    };
  }

  describe("through the live paths", () => {
    beforeEach(() => resetDegraded());
    afterEach(() => resetDegraded());

    it("Cancel while a page is read keeps Add text", async () => {
      fake.scan.mockResolvedValue({ id: "s1", pages: 2 });
      const live = await liveServer("up");
      const user = phone(live.services);
      await user.click(await screen.findByRole("button", { name: /Scan pages/ }));
      expect(await screen.findByText("Reading page 1 of 2…")).toBeVisible();
      await user.click(screen.getByRole("button", { name: /^Cancel/ }));
      await waitFor(() => expect(screen.queryByText("Reading page 1 of 2…")).toBeNull());
      expect(degradedEntries()).toEqual([]);
      await user.click(screen.getAllByRole("link", { name: "Library" })[0]!);
      expect(await screen.findByRole("link", { name: "Add text" })).toBeVisible();
    });

    /** The line under Add text that says the tab needs the server, if it stands there. */
    const needsServer = () =>
      screen.queryAllByRole("note").find((n) => n.textContent === NO_LANGUAGE_SERVER_SAID) ?? null;

    it("a scan made away from the server is saved, and Add text stays in Library", async () => {
      fake.scan.mockResolvedValue({ id: "s1", pages: 2 });
      const live = await liveServer("down");
      const user = phone(live.services);
      fake.list.mockResolvedValue([
        { id: "s1", created: CREATED, pages: 2, text: null, title: null },
      ]);
      await user.click(await screen.findByRole("button", { name: /Scan pages/ }));
      expect(await screen.findByText(SAVED_SERVER)).toBeVisible();
      await user.click(screen.getAllByRole("link", { name: "Library" })[0]!);
      await screen.findByRole("heading", { name: "Library" });
      await user.click(await screen.findByRole("link", { name: "Add text" }));
      expect(await screen.findByRole("heading", { name: "Add text" })).toBeVisible();
    });

    it("away from the server: Scan pages saves a draft, Choose photo waits, the other tabs say they need the server", async () => {
      fake.scan.mockResolvedValue({ id: "s1", pages: 2 });
      const live = await liveServer("down");
      const user = phone(live.services);
      await user.click(await screen.findByRole("button", { name: /Scan pages/ }));
      expect(await screen.findByText(SAVED_SERVER)).toBeVisible();
      expect(screen.queryByRole("button", { name: /Choose photo/ })).toBeNull();
      expect(needsServer()).toBeNull();
      for (const name of ["Paste", "Link", "PDF"]) {
        await user.click(screen.getByRole("tab", { name }));
        await waitFor(() => expect(needsServer()).not.toBeNull());
        expect(screen.getByRole("button", { name: "Add text" })).toBeDisabled();
        expect(screen.queryByText(/can't read scanned pages/)).toBeNull();
      }
    });

    it("opened away from the server: the other tabs say they need the server before anything is sent", async () => {
      const live = await liveServer("down");
      const importText = vi.fn(live.services.importText);
      const user = phone({ ...live.services, importText });
      await user.click(await screen.findByRole("tab", { name: "Paste" }));
      await waitFor(() => expect(needsServer()).not.toBeNull());
      expect(screen.getByRole("button", { name: "Add text" })).toBeDisabled();
      expect(importText).not.toHaveBeenCalled();
    });

    it("opened again after the server went away: the other tabs say so at once", async () => {
      const live = await liveServer("up");
      const user = phone(live.services);
      expect(await screen.findByRole("button", { name: /Choose photo/ })).toBeVisible();
      live.server.mode = "down";
      await user.click(screen.getAllByRole("link", { name: "Library" })[0]!);
      await user.click(await screen.findByRole("link", { name: "Add text" }));
      await user.click(await screen.findByRole("tab", { name: "Paste" }));
      await waitFor(() => expect(needsServer()).not.toBeNull());
    });

    it("the server answers again: Choose photo, Finish and the other tabs are back, without a restart", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        fake.list.mockResolvedValue([
          { id: "s1", created: CREATED, pages: 2, text: null, title: null },
        ]);
        const live = await liveServer("down");
        const user = phone(live.services);
        const finish = await screen.findByRole("button", { name: "Finish" });
        await waitFor(() => expect(degradedEntries()).not.toEqual([]));
        expect(finish).toBeDisabled();
        expect(screen.queryByRole("button", { name: /Choose photo/ })).toBeNull();
        live.server.mode = "up";
        await act(async () => {
          await vi.advanceTimersByTimeAsync(30_000);
        });
        await waitFor(() => expect(finish).toBeEnabled());
        expect(await screen.findByRole("button", { name: /Choose photo/ })).toBeVisible();
        await user.click(screen.getByRole("tab", { name: "Paste" }));
        expect(needsServer()).toBeNull();
        await user.type(screen.getByLabelText("Dutch text"), "Het huis is groot.");
        expect(screen.getByRole("button", { name: "Add text" })).toBeEnabled();
      } finally {
        vi.useRealTimers();
      }
    });

    it("the saved scan's Finish works once the server answers, on the same page", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        fake.scan.mockResolvedValue({ id: "s1", pages: 2 });
        const live = await liveServer("down");
        const user = phone(live.services);
        fake.list.mockResolvedValue([
          { id: "s1", created: CREATED, pages: 2, text: null, title: null },
        ]);
        await user.click(await screen.findByRole("button", { name: /Scan pages/ }));
        expect(await screen.findByText(SAVED_SERVER)).toBeVisible();
        const finish = await screen.findByRole("button", { name: "Finish" });
        expect(finish).toBeDisabled();
        live.server.mode = "up";
        await act(async () => {
          await vi.advanceTimersByTimeAsync(30_000);
        });
        await waitFor(() => expect(finish).toBeEnabled());
        expect(finish).toBeInTheDocument();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  it("Finish with checked text skips the check screen", async () => {
    fake.list.mockResolvedValue([
      { id: "a", created: CREATED, pages: 3, text: "Het huis is groot.", title: "Het huis" },
    ]);
    const importText = vi.fn(async () => new Promise<string>(() => {}));
    const user = phone({ importText });
    await user.click(await screen.findByRole("button", { name: "Finish" }));
    expect(importText).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "scan",
        scan: { id: "a", pages: 3 },
        text: "Het huis is groot.",
        textTitle: "Het huis",
      }),
      expect.anything(),
      expect.anything(),
    );
  });
});

describe("Add text on a phone paired with its computer", () => {
  function pairedPhone(reachable: boolean) {
    const real = currentDevice();
    vi.mocked(currentDevice).mockReturnValue({ ...real, kind: "android" });
    setup("/import", {
      syncStatus: async () =>
        ({ place: { kind: "server", label: "Your computer", computer: true } }) as never,
      computerState: async () =>
        reachable ? { ready: true } : { ready: false, message: COMPUTER_AWAY },
    });
  }

  it("a phone paired with its computer: the line says what is needed when the computer does not answer", async () => {
    pairedPhone(false);
    expect(await screen.findByText(COMPUTER_AWAY)).toBeVisible();
    expect(screen.getByRole("button", { name: "Add text" })).toBeVisible();
  });

  it("a phone paired with its computer: no line when the computer answers", async () => {
    pairedPhone(true);
    expect(await screen.findByRole("button", { name: "Add text" })).toBeVisible();
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByText(COMPUTER_AWAY)).toBeNull();
  });
});

describe("when Add text is off", () => {
  const button = () => screen.getByRole("button", { name: "Add text" });

  it("is off with nothing typed or chosen, on each tab, and on with something", async () => {
    const user = setup("/import");
    await screen.findByLabelText("Dutch text");
    expect(button()).toBeDisabled();
    await user.type(screen.getByLabelText("Dutch text"), "Ik bel mijn zus op.");
    expect(button()).toBeEnabled();
    for (const tab of ["Link", "PDF", "Photo"]) {
      await user.click(screen.getByRole("tab", { name: tab }));
      expect(button()).toBeDisabled();
    }
  });

  it("each tab says why Add text is off, and the line goes when it is on", async () => {
    const user = setup("/import");
    const why = async (line: string | null) => {
      if (line === null) return expect(button()).not.toHaveAttribute("aria-describedby");
      expect(screen.getByText(line)).toBeVisible();
      expect(button()).toHaveAccessibleDescription(line);
    };
    await screen.findByLabelText("Dutch text");
    await why("Paste or type a text first.");
    await user.type(screen.getByLabelText("Dutch text"), "Ik bel mijn zus op.");
    expect(screen.queryByText("Paste or type a text first.")).toBeNull();
    await why(null);
    await user.click(screen.getByRole("tab", { name: "Link" }));
    await why("Paste a link first.");
    await user.click(screen.getByRole("tab", { name: "PDF" }));
    await why("Choose a PDF first.");
    await user.upload(
      screen.getByLabelText("Choose a PDF or drop it here"),
      new File(["%PDF"], "les.pdf", { type: "application/pdf" }),
    );
    await why(null);
    await user.click(screen.getByRole("tab", { name: "Photo" }));
    await why("Choose a photo first.");
  });

  it("the title typed on one tab is there on the next", async () => {
    const importText = vi.fn(async () => new Promise<string>(() => {}));
    const user = setup("/import", { importText });
    await user.type(await screen.findByLabelText("Title (optional)"), "Les 4");
    for (const tab of ["Link", "PDF", "Photo", "Paste"]) {
      await user.click(screen.getByRole("tab", { name: tab }));
      expect(screen.getByLabelText("Title (optional)")).toHaveValue("Les 4");
    }
    // Last on the tab, and it goes with a link too.
    await user.click(screen.getByRole("tab", { name: "Link" }));
    const address = screen.getByLabelText("Web address");
    expect(
      address.compareDocumentPosition(screen.getByLabelText("Title (optional)")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await user.type(address, "https://example.com/a");
    await user.click(button());
    expect(importText).toHaveBeenCalledWith(
      { kind: "url", url: "https://example.com/a", title: "Les 4" },
      expect.anything(),
      expect.anything(),
    );
  });
});
