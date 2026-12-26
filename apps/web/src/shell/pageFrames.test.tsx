/** No page keeps a look of its own on a computer: each stands on the sheet, with its h1 on it. */
import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ComputerFrameContext } from "@app/ui";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.js";
import { createMockServices } from "../services/mock.js";
import { createMockAI } from "../services/mockAI.js";
import type { AppServices } from "../services/types.js";
import { RouteError } from "./CrashScreens.js";
import { LonePage } from "./LonePage.js";

/** A screen of the app that fails to draw. */
vi.mock("../screens/progress/Progress.js", () => ({
  Progress: () => {
    throw new Error("l is not a function");
  },
}));

const real = window.matchMedia;
afterEach(() => {
  window.matchMedia = real;
});
/** A window for which only the queries with this text are true. */
const windowOf = (part: string) => {
  window.matchMedia = ((q: string) => ({
    ...real(q),
    matches: q.includes(part),
  })) as typeof window.matchMedia;
};
const phone = () => windowOf("max-width: 699px");
/** Low and without a mouse, wide enough for the reader's own frame. */
const phoneOnItsSide = () => windowOf("max-height: 559px");

function open(path: string, more: Partial<AppServices> = {}) {
  const services = { ...createMockServices({ latencyMs: 0 }), ...more };
  render(<App services={services} history={createMemoryHistory({ initialEntries: [path] })} />);
}
const fails = () => Promise.reject(new Error("no"));

const noCourse: Partial<AppServices> = { courseList: async () => [] };
const noProvider: Partial<AppServices> = createMockAI(() => Promise.resolve(), {
  configured: false,
});

const PAGES: [name: string, path: string, h1: string, more?: Partial<AppServices>][] = [
  ["an address that does not exist", "/nowhere", "Page not found"],
  ["the words of a text", "/read/t-utrecht/words", "Words from this text"],
  ["the words of a text that is gone", "/read/none/words", "This text was not found"],
  ["a text that is gone", "/read/none", "This text was not found"],
  [
    "a text that can't be opened",
    "/read/t-utrecht",
    "This text could not be opened",
    { getReading: fails },
  ],
  ["Add a course", "/courses/import", "Add a course"],
  ["the outline of a course", "/courses/demo-course/edit", "Edit outline"],
  ["the practice of a topic that is gone", "/grammar/none/practice", "Practice"],
  ["Talk without a provider", "/talk", "Talk", noProvider],
  ["Courses without a course", "/courses", "Courses Beta", noCourse],
  ["a lesson that could not be made", "/lesson", "Lesson", { startToday: fails }],
  [
    "nothing to practice for these words",
    "/practice?words=gracht&start=1",
    "Nothing to practice for these words",
    { startPractice: async () => [] },
  ],
];

describe("every page on a computer stands on the sheet", () => {
  it.each(PAGES)("%s", async (_name, path, h1, more) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    open(path, more);
    // A lesson that is being made has the same name, hidden, before it fails.
    await waitFor(
      () =>
        expect(
          screen.getByRole("heading", { level: 1, name: h1 }).closest(".page > .k-psheet"),
        ).not.toBeNull(),
      { timeout: 8000 },
    );
    expect(document.querySelectorAll(".k-psheet")).toHaveLength(1);
  });

  it.each(PAGES)("a phone has its own sheet: %s", async (_name, path, h1, more) => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    phone();
    open(path, more);
    // The reader has no sheet on a phone.
    const none = /^\/read\/[^/]+$/.test(path);
    // As above: a lesson that is being made has the same name before it fails.
    await waitFor(
      () => {
        const title = screen.getByRole("heading", { level: 1, name: h1 });
        expect(title).not.toHaveClass("k-sr");
        expect(title.closest(".k-psheet-phone") === null).toBe(none);
      },
      { timeout: 8000 },
    );
    expect(document.querySelector(".k-psheet")).toBeNull();
  });

  it.each([
    ["Talk without a provider", "/talk", "link", "AI settings →", noProvider],
    ["Courses without a course", "/courses", "link", "Add a course", noCourse],
  ] as const)("a phone's one next step is on the sheet: %s", async (_n, path, role, name, more) => {
    phone();
    open(path, more);
    const go = await screen.findByRole(role, { name }, { timeout: 8000 });
    expect(go.closest(".k-psheet-phone-on")).not.toBeNull();
    expect(screen.getAllByRole(role, { name })).toHaveLength(1);
  });

  it("a phone on its side keeps its own page in the reader", async () => {
    phoneOnItsSide();
    open("/read/none");
    await screen.findByRole("heading", { level: 1, name: "This text was not found" });
    expect(document.querySelector(".k-psheet, .k-psheet-phone")).toBeNull();
  });
});

