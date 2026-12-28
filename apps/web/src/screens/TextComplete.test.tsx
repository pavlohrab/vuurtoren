import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { cleanup, render, screen, within } from "@testing-library/react";
import { ComputerFrameContext, ToastProvider } from "@app/ui";
import { describe, expect, it, vi } from "vitest";
import { ServicesProvider } from "../services/context.js";
import { createMockServices } from "../services/mock.js";
import type { AppServices, TextListItem, TextWordItem } from "../services/types.js";
import { TextComplete } from "./TextComplete.js";
import { play } from "../practice/feel.js";

vi.mock("../practice/feel.js", async (actual) => ({ ...(await actual()), play: vi.fn() }));

function row(key: string, status: string) {
  return { key, lemma: key, entry: { anki: { status } } } as unknown as TextWordItem;
}

const item = (over: Partial<TextListItem>): TextListItem => ({
  id: "t1",
  title: "Een brief",
  lang: "nl",
  sourceKind: "paste",
  createdAt: 0,
  wordCount: 120,
  analyzed: true,
  lastSegment: 4,
  coverage: 0.9,
  newTypes: 3,
  pages: 4,
  ...over,
});

function show(
  statuses = ["absent", "absent", "present"],
  listTexts?: AppServices["listTexts"],
  cached?: TextListItem[],
  client = new QueryClient(),
  {
    end = { knows90: false, levelLine: false },
    counts = false,
    countedAtOpen = false,
    share = 100,
    tapped = [] as string[],
    seen = vi.fn(async () => {}),
    below = [] as string[],
    computer = false,
  } = {},
) {
  const services = {
    ...createMockServices({ latencyMs: 0 }),
    textWords: async () =>
      statuses.map((st, i) => ({
        ...row(`w${i}`, st),
        ...(below.includes(`w${i}`) ? { belowLevel: true as const } : {}),
      })),
    storyEnd: async () => end,
    storyEndSeen: seen,
    todayCounts: async () => ({ counts, answers: 0, size: 10 }),
    ...(listTexts ? { listTexts } : {}),
  };
  const Page = () => (
    <TextComplete
      textId="t1"
      title="Een brief"
      lang="nl"
      sourceRef={undefined}
      share={share}
      tapped={tapped}
      countedAtOpen={Promise.resolve(countedAtOpen)}
      onReadAgain={() => {}}
    />
  );
  // A list from before the finish, as the library leaves it in the cache.
  if (cached) client.setQueryData(["texts"], cached);
  const router = createRouter({
    routeTree: createRootRoute({ component: Page }),
    history: createMemoryHistory(),
  });
  const { container } = render(
    <ServicesProvider services={services}>
      <QueryClientProvider client={client}>
        <ToastProvider>
          <ComputerFrameContext.Provider value={computer}>
            <RouterProvider router={router} />
          </ComputerFrameContext.Provider>
        </ToastProvider>
      </QueryClientProvider>
    </ServicesProvider>,
  );
  return container;
}

