import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.js";
import { createMockServices } from "../services/mock.js";
import { MOCK_EXERCISES } from "../services/mockPractice.js";
import type { AppServices, TodayView } from "../services/types.js";
import { layout } from "./testLayout.js";
import { todayBadge } from "./todayBadge.js";

type Day = NonNullable<Parameters<typeof createMockServices>[0]>["day"];
const demo = (p: { mode?: "connected"; day?: Day } = {}) =>
  createMockServices({
    latencyMs: 0,
    native: p.mode !== "connected",
    ...(p.day ? { day: p.day } : {}),
  });

const phone = () => layout("phone");
const computer = () => layout("computer");

function renderApp(url: string, services: AppServices) {
  const history = createMemoryHistory({ initialEntries: [url] });
  render(<App services={services} history={history} />);
  return history;
}
const main = () => screen.findByRole("navigation", { name: "Main" });

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("the phone's tab bar", () => {
  it("More has no Talk without an AI provider", async () => {
    phone();
    const services = demo();
    const status = await services.aiStatus();
    services.aiStatus = async () => ({ ...status, configured: false });
    renderApp("/library", services);
    await main();
    await userEvent.click(await screen.findByRole("button", { name: "More" }));
    const sheet = within(screen.getByRole("dialog", { name: "More" }));
    expect(sheet.getByRole("link", { name: "Settings" })).toBeVisible();
    // The answer about the provider has come by then.
    await act(async () => {
      await new Promise((ok) => setTimeout(ok, 50));
    });
    expect(sheet.queryByRole("link", { name: "Talk" })).toBeNull();
  });

  it.each([
    [80, true],
    [60, false],
  ])(
    "a name %i px wide in a tab of 69: icons alone is %s, and the names stay",
    async (w, alone) => {
      phone();
      const isName = (el: HTMLElement) => el.classList.contains("nav-label");
      vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (
        this: HTMLElement,
      ) {
        return isName(this) ? w : 0;
      });
      vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(69);
      renderApp("/library", demo());
      const bar = await main();
      expect(bar.hasAttribute("data-icons")).toBe(alone);
      expect(within(bar).getByRole("link", { name: "Practice" })).toBeInTheDocument();
      vi.restoreAllMocks();
    },
  );

  it("five tabs, one dot", async () => {
    phone();
    renderApp("/library", demo({ day: "normal" }));
    const tabs = within(await main());
    expect(await tabs.findByRole("link", { name: "Today, more to practice" })).toBeVisible();
    expect(tabs.getAllByRole("link").map((l) => l.textContent)).toEqual([
      "Today",
      "Library",
      "Words",
      "Practice",
    ]);
    expect(tabs.getByRole("button", { name: "More" })).toBeVisible();
  });

  it.each(["done", "none", "anki"] as const)("no badge: %s", async (day) => {
    phone();
    const services = day === "anki" ? demo({ mode: "connected" }) : demo({ day });
    const today = vi.spyOn(services, "today");
    renderApp("/library", services);
    const tabs = within(await main());
    await waitFor(() => expect(today).toHaveBeenCalled());
    await act(async () => void (await today.mock.results[0]!.value));
    expect(tabs.getByRole("link", { name: "Today" })).toBeVisible();
  });

  it.each([
    ["/", "Today"],
    ["/library", "Library"],
    ["/words", "Words"],
    ["/practice", "Practice"],
    ["/progress", "Today"],
    ["/progress?from=practice", "Today"],
  ])("names the open tab on %s", async (url, name) => {
    phone();
    renderApp(url, demo({ day: "done" }));
    const tabs = within(await main());
    await waitFor(() =>
      expect(tabs.getByRole("link", { name })).toHaveAttribute("aria-current", "page"),
    );
    expect((await main()).querySelectorAll("[aria-current]")).toHaveLength(1);
  });

  it.each(["/grammar", "/exam", "/courses", "/settings", "/progress?from=more"])(
    "marks More on %s",
    async (url) => {
      phone();
      renderApp(url, demo({ day: "done" }));
      const tabs = within(await main());
      await waitFor(() =>
        expect(tabs.getByRole("button", { name: "More" })).toHaveAttribute("aria-current", "true"),
      );
      expect((await main()).querySelectorAll("[aria-current]")).toHaveLength(1);
    },
  );

  it("More holds five places, and on a phone the sync line under them", async () => {
    vi.stubEnv("VITE_FEEDBACK_KEY", "k");
    phone();
    const services = demo({ day: "normal" });
    renderApp("/", { ...services, autoSync: async () => false });
    const { noteSync } = await import("../services/syncSeen.js");
    act(() => noteSync(0));
    await userEvent.click(await screen.findByRole("button", { name: "More" }));
    const sheet = screen.getByRole("dialog", { name: "More" });
    const rows = () =>
      within(sheet)
        .getAllByRole("listitem")
        .map((li) => li.textContent!.trim());
    await waitFor(() =>
      expect(rows()).toEqual([
        "Grammar",
        "Exam",
        "Courses Beta",
        "Talk",
        "Settings",
        "Command menu",
      ]),
    );
    const under = within(sheet).getByText(/Synced/);
    const settings = within(sheet).getByRole("link", { name: "Settings" });
    expect(settings.compareDocumentPosition(under) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.click(within(sheet).getByRole("link", { name: "Grammar" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "More" })).toBeNull());
    vi.unstubAllEnvs();
  });

  it("the More tab's name says how many answers are new", async () => {
    vi.stubEnv("VITE_FEEDBACK_KEY", "k");
    localStorage.setItem(
      "vuurtoren.feedback.replies",
      JSON.stringify([
        { report: "r-1", text: "One", at: 1 },
        { report: "r-1", text: "Two", at: 2 },
      ]),
    );
    phone();
    renderApp("/library", demo({ day: "normal" }));
    expect(await screen.findByRole("button", { name: /More.*2 new/ })).toBeVisible();
    localStorage.removeItem("vuurtoren.feedback.replies");
    vi.unstubAllEnvs();
  });

  it("a tap on the tab of the page you are on closes More", async () => {
    phone();
    renderApp("/library", demo({ day: "normal" }));
    const tabs = within(await main());
    await userEvent.click(tabs.getByRole("button", { name: "More" }));
    screen.getByRole("dialog", { name: "More" });
    await userEvent.click(tabs.getByRole("link", { name: "Library" }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "More" })).toBeNull());
    expect(screen.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
  });

  it("shows what stopped working in More, with the way to Your devices", async () => {
    phone();
    const { reportDegraded, clearDegraded } = await import("../services/degraded.js");
    renderApp("/", demo({ day: "normal" }));
    await userEvent.click(await screen.findByRole("button", { name: "More" }));
    act(() => reportDegraded("translate", "Translation is off for now."));
    const sheet = screen.getByRole("dialog", { name: "More" });
    expect(sheet).toHaveTextContent("Limited features");
    expect(sheet).toHaveTextContent("Translation is off for now.");
    act(() => clearDegraded("translate"));
  });

  it("has no top bar on Today and Practice, and keeps it on the test build's gallery", async () => {
    phone();
    const history = renderApp("/", demo({ day: "normal" }));
    await screen.findByRole("heading", { level: 1, name: "Today" });
    expect(document.querySelector(".topbar")).toBeNull();
    await userEvent.click(within(await main()).getByRole("link", { name: "Practice" }));
    await screen.findByRole("heading", { level: 1, name: "Practice" });
    expect(document.querySelector(".topbar")).toBeNull();
    act(() => history.push("/elements"));
    await waitFor(() => expect(document.querySelector(".topbar")).not.toBeNull());
  });
});