describe("a page with nothing of the app around it", () => {
  const page = (alone: boolean) => (
    <LonePage title="Something went wrong" alone={alone}>
      <p>x</p>
    </LonePage>
  );
  const sheet = () => document.querySelector(".lone > .k-psheet");

  it("finds out itself that this is a computer", () => {
    render(page(true));
    expect(sheet()).not.toBeNull();
    expect(screen.getByRole("main")).toHaveAttribute("data-frame", "computer");
    cleanup();
    phone();
    const { unmount } = render(page(true));
    expect(sheet()).toBeNull();
    expect(document.querySelector(".lone > .k-psheet-phone")).not.toBeNull();
    unmount();
    render(page(true));
    expect(screen.getByRole("main")).not.toHaveAttribute("data-frame");
  });

  it("follows the app's frame inside it", async () => {
    render(
      <ComputerFrameContext.Provider value={true}>{page(false)}</ComputerFrameContext.Provider>,
    );
    await waitFor(() => expect(sheet()).not.toBeNull());
  });
});

describe("a screen that fails to draw", () => {
  /** The app's root itself fails, as a crash of its sidebar does. */
  const crashed = () => (
    <RouterProvider
      router={createRouter({
        routeTree: createRootRoute({
          component: () => {
            throw new Error("l is not a function");
          },
        }),
        defaultErrorComponent: RouteError,
        history: createMemoryHistory({ initialEntries: ["/"] }),
      })}
    />
  );
  const title = () => screen.findByRole("heading", { level: 1, name: "Something went wrong" });

  it("with no shell around it has its own sheet and main", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(crashed());
    await title();
    expect(document.querySelector(".lone > .k-psheet")).not.toBeNull();
    expect(screen.getByRole("main")).toHaveAttribute("data-frame", "computer");
  });

  it("on a phone with no shell stays as it was", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    phone();
    render(crashed());
    await title();
    expect(document.querySelector(".k-psheet")).toBeNull();
    expect(screen.queryByRole("main")).toBeNull();
  });

  it("inside the app keeps the app's main", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    open("/progress");
    await waitFor(
      () =>
        expect(
          screen
            .getByRole("heading", { level: 1, name: "Something went wrong" })
            .closest(".page > .k-psheet"),
        ).not.toBeNull(),
      { timeout: 8000 },
    );
    expect(screen.getAllByRole("main")).toHaveLength(1);
    expect(document.querySelector("main.lone")).toBeNull();
  });
});

describe("the way out of a lesson that could not be made", () => {
  const link = () => screen.findByRole("link", { name: "Back to Today" }, { timeout: 8000 });

  it("is the back link of the head itself on a computer", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    open("/lesson", { startToday: fails });
    expect((await link()).parentElement).toHaveClass("k-pagehead-back");
    // The lesson's column has a gap, which on the sheet's grid pushes the error box off the title.
    expect(document.querySelector(".page")).not.toHaveClass("practice");
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByText("The lesson could not be prepared.")).toBeNull());
  });
});

describe("a text without word help", () => {
  const plain = async () => {
    const services = createMockServices({ latencyMs: 0 });
    const view = await services.getReading("t-utrecht");
    open("/read/t-utrecht", {
      getReading: async () => ({ ...view!, analysisPending: true, plans: [] }),
    });
    await screen.findByText(/word help/i, { selector: "span, p" }, { timeout: 8000 });
    return document.querySelector(".reader-state-back")!;
  };

  it("has the arrow of the end of a text on a computer", async () => {
    const back = await plain();
    expect(back).toHaveTextContent(/^Library$/);
    expect(back.querySelector("svg")).not.toBeNull();
  });

  it("keeps its words on a phone", async () => {
    phone();
    const back = await plain();
    expect(back).toHaveTextContent("Back to Library");
    expect(back.querySelector("svg")).toBeNull();
  });
});