describe("TextComplete", () => {
  it("says in one row how many words are still to sort, a link to the words of this text", async () => {
    show();
    const link = await screen.findByRole("link", { name: /2 words still to sort/ });
    expect(link).toHaveAttribute("href", "/read/t1/words");
    expect(link).toHaveTextContent("2 words still to sort");
    expect(screen.queryByText("New words")).toBeNull();
    expect(screen.queryByText("Words from this text")).toBeNull();
  });

  it("has no NEXT, WORDS or PRACTICE labels", async () => {
    const c = show();
    await screen.findByRole("link", { name: /still to sort/ });
    expect(c.querySelectorAll(".k-overline")).toHaveLength(0);
  });

  it("has Read next as its only filled button when there is nothing to practice", async () => {
    const c = show([]);
    const next = await screen.findByRole("button", { name: "Read next" });
    const filled = c.querySelectorAll(".k-btn--primary");
    expect(filled).toHaveLength(1);
    expect(filled[0]).toBe(next);
  });

  it("with more words than one lesson holds it says the lesson's number", async () => {
    show(Array.from({ length: 94 }, () => "absent"));
    expect(await screen.findByRole("link", { name: "Practice 10 of these words" })).toBeVisible();
    expect(screen.queryByRole("link", { name: /these 94 words/ })).toBeNull();
  });

  it("nothing tapped: Read next is the filled button; words tapped: their practice is", async () => {
    const c = show();
    const next = await screen.findByRole("button", { name: "Read next" });
    expect(await screen.findByRole("link", { name: "Practice these 3 words" })).toHaveClass(
      "k-btn--secondary",
    );
    expect([...c.querySelectorAll(".k-btn--primary")]).toEqual([next]);
    cleanup();
    const d = show(undefined, undefined, undefined, undefined, { tapped: ["w0", "w1"] });
    const practice = await screen.findByRole("link", { name: "Practice these 2 words" });
    await screen.findByRole("button", { name: "Read next" });
    expect([...d.querySelectorAll(".k-btn--primary")]).toEqual([practice]);
  });

  it("says that all are sorted when every word is chosen, with the same link", async () => {
    show(["present", "present"]);
    const link = await screen.findByRole("link", { name: "All new words are sorted." });
    expect(link).toHaveAttribute("href", "/read/t1/words");
  });

  it("says that you finished when the text is finished", async () => {
    show(undefined, async () => [item({ finishedAt: 1, seenShare: 0.95, rangesRecorded: true })]);
    expect(await screen.findByText("You finished the text.")).toBeVisible();
    expect(screen.queryByText(/You reached the end/)).toBeNull();
  });

  it("says the skipped pages are still unread when the end was reached without reading", async () => {
    show(undefined, async () => [item({ seenShare: 0.2, rangesRecorded: true })]);
    expect(
      await screen.findByText("You reached the end. Some parts of the text are still unread."),
    ).toBeVisible();
    expect(screen.queryByText(/You finished the text/)).toBeNull();
  });

  it("says neither while the text list loads", async () => {
    show(undefined, () => new Promise(() => {}));
    await screen.findByRole("link", { name: /still to sort/ });
    expect(screen.queryByText(/You finished the text/)).toBeNull();
    expect(screen.queryByText(/You reached the end/)).toBeNull();
  });

  it("waits for the list after the finish, not the one cached before it", async () => {
    let done!: () => void;
    const fresh = new Promise<void>((r) => (done = r));
    show(undefined, async () => {
      await fresh;
      return [item({ finishedAt: 1, seenShare: 0.95, rangesRecorded: true })];
    }, [item({ seenShare: 0.5, rangesRecorded: true })]);
    await screen.findByRole("link", { name: /still to sort/ });
    expect(screen.queryByText(/You reached the end/)).toBeNull();
    done();
    expect(await screen.findByText("You finished the text.")).toBeVisible();
  });

  it("asks for the list again even while the app still counts the cached one as fresh", async () => {
    // The app's own client keeps a list fresh for 30 s (App.tsx).
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
    show(
      undefined,
      async () => [item({ finishedAt: 1, seenShare: 0.95, rangesRecorded: true })],
      [item({ seenShare: 0.5, rangesRecorded: true })],
      client,
    );
    expect(await screen.findByText("You finished the text.")).toBeVisible();
  });
});

const finishedList: AppServices["listTexts"] = async () => [
  item({ finishedAt: 1, seenShare: 0.95, rangesRecorded: true }),
];
const at = (opts: Parameters<typeof show>[4], listTexts = finishedList, statuses?: string[]) =>
  show(statuses, listTexts, undefined, new QueryClient(), opts);