describe("the sidebar", () => {
  it("the number in the sidebar, but not on Today itself", async () => {
    computer();
    renderApp("/library", demo({ day: "normal" }));
    expect(await screen.findByLabelText("72 left today")).toBeVisible();
    await userEvent.click(screen.getByRole("link", { name: /^Today/ }));
    expect(screen.queryByLabelText("72 left today")).toBeNull();
  });

  it("links the five places and Progress, with no badge on Words or Practice", async () => {
    computer();
    renderApp("/library", demo({ day: "normal" }));
    const nav = await main();
    await screen.findByLabelText("72 left today");
    const names = within(nav)
      .getAllByRole("link")
      .map((l) => l.querySelector(".nav-label")?.textContent)
      .filter(Boolean);
    expect(names.slice(0, 5)).toEqual(["Today", "Library", "Words", "Practice", "Progress"]);
    expect(within(nav).queryByRole("button", { name: "More" })).toBeNull();
    expect(nav.querySelectorAll(".nav-badge")).toHaveLength(1);
  });

  it("has the collapse button, the palette and the theme at its foot where the top bar is gone", async () => {
    computer();
    renderApp("/", demo({ day: "normal" }));
    await screen.findByRole("heading", { level: 1, name: "Today" });
    const nav = await main();
    expect(document.querySelector(".topbar")).toBeNull();
    await userEvent.click(within(nav).getByRole("button", { name: "Collapse the sidebar" }));
    expect(document.querySelector(".shell")).toHaveAttribute("data-sidebar", "collapsed");
    const palette = within(nav).getByRole("button", { name: "Command menu (Ctrl K)" });
    expect(palette).toBeVisible();
    // Only the key: ⌘ means nothing beside Ctrl.
    expect(palette.querySelector("svg.lucide-command")).toBeNull();
    // The words Ctrl K are not drawn in the column of signs: the sign says what the button is.
    expect(palette.querySelector("svg.lucide-search")).not.toBeNull();
    expect(within(nav).getByRole("button", { name: /Switch theme/ })).toBeVisible();
  });

  it("has them at its foot on Practice too, under one head", async () => {
    computer();
    renderApp("/practice", demo({ day: "normal" }));
    await screen.findByRole("heading", { level: 1, name: "Practice" });
    expect(document.querySelector(".topbar")).toBeNull();
    expect(
      within(await main()).getByRole("button", { name: "Command menu (Ctrl K)" }),
    ).toBeVisible();
  });

  it("has the sync line at its foot where the top bar is gone", async () => {
    computer();
    renderApp("/", { ...demo({ day: "normal" }), autoSync: async () => false });
    await screen.findByRole("heading", { level: 1, name: "Today" });
    const { noteSync } = await import("../services/syncSeen.js");
    act(() => noteSync(0));
    expect(await within(await main()).findByText(/Synced/)).toBeInTheDocument();
  });

  it("leaves those to the top bar on a page that keeps it", async () => {
    computer();
    // The gallery of a test build: every page of the menu has the new head.
    renderApp("/elements", demo({ day: "normal" }));
    expect(await screen.findAllByRole("button", { name: "Open the command menu" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Collapse the sidebar" })).toHaveLength(1);
  });
});

describe.each(["/lesson", "/review"])("no menus on %s", (url) => {
  it.each([true, false])("phone: %s", async (isPhone) => {
    layout(isPhone ? "phone" : "computer");
    renderApp(url, demo({ day: "normal" }));
    await waitFor(() =>
      expect(document.querySelector("#content :is(.page, .k-lesson)")).not.toBeNull(),
    );
    expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull();
    expect(document.querySelector(".topbar")).toBeNull();
  });
});

it("a lesson that could not be prepared still has a way out, without menus", async () => {
  layout("phone");
  const services = demo({ day: "normal" });
  const view = atLesson((await services.today())!);
  renderApp("/lesson?from=library", {
    ...services,
    today: async () => view,
    startToday: async () => {
      throw new Error("no lesson");
    },
  });
  const back = await screen.findByRole("link", { name: "Back to Library" });
  await userEvent.click(back);
  expect(await screen.findByRole("heading", { level: 1, name: "Library" })).toBeVisible();
});

describe("the day's numbers at 4:00 and when the app comes back", () => {
  it.each(["4:00", "coming back"])(
    "are read again, and the page changes at its next show: %s",
    async (when) => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      // Close to 4:00, so the numbers read at the start are still fresh when the day turns.
      vi.setSystemTime(new Date(2026, 11, 23, 3, 59, 55));
      computer();
      const services = demo({ day: "normal" });
      const view = (await services.today())!;
      let left = 40;
      const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });
      renderApp("/library", {
        ...services,
        today: async () => ({ ...view, progress: { ...view.progress, left } }),
      });
      expect(await screen.findByLabelText("40 left today")).toBeVisible();
      left = 12;
      if (when === "4:00") await act(() => vi.advanceTimersByTimeAsync(6_000));
      else act(() => void document.dispatchEvent(new Event("visibilitychange")));
      await act(() => vi.advanceTimersByTimeAsync(100));
      expect(screen.getByLabelText("40 left today")).toBeVisible();
      await user.click(screen.getByRole("link", { name: /^Words/ }));
      expect(await screen.findByLabelText("12 left today")).toBeVisible();
    },
  );
});

