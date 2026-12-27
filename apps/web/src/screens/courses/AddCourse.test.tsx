import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { OutlineRow, UnitRow } from "../../services/courseTypes.js";
import { rememberUnit, unitToContinue } from "./lastUnit.js";
import type { AppServices } from "../../services/types.js";

const unit = (title: string, from: number, to: number): OutlineRow => ({
  title,
  pages: [from, to],
  kind: "theme",
});
const ROWS = [unit("Kennismaken", 5, 18), unit("Familie", 19, 32), unit("Wonen", 33, 40)];

function setup(path: string, patch: Partial<AppServices> = {}, native = false) {
  const base = createMockServices({ latencyMs: 0, native });
  const services: AppServices = { ...base, ...patch };
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App services={services} history={history} />);
  return { services, history, user: userEvent.setup() };
}
/** An outline of three units over a book of 40 pages. */
const outline = (patch: Partial<AppServices> = {}) =>
  setup("/courses/demo-course/edit", {
    outline: async () => ROWS,
    pagePreviews: async () =>
      Array.from({ length: 40 }, (_, i) => ({ n: i + 1, lines: [`Regel ${i + 1}`] })),
    ...patch,
  });
const titles = () =>
  screen.getAllByLabelText(/^Title of unit/).map((e) => (e as HTMLInputElement).value);
const ranges = () =>
  titles().map((_, i) =>
    ["First", "Last"].map((w) =>
      Number(screen.getByLabelText<HTMLInputElement>(`${w} page of unit ${i + 1}`).value),
    ),
  );
/** What the pictures say: the units' first pages, and the pages in no unit. */
const pictures = () => {
  const pages = within(screen.getByRole("region", { name: "Pages of the book" })).getAllByRole(
    "listitem",
  );
  const with_ = (text: RegExp) =>
    pages.flatMap((p, i) => (text.test(p.textContent ?? "") ? [i + 1] : []));
  return { starts: with_(/Page \d+Unit \d+/), out: with_(/Left out/) };
};
const agree = () => {
  const r = ranges();
  const { starts, out } = pictures();
  expect(starts).toEqual(r.map(([a]) => a));
  expect(out).toEqual(
    Array.from({ length: 40 }, (_, i) => i + 1).filter(
      (n) => !r.some(([a, b]) => n >= a! && n <= b!),
    ),
  );
};
const type = async (user: UserEvent, name: string, value: string) => {
  const field = screen.getByLabelText(name);
  await user.clear(field);
  await user.type(field, value);
};
const menu = async (user: UserEvent, n: number, item: string | RegExp) => {
  await user.click(screen.getByRole("button", { name: `Menu of unit ${n}` }));
  await user.click(await screen.findByRole("menuitem", { name: item }));
};

