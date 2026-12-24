import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import { START_LEVEL_KEY, loadStories, setProfileStart } from "../../services/stories.js";
import type { AppServices } from "../../services/types.js";

function show(patch: (s: AppServices) => void = () => {}) {
  const services = createMockServices({ latencyMs: 0 });
  patch(services);
  const history = createMemoryHistory({ initialEntries: ["/library"] });
  render(<App services={services} history={history} />);
  return { services, history };
}

/** The shelf with every story at one new-learner coverage, so the level is A1. */
const beginner = (s: AppServices) => {
  const shelf = s.storyShelf.bind(s);
  s.storyShelf = async () => (await shelf()).map((c) => ({ ...c, coverage: 0.1, stretch: true }));
};

const stories = () => screen.findByRole("region", { name: "Stories for you" });
const klaas = async () => within(await stories()).findByRole("button", { name: /Klaas Vaak/ });

describe("Stories for you", () => {
  beforeAll(() => Promise.all([import("../Library.js"), loadStories()]), 30_000);

  it("says Start here on A1", async () => {
    show(beginner);
    await klaas();
    expect((await stories()).textContent).toContain("Start here");
  });

  it("keeps a story's summary as its tooltip", async () => {
    show();
    expect((await klaas()).getAttribute("title")).toMatch(/\w/);
  });

  it("is not there when the stories cannot be loaded", async () => {
    show((s) => {
      s.storyShelf = async () => {
        throw new Error("no stories");
      };
    });
    await screen.findByRole("heading", { name: "Your texts" });
    await waitFor(() =>
      expect(screen.queryByRole("heading", { name: "Stories for you" })).toBeNull(),
    );
  });
});

describe("Stories for you, while they load", () => {
  beforeAll(() => import("../Library.js"), 30_000);

  it("holds the room of the covers, their lines, the fold and Add text", async () => {
    show((s) => {
      s.storyShelf = () => new Promise(() => {});
    });
    const shelf = await stories();
    const covers = shelf.querySelectorAll<HTMLElement>(".stories-skeleton");
    expect(covers).toHaveLength(3);
    // Skeleton's own 16 px would win over the cover's shape.
    for (const c of covers) expect(c.style.height).toBe("auto");
    expect(shelf.querySelectorAll(".lib-item-meta")).toHaveLength(3);
    expect(shelf.querySelector(".lib-fold")).not.toBeNull();
  });

  it("keeps the room of Add text until the texts are read", async () => {
    show((s) => {
      s.listTexts = () => new Promise(() => {});
    });
    await screen.findByRole("heading", { name: "Your texts" });
    const add = document.querySelector<HTMLElement>('a[href="/import"]')!;
    expect(add.style.visibility).toBe("hidden");
  });
});