/** A day whose number the test changes, with how often it was read. */
/** The day once its flashcards are done: /lesson has the lesson. */
const atLesson = (view: TodayView): TodayView => ({
  ...view,
  next: { index: 2, of: 2, left: 13, done: 0 },
});

async function counted(lesson = false) {
  const services = demo({ day: "normal" });
  const read = (await services.today())!;
  const view = lesson ? atLesson(read) : read;
  const day = { left: 40 };
  const today = vi.fn(async () => ({ ...view, progress: { ...view.progress, left: day.left } }));
  return { services: { ...services, today }, day, today };
}

/** A save that the test lets through, after which the day has `left` items. */
function held<A extends unknown[], R>(save: (...a: A) => Promise<R>, day: { left: number }) {
  let open = () => {};
  const gate = new Promise<void>((done) => (open = done));
  const call = vi.fn(async (...a: A) => {
    await gate;
    const out = await save(...a);
    day.left = 12;
    return out;
  });
  return { call, open: () => act(async () => open()) };
}

/** A lesson's question once it takes taps, 300 ms after it came. */
async function choice(name: RegExp) {
  const button = await screen.findByRole("button", { name });
  await act(() => new Promise((r) => setTimeout(r, 310)));
  return button;
}

describe("the way into a lesson and out of it", () => {
  it("the menus go and come with the page that is shown", async () => {
    phone();
    const history = renderApp("/", demo({ day: "normal" }));
    await main();
    await waitFor(() => expect(document.querySelector(".td-plate")).toBeTruthy());
    const wrong = new Set<string>();
    const watch = new MutationObserver(() => {
      const tabs = !!screen.queryByRole("navigation", { name: "Main" });
      if (!tabs && document.querySelector(".td-plate")) wrong.add("Today without tabs");
      if (tabs && document.querySelector(".k-lesson")) wrong.add("a lesson with tabs");
      if (tabs && !screen.queryByRole("link", { name: /^Today/, current: "page" }))
        wrong.add("another tab");
    });
    watch.observe(document.body, { childList: true, subtree: true, attributes: true });
    act(() => history.push("/lesson"));
    await waitFor(() => expect(document.querySelector(".k-lesson")).toBeTruthy());
    act(() => history.back());
    await waitFor(() => expect(document.querySelector(".td-plate")).toBeTruthy());
    await main();
    watch.disconnect();
    expect([...wrong]).toEqual([]);
  });

  it("a tab is marked at once, before its page is there", async () => {
    phone();
    const history = renderApp("/", demo({ day: "done" }));
    const tabs = within(await main());
    act(() => history.push("/practice"));
    expect(tabs.getByRole("link", { name: "Practice" })).toHaveAttribute("aria-current", "page");
  });
});