describe("Add a course", () => {
  beforeAll(() => import("./routes.js"));
  beforeEach(() => sessionStorage.clear());
  afterEach(() => {
    Reflect.deleteProperty(window, "__VUURTOREN_DESKTOP__");
  });

  it("has the tabs of Add text, and the address opens one", async () => {
    const { user, history } = setup("/courses/import");
    expect(await screen.findByRole("heading", { level: 1, name: "Add a course" })).toBeVisible();
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual([
      "Book",
      "Web pages",
      "Course pack",
    ]);
    expect(screen.getByRole("tab", { name: "Book" })).toHaveAttribute("aria-selected", "true");
    // What is typed on one tab is there after a look at another.
    await user.type(screen.getByLabelText("Title (optional)"), "Mijn boek");
    await user.click(screen.getByRole("tab", { name: "Course pack" }));
    expect(history.location.search).toBe("?tab=pack");
    expect(screen.getByLabelText("Course pack file")).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Book" }));
    expect(screen.getByLabelText("Title (optional)")).toHaveValue("Mijn boek");
    cleanup();
    setup("/courses/import?tab=pack");
    expect(await screen.findByRole("tab", { name: "Course pack" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    // No top bar in the new look.
    expect(document.querySelector(".topbar-title")).toBeNull();
  });

  it("five steps with words in Vuurtoren, six with words in Anki", async () => {
    const book = new File(["%PDF-1.4"], "Boek.pdf", { type: "application/pdf" });
    const start = async (user: UserEvent) => {
      await user.upload(await screen.findByLabelText("Book file"), book);
      await user.click(screen.getByRole("button", { name: "Start reading the book" }));
      await screen.findByRole("region", { name: "Pages of the book" });
    };
    const anki = setup("/courses/import");
    expect(await screen.findByText("Step 1 of 6: Book")).toBeVisible();
    await start(anki.user);
    const line = screen.getByText("Step 4 of 6: Outline");
    // The button that was pressed is gone, so the focus goes to the step.
    await waitFor(() => expect(line).toHaveFocus());
    await anki.user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("Step 5 of 6: Anki decks")).toBeVisible();
    cleanup();

    const mapDecks = vi.fn(async () => undefined);
    const here = setup("/courses/import", { mapDecks }, true);
    expect(await screen.findByText("Step 1 of 5: Book")).toBeVisible();
    expect(
      within(screen.getByRole("list", { name: "Import steps" }))
        .getAllByRole("listitem")
        .map((l) => l.textContent),
    ).toEqual(["Book", "Reading", "Check", "Outline", "Exercises"]);
    await start(here.user);
    await here.user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("The course is ready.")).toBeVisible();
    // Only what was mapped before is stored, here nothing (review finding 6).
    expect(mapDecks).toHaveBeenCalledTimes(1);
  });

  it("offers an import that was left first, and Start over drops it", async () => {
    const discardPendingImport = vi.fn(async () => undefined);
    const { user } = setup("/courses/import", {
      discardPendingImport,
      pendingImport: async () => ({
        jobId: "j",
        title: "De Opmaat A2",
        filename: "opmaat.pdf",
        kind: "pdf" as const,
        lang: "nl",
        total: 289,
        startedAt: 0,
      }),
    });
    const offer = await screen.findByText(/You started reading/);
    expect(
      offer.compareDocumentPosition(screen.getByLabelText("Book file")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // One filled button on the page. The course pack's tab is hidden.
    const filled = [...document.querySelectorAll(".page .k-btn--primary")];
    expect(filled.filter((b) => !b.closest("[hidden]"))).toHaveLength(1);
    await user.click(screen.getByRole("button", { name: "Start over" }));
    expect(discardPendingImport).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/You started reading/)).toBeNull();
  });

  it("a phone without a server shows Course pack, and Book says what it needs", async () => {
    Object.defineProperty(window, "__VUURTOREN_DESKTOP__", {
      value: { home: true, os: "android" },
      configurable: true,
    });
    const base = createMockServices({ latencyMs: 0 });
    const { user } = setup("/courses/import", {
      getSettings: async () => ({ ...(await base.getSettings()), nlpUrl: "/nlp" }),
      syncStatus: async () => ({ ...(await base.syncStatus()), place: null }),
    });
    expect(
      await screen.findByText("Adding a textbook needs the desktop app or your own server."),
    ).toBeVisible();
    expect(screen.queryByLabelText("Book file")).toBeNull();
    expect(screen.queryByRole("button", { name: "Start reading the book" })).toBeNull();
    await user.click(screen.getByRole("tab", { name: "Course pack" }));
    expect(screen.getByLabelText("Course pack file")).toBeInTheDocument();
  });

  it("the course pack's tab previews a file without dots, and imports it", async () => {
    const base = createMockServices({ latencyMs: 0 });
    const { json } = await base.exportCoursePack("demo-course", "full");
    const { user, history } = setup("/courses/import?tab=pack");
    await user.upload(
      await screen.findByLabelText("Course pack file"),
      new File([json], "x.vuurtoren-course.json", { type: "application/json" }),
    );
    expect(await screen.findByTestId("pack-counts")).toHaveTextContent(
      /^4 units, \d+ words, \d+ exercises/,
    );
    expect(screen.getByRole("tabpanel", { name: "Course pack" }).textContent).not.toContain("·");
    await user.click(screen.getByRole("button", { name: "Import" }));
    const open = await screen.findByRole("button", { name: "Open the course" });
    expect(open).toHaveFocus();
    await user.click(open);
    await waitFor(() => expect(history.location.pathname).toBe("/courses/demo-course"));
  });
});

describe("Edit outline", () => {
  beforeAll(() => import("./routes.js"));
  beforeEach(() => sessionStorage.clear());

  it("the page fields and the pictures always agree", async () => {
    const { user } = outline();
    expect(await screen.findByRole("heading", { level: 1, name: "Edit outline" })).toBeVisible();
    expect(
      screen.getByText("Check the units. Click the page where a unit starts to move it."),
    ).toBeVisible();
    await screen.findByRole("region", { name: "Pages of the book" });
    agree();
    // By the fields.
    await type(user, "Last page of unit 1", "16");
    agree();
    await type(user, "First page of unit 2", "17");
    agree();
    // By a click on a picture, and the focus stays with that page.
    const page = within(screen.getByRole("region", { name: "Pages of the book" })).getAllByRole(
      "listitem",
    )[24]!;
    await user.click(within(page).getByText("Regel 25"));
    expect(ranges()).toEqual([
      [5, 16],
      [17, 24],
      [25, 32],
      [33, 40],
    ]);
    expect(page).toContainElement(document.activeElement as HTMLElement);
    agree();
    await menu(user, 3, /^Merge with the unit above/);
    agree();
    await menu(user, 2, /^Remove/);
    agree();
    // By Add a unit: it takes pages that no unit has.
    await user.click(screen.getByRole("button", { name: "Add a unit" }));
    agree();
    expect(screen.queryByText(/share page|has only/)).toBeNull();
    // It stands where the book has it.
    expect(ranges()).toEqual([
      [5, 16],
      [17, 32],
      [33, 40],
    ]);
    expect(screen.getByLabelText("Title of unit 2")).toHaveFocus();
  });

  it("an end page before its first page is refused with a line at the field", async () => {
    const editOutline = vi.fn(async () => undefined);
    const { user } = outline({ editOutline });
    await screen.findByRole("region", { name: "Pages of the book" });
    await type(user, "Last page of unit 2", "12");
    const field = screen.getByLabelText("Last page of unit 2");
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveAccessibleDescription("Familie: the first page comes after the last page.");
    expect(screen.getAllByRole("listitem").find((l) => l.contains(field))).toHaveTextContent(
      "Familie: the first page comes after the last page.",
    );
    const save = screen.getByRole("button", { name: "Save the outline" });
    expect(save).toBeDisabled();
    // An empty field stays empty, so a number can be typed again.
    await user.clear(field);
    expect(field).toHaveValue(null);
    await user.type(field, "41");
    expect(field).toHaveAccessibleDescription("Familie: the book has only 40 pages.");
    await type(user, "Last page of unit 2", "32");
    expect(field).not.toHaveAttribute("aria-invalid");
    await waitFor(() => expect(save).toBeEnabled());
    expect(editOutline).not.toHaveBeenCalled();
  });

  it("merge and remove from the row's menu", async () => {
    const { user } = outline();
    await screen.findByRole("region", { name: "Pages of the book" });
    // The first unit has none above it.
    await user.click(screen.getByRole("button", { name: "Menu of unit 1" }));
    expect(screen.queryByRole("menuitem", { name: /^Merge/ })).toBeNull();
    await user.keyboard("{Escape}");

    await menu(user, 2, "Merge with the unit above Its pages join Unit 1, Kennismaken.");
    expect(titles()).toEqual(["Kennismaken", "Wonen"]);
    expect(ranges()[0]).toEqual([5, 32]);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Menu of unit 1" })).toHaveFocus(),
    );
    expect(screen.getByTestId("outline-said")).toHaveTextContent(
      "Its pages join Unit 1, Kennismaken.",
    );

    await menu(user, 2, "Remove Its pages are left out of the course.");
    expect(titles()).toEqual(["Kennismaken"]);
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Menu of unit 1" })).toHaveFocus(),
    );
    expect(screen.getByTestId("outline-said")).toHaveTextContent(
      "Its pages are left out of the course.",
    );
    // The last one: there is only Add a unit left.
    await menu(user, 1, /^Remove/);
    await waitFor(() => expect(screen.getByRole("button", { name: "Add a unit" })).toHaveFocus());
    expect(screen.getByRole("button", { name: "Save the outline" })).toBeDisabled();
  });

  it("on a phone the row's menu is the sheet with the unit's name", async () => {
    const real = window.matchMedia;
    window.matchMedia = ((q: string) => ({
      ...real(q),
      matches: q.includes("max-width: 699px"),
    })) as typeof window.matchMedia;
    try {
      const { user } = outline();
      expect(
        await screen.findByText("Check the units. Tap the page where a unit starts to move it."),
      ).toBeVisible();
      await user.click(await screen.findByRole("button", { name: "Menu of unit 2" }));
      const sheet = await screen.findByRole("dialog", { name: "Menu of unit 2" });
      expect(within(sheet).getByText("Unit 2: Familie")).toBeVisible();
      await user.click(within(sheet).getByRole("menuitem", { name: /^Merge with the unit above/ }));
      expect(titles()).toEqual(["Kennismaken", "Wonen"]);
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Menu of unit 1" })).toHaveFocus(),
      );
    } finally {
      window.matchMedia = real;
    }
  });

  it("what is typed is there after a failed save, after Back, and when the page is left", async () => {
    let fails = true;
    const editOutline = vi.fn(async () => {
      if (fails) throw new Error("Disk is full");
    });
    const { user, history } = outline({ editOutline });
    await screen.findByRole("region", { name: "Pages of the book" });
    await type(user, "Title of unit 2", "Mijn familie");
    await user.click(screen.getByRole("button", { name: "Save the outline" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Disk is full");
    expect(titles()[1]).toBe("Mijn familie");

    act(() => history.push("/courses"));
    await screen.findByRole("heading", { level: 1, name: /Courses/ });
    act(() => history.push("/courses/demo-course/edit"));
    await screen.findByRole("region", { name: "Pages of the book" });
    expect(titles()[1]).toBe("Mijn familie");

    fails = false;
    await user.click(screen.getByRole("button", { name: "Save the outline" }));
    await user.click(await screen.findByRole("button", { name: "Back" }));
    expect(titles()[1]).toBe("Mijn familie");
    // Saved: the next visit reads what is stored.
    act(() => history.push("/courses"));
    await screen.findByRole("heading", { level: 1, name: /Courses/ });
    act(() => history.push("/courses/demo-course/edit"));
    await screen.findByRole("region", { name: "Pages of the book" });
    expect(titles()[1]).toBe("Familie");
  });

  it("Continue forgets the last unit once an outline with other units is saved", async () => {
    const units = [1, 2, 3].map((n) => ({
      unit: { n, kind: "theme" },
      status: { exercisesDone: 1, exercisesTotal: 1, total: 1, knownRatio: n === 1 ? 1 : 0 },
    })) as unknown as UnitRow[];
    const next = () => unitToContinue("demo-course", units)?.unit.n;
    localStorage.clear();
    rememberUnit("demo-course", 3);

    const { user } = outline({ editOutline: async () => undefined });
    await screen.findByRole("region", { name: "Pages of the book" });
    await type(user, "Title of unit 2", "Mijn familie");
    await user.click(screen.getByRole("button", { name: "Save the outline" }));
    // The same units under other names.
    await user.click(await screen.findByRole("button", { name: "Back" }));
    expect(next()).toBe(3);

    await menu(user, 2, /^Remove/);
    await user.click(screen.getByRole("button", { name: "Save the outline" }));
    await screen.findByRole("button", { name: "Back" });
    // The first unit that is not done.
    expect(next()).toBe(2);
    // With every unit done, the first.
    const done = units.map((r) => ({ ...r, status: { ...r.status, knownRatio: 1 } }));
    expect(unitToContinue("demo-course", [done[0]!, done[2]!])?.unit.n).toBe(1);
    localStorage.clear();
  });

  it("with words in Vuurtoren a save stores no suggested deck", async () => {
    const mapDecks = vi.fn(async () => undefined);
    const { user } = setup(
      "/courses/demo-course/edit",
      {
        outline: async () => ROWS,
        pagePreviews: async () => [],
        editOutline: async () => undefined,
        deckMapping: async () => ({
          decks: ["Kennismaken", "Familie"],
          suggested: { 1: ["Kennismaken"], 2: ["Familie"] },
          current: { 1: ["Mijn deck"], 2: [] },
        }),
        mapDecks,
      },
      true,
    );
    await user.click(await screen.findByRole("button", { name: "Save the outline" }));
    expect(await screen.findByText("The course is ready.")).toBeVisible();
    expect(mapDecks).toHaveBeenCalledWith("demo-course", { 1: ["Mijn deck"], 2: [] });
  });

  it("a kept change that comes back says so and can be left for the stored outline", async () => {
    const line = "You have not saved these changes yet.";
    const back = { name: "Go back to the saved outline" };
    const { user, history } = outline();
    await screen.findByRole("region", { name: "Pages of the book" });
    await menu(user, 2, /^Remove/);
    // Changes of this visit are no news.
    expect(screen.queryByText(line)).toBeNull();

    const again = async () => {
      act(() => history.push("/courses"));
      await screen.findByRole("heading", { level: 1, name: /Courses/ });
      act(() => history.push("/courses/demo-course/edit"));
      await screen.findByRole("region", { name: "Pages of the book" });
    };
    await again();
    expect(titles()).toEqual(["Kennismaken", "Wonen"]);
    // In a status that was there before the line, so it is read once.
    expect(screen.getByText(line).closest('[role="status"]')).not.toBeNull();
    await user.click(screen.getByRole("button", back));
    expect(titles()).toEqual(["Kennismaken", "Familie", "Wonen"]);
    expect(screen.getByLabelText("Title of unit 1")).toHaveFocus();
    expect(screen.queryByText(line)).toBeNull();
    expect(screen.queryByRole("button", back)).toBeNull();

    await again();
    expect(titles()).toEqual(["Kennismaken", "Familie", "Wonen"]);
    expect(screen.queryByText(line)).toBeNull();
  });

  it("the outline can't be changed while it is being saved, and Save keeps the focus", async () => {
    let fail: (e: Error) => void = () => undefined;
    const editOutline = () => new Promise<void>((_, no) => (fail = no));
    const { user } = outline({ editOutline });
    await screen.findByRole("region", { name: "Pages of the book" });
    const editor = () => [
      screen.getByLabelText("Title of unit 1"),
      screen.getByRole("button", { name: "Menu of unit 2" }),
      screen.getByRole("button", { name: "Add a unit" }),
      screen.getByRole("region", { name: "Pages of the book" }),
    ];
    const save = screen.getByRole("button", { name: "Save the outline" });
    await user.click(save);
    for (const e of editor()) expect(e.closest("[inert]")).not.toBeNull();
    expect(save.closest("[inert]")).toBeNull();
    expect(save).toHaveFocus();
    await act(async () => fail(new Error("Disk is full")));
    for (const e of editor()) expect(e.closest("[inert]")).toBeNull();
    expect(save).toHaveFocus();
  });
});