describe("Stories for you, the new look", () => {
  beforeAll(() => Promise.all([import("../Library.js"), loadStories()]), 30_000);

  it("the level is said once, in bold, with the count at the right", async () => {
    show(beginner);
    await klaas();
    const shelf = await stories();
    const head = shelf.querySelector(".stories-level")!;
    expect(head.querySelector("b")!.textContent).toBe("A1");
    expect(head.textContent).toBe("A1, Start here 10 stories");
    expect(within(shelf).queryByText(/about A1/)).toBeNull();
    expect(shelf.textContent).not.toContain("·");
  });

  it("says Start here on A1 only", async () => {
    localStorage.setItem(START_LEVEL_KEY, "A2");
    show(beginner);
    await klaas().catch(() => {});
    const shelf = await stories();
    await waitFor(() => expect(shelf.querySelector(".stories-level")).not.toBeNull());
    expect(shelf.querySelector(".stories-level")!.textContent).toBe("A2 10 stories");
    localStorage.removeItem(START_LEVEL_KEY);
  });

  it("a level that changes is there at once, on a page that is open", async () => {
    show(beginner);
    await klaas();
    const level = () => document.querySelector(".stories-level b")!.textContent;
    expect(level()).toBe("A1");
    act(() => setProfileStart("B1"));
    expect(level()).toBe("B1");
    act(() => setProfileStart(null));
    expect(level()).toBe("A1");
  });

  it("two fast taps open one text", async () => {
    let open!: ReturnType<typeof vi.fn<AppServices["openStory"]>>;
    show((s) => {
      open = vi.fn<AppServices["openStory"]>(() => new Promise<string>(() => {}));
      s.openStory = open;
    });
    const story = await klaas();
    // Both taps land before the page is drawn again.
    act(() => {
      story.click();
      story.click();
    });
    await waitFor(() => expect(open).toHaveBeenCalled());
    expect(open).toHaveBeenCalledTimes(1);
  });

  it("says under a story how long it takes, and what is left of an opened one", async () => {
    const { services } = show((s) => {
      const list = s.listTexts.bind(s);
      const finished = s.finishedTexts.bind(s);
      const shelf = s.storyShelf.bind(s);
      // One story read to the middle, one finished, one opened and not begun.
      s.storyShelf = async () => {
        const at: Record<string, string> = {
          "klaas-vaak": "t-mid",
          "sint-maarten": "t-done",
          "de-kat-van-iedereen": "t-new",
        };
        return (await shelf()).map((c) => ({
          ...c,
          coverage: 0.1,
          stretch: true,
          textId: at[c.slug] ?? null,
        }));
      };
      s.listTexts = async () => [
        ...(await list()),
        ...["t-mid", "t-done", "t-new"].map((id) => ({
          id,
          title: `Story ${id}`,
          lang: "nl",
          sourceKind: "paste" as const,
          createdAt: 0,
          wordCount: 600,
          analyzed: true,
          lastSegment: id === "t-mid" ? 1 : 0,
          coverage: 0.5,
          newTypes: 0,
          pages: id === "t-new" ? null : 2,
        })),
      ];
      s.finishedTexts = async () => [
        ...(await finished()),
        { textId: "t-done", title: "Story t-done", at: 1 } as never,
      ];
    });
    expect(services).toBeDefined();
    const shelf = await stories();
    const item = async (name: RegExp) =>
      (await within(shelf).findByRole("button", { name })).closest("li")!;
    const line = (li: Element) => li.querySelector(".lib-item-meta")!.textContent;
    await waitFor(async () =>
      expect(line(await item(/Klaas Vaak/))).toMatch(/^\d+ minutes? left$/),
    );
    await waitFor(async () => expect(line(await item(/Sint Maarten/))).toBe("Finished"));
    expect(line(await item(/De kat van iedereen/))).toBe("In your texts");
    expect(await item(/De kat van iedereen, In your texts/)).toBeDefined();
    expect(line(await item(/De kaasmarkt/))).toMatch(/^\d+ minutes?$/);
    // The drawn covers of the app, and the band on the finished one.
    const done = await item(/Sint Maarten/);
    expect(done.querySelector(".lib-cover-artwork")).not.toBeNull();
    expect(done.querySelector("img")).toBeNull();
    expect(done.querySelector(".k-cover-band")).not.toBeNull();
  });
});

describe("Stories for you, a chosen cover", () => {
  beforeAll(() => Promise.all([import("../Library.js"), loadStories()]), 30_000);

  it("shows on the shelf too", async () => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:own" }));
    const services = createMockServices({ latencyMs: 0 });
    await services.setTextCover("t-weer", new Blob(["x"]));
    const shelf = services.storyShelf.bind(services);
    services.storyShelf = async () =>
      (await shelf()).map((c) => (c.slug === "klaas-vaak" ? { ...c, textId: "t-weer" } : c));
    render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/library"] })} />,
    );
    const button = await klaas();
    await waitFor(() => expect(button.querySelector("img")).toHaveAttribute("src", "blob:own"));
    expect(button.querySelector(".lib-cover-artwork")).toBeNull();
    vi.unstubAllGlobals();
  });
});