describe("the badge after an answer", () => {
  it("is read again after a lesson, a review or practice", async () => {
    computer();
    const { services, day } = await counted(true);
    const history = renderApp("/library", services);
    await screen.findByLabelText("40 left today");
    act(() => history.push("/lesson"));
    await waitFor(() => expect(screen.queryByRole("navigation", { name: "Main" })).toBeNull());
    day.left = 12;
    act(() => history.push("/library"));
    expect(await screen.findByLabelText("12 left today")).toBeVisible();
  });

  it.each(["answer", "undo"])("is right when you leave Review during an %s", async (what) => {
    computer();
    const { services, day, today } = await counted();
    const save =
      what === "answer" ? held(services.answerReview, day) : held(services.undoReview, day);
    const history = renderApp("/review", {
      ...services,
      ...(what === "answer" ? { answerReview: save.call } : { undoReview: save.call }),
    } as AppServices);
    const user = userEvent.setup();
    await screen.findByText("de fiets");
    await user.keyboard(" ");
    await user.keyboard("2");
    if (what === "undo") {
      await screen.findByText("gezellig");
      await user.click(screen.getByRole("button", { name: /Undo/ }));
    }
    await waitFor(() => expect(save.call).toHaveBeenCalled());
    act(() => history.push("/library"));
    await screen.findByLabelText("40 left today");
    const reads = today.mock.calls.length;
    await save.open();
    expect(await screen.findByLabelText("12 left today")).toBeVisible();
    expect(today.mock.calls.length).toBeGreaterThan(reads);
  });

  it.each(["/lesson", "/practice?start=1"])(
    "is right when you leave %s during an answer",
    async (url) => {
      computer();
      const { services, day } = await counted(true);
      const save = held(services.answerExercise, day);
      const history = renderApp(url, {
        ...services,
        startPractice: async () => MOCK_EXERCISES,
        startToday: async () => ({ ...(await services.startToday())!, exercises: MOCK_EXERCISES }),
        answerExercise: save.call,
      });
      await userEvent.click(await choice(/canal/));
      await waitFor(() => expect(save.call).toHaveBeenCalled());
      act(() => history.push("/library"));
      await screen.findByLabelText("40 left today");
      await save.open();
      expect(await screen.findByLabelText("12 left today")).toBeVisible();
    },
  );

  it.each(["/review", "/lesson"])("is not read for the cards of %s", async (url) => {
    computer();
    const { services, today } = await counted(url === "/lesson");
    const answerReview = vi.fn(services.answerReview);
    const answerExercise = vi.fn(services.answerExercise);
    renderApp(url, {
      ...services,
      answerReview,
      answerExercise,
      startToday: async () => ({ ...(await services.startToday())!, exercises: MOCK_EXERCISES }),
    });
    const user = userEvent.setup();
    // A lesson of the day reads the day once as it begins, for its end. Its cards read nothing.
    const atStart = url === "/lesson" ? 1 : 0;
    if (url === "/review") {
      await screen.findByText("de fiets");
      await user.keyboard(" ");
      await user.keyboard("2");
      await screen.findByText("gezellig");
    } else await user.click(await choice(/canal/));
    await waitFor(() =>
      expect(url === "/review" ? answerReview : answerExercise).toHaveBeenCalled(),
    );
    await act(async () => {});
    expect(today).toHaveBeenCalledTimes(atStart);
  });
});

it("has no badge without items, on a done day or with words in Anki", () => {
  const view = (total: number, left: number) => ({ progress: { total, left } }) as never;
  expect(todayBadge(null)).toBeNull();
  expect(todayBadge(view(0, 0))).toBeNull();
  expect(todayBadge(view(40, 0))).toBeNull();
  expect(todayBadge(view(40, 7))).toEqual({ left: 7 });
});
