import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import { ToastProvider } from "@app/ui";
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
) {
  const services = {
    ...createMockServices({ latencyMs: 0 }),
    textWords: async () => statuses.map((st, i) => row(`w${i}`, st)),
    ...(listTexts ? { listTexts } : {}),
  };
  const Page = () => (
    <TextComplete textId="t1" title="Een brief" wordCount={120} onReadAgain={() => {}} />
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
          <RouterProvider router={router} />
        </ToastProvider>
      </QueryClientProvider>
    </ServicesProvider>,
  );
  return container;
}

describe("TextComplete", () => {
  it("says Still to sort, with the number as a link to the words of this text", async () => {
    show();
    const link = await screen.findByRole("link", { name: /2 words still to sort/ });
    expect(link).toHaveAttribute("href", "/read/t1/words");
    expect(screen.getByText("Still to sort")).toBeVisible();
    expect(screen.queryByText("Still to decide")).toBeNull();
    expect(screen.queryByText("Words from this text")).toBeNull();
  });

  it("has no NEXT, WORDS or PRACTICE labels", async () => {
    const c = show();
    await screen.findByText("Still to sort");
    expect(c.querySelectorAll(".k-overline")).toHaveLength(0);
  });

  it("has Read next as its only filled button", async () => {
    const c = show();
    const next = await screen.findByRole("button", { name: "Read next" });
    const filled = c.querySelectorAll(".k-btn--primary");
    expect(filled).toHaveLength(1);
    expect(filled[0]).toBe(next);
  });

  it("shows 0 as the link when every word is chosen", async () => {
    show(["present", "present"]);
    const link = await screen.findByRole("link", { name: /0 words still to sort/ });
    expect(link).toHaveTextContent("0");
    expect(link).toHaveAttribute("href", "/read/t1/words");
  });

  it("says all the words were read when the text is finished", async () => {
    show(undefined, async () => [item({ finishedAt: 1, seenShare: 0.95, rangesRecorded: true })]);
    expect(await screen.findByText("You read all 120 words.")).toBeVisible();
    expect(screen.queryByText(/You reached the end/)).toBeNull();
  });

  it("says the skipped pages are still unread when the end was reached without reading", async () => {
    show(undefined, async () => [item({ seenShare: 0.2, rangesRecorded: true })]);
    expect(
      await screen.findByText("You reached the end. Some parts of the text are still unread."),
    ).toBeVisible();
    expect(screen.queryByText(/You read all/)).toBeNull();
  });

  it("says neither while the text list loads", async () => {
    show(undefined, () => new Promise(() => {}));
    await screen.findByText("Still to sort");
    expect(screen.queryByText(/You read all/)).toBeNull();
    expect(screen.queryByText(/You reached the end/)).toBeNull();
  });

  it("waits for the list after the finish, not the one cached before it", async () => {
    let done!: () => void;
    const fresh = new Promise<void>((r) => (done = r));
    show(undefined, async () => {
      await fresh;
      return [item({ finishedAt: 1, seenShare: 0.95, rangesRecorded: true })];
    }, [item({ seenShare: 0.5, rangesRecorded: true })]);
    await screen.findByText("Still to sort");
    expect(screen.queryByText(/You reached the end/)).toBeNull();
    done();
    expect(await screen.findByText("You read all 120 words.")).toBeVisible();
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
    expect(await screen.findByText("You read all 120 words.")).toBeVisible();
  });
});

describe("TextComplete, the chime", () => {
  it("plays once", async () => {
    vi.mocked(play).mockClear();
    show();
    await screen.findByText("Still to sort");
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