describe("TextComplete, the end of a text", () => {
  it("89% says that you finished", async () => {
    at({ share: 89 });
    expect(await screen.findByText("You finished the text.")).toBeVisible();
    expect(screen.queryByText(/You knew/)).toBeNull();
  });

  it("says the share of known words from 90%", async () => {
    at({ share: 94, end: { knows90: true, levelLine: false } });
    expect(await screen.findByText("You knew 94% of the words in this text.")).toBeVisible();
  });

  it("unread parts say no share", async () => {
    at({ share: 94, end: { knows90: true, levelLine: false } }, async () => [
      item({ seenShare: 0.2, rangesRecorded: true }),
    ]);
    await screen.findByText(/Some parts of the text are still unread/);
    expect(screen.queryByText(/%/)).toBeNull();
  });

  it("today counts only when this text made it count", async () => {
    at({ countedAtOpen: false, counts: true });
    expect(await screen.findByText("You finished a text, so today counts.")).toBeVisible();
    cleanup();
    at({ countedAtOpen: true, counts: true });
    await screen.findByText("You finished the text.");
    await screen.findByRole("link", { name: /still to sort/ });
    expect(screen.queryByText(/today counts/)).toBeNull();
  });

  it("an end reached without reading says nothing about today", async () => {
    at({ countedAtOpen: false, counts: true }, async () => [
      item({ seenShare: 0.2, rangesRecorded: true }),
    ]);
    await screen.findByText(/Some parts of the text are still unread/);
    await screen.findByRole("link", { name: /still to sort/ });
    expect(screen.queryByText(/today counts/)).toBeNull();
  });

  it("a day that the reading of this visit made count still gets the line of a finished text", async () => {
    // 500 words read while the text was open: it did not count when the text opened.
    at({ countedAtOpen: false, counts: true });
    expect(await screen.findByText("You finished a text, so today counts.")).toBeVisible();
  });

  it("the line about Check your level shows once", async () => {
    const seen = vi.fn(async () => {});
    at({ seen, end: { knows90: false, levelLine: true } });
    expect(
      await screen.findByText(/Say which common words you know already, one by one/),
    ).toBeVisible();
    const level = screen.getByRole("link", { name: "Check your level" });
    expect(level).toBeVisible();
    // The cards' own address, not the old one that leads on to it.
    // Check your level, so the page it opens says so.
    expect(level).toHaveAttribute("href", expect.stringMatching(/^\/words\/sort\?check=/));
    expect(seen).toHaveBeenCalledTimes(1);
    cleanup();
    seen.mockClear();
    at({ seen });
    await screen.findByText("You finished the text.");
    expect(screen.queryByText(/Mark the words/)).toBeNull();
    expect(seen).not.toHaveBeenCalled();
  });

  it("one filled button", async () => {
    const c = at({ tapped: ["toren", "kroeg"] });
    const practice = await screen.findByRole("link", { name: "Practice these 2 words" });
    await screen.findByRole("button", { name: "Read next" });
    expect([...c.querySelectorAll(".k-btn--primary")]).toEqual([practice]);
    expect(screen.getByText("toren")).toBeVisible();
    expect(practice.getAttribute("href")).toContain("words=toren%2Ckroeg");
  });

  it("no tapped words: the text's new words", async () => {
    const c = at({});
    const practice = await screen.findByRole("link", { name: "Practice these 3 words" });
    expect(practice.getAttribute("href")).toContain("words=w0%2Cw1%2Cw2");
    expect(practice).toHaveClass("k-btn--secondary");
    expect(c.querySelector(".page-end-chips")).toBeNull();
  });

  it("one tapped word: it is the word to practice", async () => {
    const c = at({ tapped: ["toren"] });
    const practice = await screen.findByRole("link", { name: "Practice this word" });
    expect(practice.getAttribute("href")).toContain("words=toren&");
    expect(practice).toHaveClass("k-btn--primary");
    expect(c.querySelector(".page-end-chips")).toHaveTextContent("toren");
  });

  it("nothing tapped: words below the level are not among them, nor in the number", async () => {
    const below = ["w0", "w2"];
    const many = Array.from({ length: 11 }, () => "absent");
    at({ below }, finishedList, many);
    const practice = await screen.findByRole("link", { name: "Practice these 9 words" });
    expect(practice.getAttribute("href")).toContain("words=w1%2Cw3%2Cw4");
    cleanup();
    at({ below, tapped: ["w0", "w1"] }, finishedList, many);
    const tapped = await screen.findByRole("link", { name: "Practice these 2 words" });
    expect(tapped.getAttribute("href")).toContain("words=w0%2Cw1");
  });

  it("only words below the level: nothing to practice", async () => {
    at({ below: ["w0"] }, finishedList, ["absent"]);
    await screen.findByRole("link", { name: /still to sort/ });
    expect(screen.queryByRole("link", { name: /^Practice/ })).toBeNull();
  });

  it("one word to practice is this word", async () => {
    at({}, finishedList, ["absent"]);
    expect(await screen.findByRole("link", { name: "Practice this word" })).toBeVisible();
  });

  it("the page has the title as its h1", async () => {
    at({});
    const h1 = await screen.findByRole("heading", { level: 1, name: "Een brief" });
    expect(h1).toHaveFocus();
    expect(screen.getByRole("link", { name: "Library" })).toHaveTextContent("‹ Library");
  });

  it("the next text's facts have a comma", async () => {
    const c = at({});
    await screen.findByRole("button", { name: "Read next" });
    expect(c.querySelector(".text-done-nextmeta")!.textContent).toMatch(/^about \w\d, /);
    expect(c.textContent).not.toContain("·");
  });
});

describe("TextComplete on a computer", () => {
  it("stands on the sheet with the way back, and keeps all it has", async () => {
    show(undefined, undefined, undefined, undefined, { computer: true, tapped: ["koe", "gras"] });
    const title = await screen.findByRole("heading", { level: 1, name: "Een brief" });
    expect(title.closest(".page > .k-psheet")).not.toBeNull();
    expect(title).toHaveFocus();
    expect(within(title).getByText("Een brief")).toHaveAttribute("lang", "nl");
    expect(document.querySelector(".rbar")).toBeNull();
    const sheet = document.querySelector<HTMLElement>(".k-psheet")!;
    expect(within(sheet).getByRole("link", { name: "Library" })).toBeVisible();
    expect(await screen.findByRole("link", { name: /still to sort/ })).toBeVisible();
    expect(screen.getByRole("link", { name: /Practice/ })).toBeVisible();
    expect(screen.getByRole("button", { name: "Read it again" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Back to Library" })).toBeVisible();
  });
});

describe("TextComplete, the chime", () => {
  it("plays once", async () => {
    vi.mocked(play).mockClear();
    show();
    await screen.findByRole("link", { name: /still to sort/ });
    expect(play).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalledWith("done");
  });
});

describe("TextComplete, the next story's cover", () => {
  it("is its drawing", async () => {
    const c = show();
    await screen.findByRole("button", { name: "Read next" });
    const cover = c.querySelector(".text-done-cover")!;
    expect(cover.querySelector(".lib-cover-artwork")).not.toBeNull();
    expect(cover.querySelector("img")).toBeNull();
  });
});
