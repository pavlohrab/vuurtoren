/** Courses, a course and a unit on a computer: what stands on the sheet and in the rows. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";
import { layout } from "../../shell/testLayout.js";
import { sentencesOf } from "./unitLine.js";

const COURSE = "Nederlands voor beginners";
const never = () => new Promise<never>(() => undefined);

beforeAll(() => import("./routes.js"));
beforeEach(() => layout("computer"));
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

const base = () => createMockServices({ latencyMs: 0 });
function open(path: string, patch: Partial<AppServices> = {}) {
  const services: AppServices = { ...base(), ...patch };
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App services={services} history={history} />);
  return { services, history, user: userEvent.setup() };
}
const sheet = () => within(document.querySelector<HTMLElement>(".k-psheet")!);
const go = (name: string | RegExp) => screen.findByRole("link", { name });

/** The demo's course with a second one after it. */
function twoCourses(): Partial<AppServices> {
  const s = base();
  const other = { id: "other", title: "Een ander boek" };
  return {
    ...s,
    courseList: async () => {
      const [c] = await s.courseList();
      return [c!, { ...c!, course: { ...c!.course, ...other }, knownRatio: null, unitCount: 1 }];
    },
    course: async (id) => {
      const v = await s.course("demo-course");
      return (
        v &&
        (id === "other"
          ? { ...v, course: { ...v.course, ...other }, units: v.units.slice(2, 3) }
          : v)
      );
    },
    unit: async (id, n) => {
      const v = await s.unit("demo-course", n);
      return v && (id === "other" ? { ...v, course: { ...v.course, ...other } } : v);
    },
  };
}

/** Every unit with this status. */
function withStatus(status: object): Partial<AppServices> {
  const s = base();
  return {
    ...s,
    course: async (id) => {
      const v = await s.course(id);
      return (
        v && { ...v, units: v.units.map((r) => ({ ...r, status: { ...r.status, ...status } })) }
      );
    },
    unit: async (c, n) => {
      const u = await s.unit(c, n);
      return u && { ...u, status: { ...u.status, ...status } };
    },
  };
}

/** Unit 1 with its first text in Your texts. */
function withText(content: string): Partial<AppServices> {
  const s = base();
  return {
    ...s,
    unit: async (c, n) => {
      const u = await s.unit(c, n);
      return u && { ...u, texts: u.texts.map((t, i) => (i ? t : { ...t, textId: "t1" })) };
    },
    getReading: (async () => ({
      text: { content },
      plans: [],
    })) as unknown as AppServices["getReading"],
  };
}

describe("Courses on a computer", () => {
  it("has the unit to go on with on the sheet, and all units in rows under it", async () => {
    open("/courses");
    const on = await go("Continue with Thema 1 Kennismaken");
    expect(on).toHaveAttribute("href", "/courses/demo-course/1");
    expect(on.closest(".k-psheet")).not.toBeNull();
    expect(
      sheet().getByRole("heading", { level: 2, name: "Unit 1 of 4, Thema 1 Kennismaken" }),
    ).toBeVisible();
    expect(sheet().getByText("2 of 6 words known")).toBeVisible();
    const rows = within(
      screen.getByRole("region", { name: `All units of ${COURSE}` }),
    ).getAllByRole("listitem");
    expect(rows).toHaveLength(4);
    expect(within(rows[0]!).getByRole("link")).toHaveAccessibleName(
      "Unit 1 Thema 1 Kennismaken 33% known 0 of 6 exercises",
    );
    expect(rows[0]).toHaveAttribute("data-current", "true");
    expect(within(rows[3]!).getByRole("link")).toHaveTextContent(/No word list/);
    expect(screen.queryByRole("region", { name: "Your other courses" })).toBeNull();
  });

  it.each([
    ["1 exercise", { total: 0, exercisesTotal: 1, exercisesDone: 0 }, "0 of 1 exercise done"],
    ["1 word", { total: 1, known: 0 }, "0 of 1 word known"],
  ])("counts %s the same on Courses and on the unit's page", async (_, status, line) => {
    open("/courses", withStatus(status));
    await go(/^Continue with/);
    expect(sheet().getByText(line)).toBeVisible();
    cleanup();
    open("/courses/demo-course/1", withStatus(status));
    await screen.findByRole("heading", { level: 1, name: "Thema 1 Kennismaken" });
    expect(sheet().getByText(line)).toBeVisible();
  });

  it("has the course's menu too, and a deleted course goes", async () => {
    const { user } = open("/courses");
    await user.click(await screen.findByRole("button", { name: `Menu of ${COURSE}` }));
    await user.click(screen.getByRole("menuitem", { name: "Delete course" }));
    const ask = await screen.findByRole("alertdialog", { name: "Delete this course?" });
    await user.click(within(ask).getByRole("button", { name: "Delete" }));
    expect(await screen.findByRole("heading", { name: "No courses yet" })).toBeVisible();
    expect(await screen.findByText("Course deleted")).toBeInTheDocument();
    expect(sheet().getByRole("link", { name: "Add a course" })).toHaveClass("k-btn--primary");
    expect(screen.getAllByRole("link", { name: "Add a course" })).toHaveLength(1);
  });

  it("the course studied last is on the sheet and the others are rows", async () => {
    const { history } = open("/courses/other/3", twoCourses());
    await screen.findByRole("heading", { level: 1, name: "Thema 3 Wonen" });
    history.push("/courses");
    expect(await go("Continue with Thema 3 Wonen")).toHaveAttribute("href", "/courses/other/3");
    const others = await screen.findByRole("region", { name: "Your other courses" });
    const row = within(others).getByRole("link");
    expect(row).toHaveAttribute("href", "/courses/demo-course");
    expect(row).toHaveAccessibleName(`${COURSE} 15% of the words known 4 units`);
  });

  it("shows a sentence of the unit's first text, and goes on without one", async () => {
    open("/courses", withText("Lezen: De straat\n\nAnne zoekt een fiets. Zij woont in Utrecht."));
    expect(await screen.findByText("Anne zoekt een fiets.")).toHaveAttribute("lang", "nl");
    cleanup();
    open("/courses", { unit: () => Promise.reject(new Error("no")) });
    expect(await go("Continue with Thema 1 Kennismaken")).toBeVisible();
  });

  it.each(["/courses", "/courses/demo-course"])(
    "%s has its button while the unit's text waits for the language server",
    async (path) => {
      const getReading = vi.fn(never);
      open(path, { ...withText(""), getReading });
      await waitFor(() => expect(getReading).toHaveBeenCalled());
      expect(await go("Continue with Thema 1 Kennismaken")).toBeVisible();
      expect(document.querySelector(".k-psheet")).not.toHaveAttribute("aria-busy");
      // The sentence has its room before it comes.
      expect(document.querySelector(".k-psheet .k-nx-line .k-skeleton")).not.toBeNull();
    },
  );

  it("the sentence on the sheet has at least three words", async () => {
    open("/courses", withText("Dag! Dhr. Goede morgen! Anne zoekt een fiets."));
    expect(await screen.findByText("Anne zoekt een fiets.")).toBeVisible();
  });

  it("a unit without a sentence keeps the sentence's room on the first visit", async () => {
    open("/courses");
    await go("Continue with Thema 1 Kennismaken");
    // The room kept while the sentence was read stays, unseen, so the button does not move.
    await waitFor(() =>
      expect(document.querySelector(".k-psheet .k-nx-line .k-skeleton")).toHaveStyle({
        visibility: "hidden",
        height: "38px",
      }),
    );
  });

  it("the units stay where the bars had them when there is no sentence", async () => {
    localStorage.setItem("vuurtoren.practice.place.courses.line", "0");
    localStorage.setItem("vuurtoren.practice.place.courses", "94");
    open("/courses");
    const on = await go("Continue with Thema 1 Kennismaken");
    await waitFor(() => expect(document.querySelector(".k-psheet .k-nx-line")).toBeNull());
    expect(on.closest<HTMLElement>(".cs-next")).toHaveStyle({ minHeight: "94px" });
  });

  it("a finished unit is not offered while another has work, and is read again after all", async () => {
    const s = base();
    const done = (upTo: number): Partial<AppServices> => ({
      course: async (id) => {
        const v = await s.course(id);
        return (
          v && {
            ...v,
            units: v.units.map((r) =>
              r.unit.n > upTo
                ? r
                : {
                    ...r,
                    status: {
                      ...r.status,
                      known: r.status.total,
                      knownRatio: r.status.total ? 1 : 0,
                      exercisesDone: r.status.exercisesTotal,
                    },
                  },
            ),
          }
        );
      },
    });
    localStorage.setItem("vuurtoren.courseUnit.demo-course", "2");
    open("/courses", done(2));
    expect(await go("Continue with Thema 3 Wonen")).toHaveAttribute(
      "href",
      "/courses/demo-course/3",
    );
    cleanup();
    open("/courses", done(4));
    expect(await go("Open Thema 2 Winkelen again")).toHaveAttribute(
      "href",
      "/courses/demo-course/2",
    );
    expect(sheet().queryByRole("link", { name: /^Continue/ })).toBeNull();
    // A phone says the same, on the list and on the course.
    layout("phone");
    for (const path of ["/courses", "/courses/demo-course"]) {
      cleanup();
      open(path, done(4));
      expect(await go("Open Thema 2 Winkelen again")).toBeVisible();
      expect(screen.queryByRole("link", { name: /^Continue/ })).toBeNull();
    }
  });

  it("the unit that Continue opens is marked for a screen reader too", async () => {
    open("/courses/demo-course");
    const row = await screen.findByRole("link", { name: /^Unit 1 / });
    expect(row).toHaveAttribute("aria-current", "true");
    expect(document.querySelectorAll(".cs-units [aria-current]")).toHaveLength(1);
  });

  it("a course that could not be loaded can be tried again on its own page", async () => {
    let fails = true;
    const s = base();
    const { user } = open("/courses/demo-course", {
      course: (id) => (fails ? Promise.reject(new Error("no")) : s.course(id)),
    });
    const alert = await screen.findByRole("alert", {}, { timeout: 5000 });
    expect(alert).toHaveTextContent("The courses could not be loaded.");
    expect(screen.queryByText("Course not found")).toBeNull();
    fails = false;
    await user.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await go("Continue with Thema 1 Kennismaken")).toBeVisible();
  });

  it("keeps the sheet's place while it loads, and an error can be tried again", async () => {
    open("/courses", { course: never });
    await waitFor(() => expect(document.querySelector(".k-psheet[aria-busy]")).not.toBeNull());
    cleanup();
    let fails = true;
    const s = base();
    const { user } = open("/courses", {
      ...s,
      course: (id) => (fails ? Promise.reject(new Error("no")) : s.course(id)),
    });
    const alert = await screen.findByRole("alert", {}, { timeout: 5000 });
    expect(alert).toHaveTextContent("The courses could not be loaded.");
    expect(alert.closest(".k-psheet")).not.toBeNull();
    fails = false;
    await user.click(within(alert).getByRole("button", { name: "Try again" }));
    expect(await go("Continue with Thema 1 Kennismaken")).toBeVisible();
  });

  it("a course's page has the same sheet, with its menu", async () => {
    open(`/courses/demo-course`);
    expect(await screen.findByRole("heading", { level: 1, name: COURSE })).toHaveFocus();
    expect(sheet().getByRole("button", { name: `Menu of ${COURSE}` })).toBeVisible();
    expect(sheet().getByRole("link", { name: /^Courses/ })).toHaveAttribute("href", "/courses");
    expect(await screen.findAllByRole("link", { name: /^Continue with/ })).toHaveLength(1);
  });

  it("says how to see what you know when Anki was never read", async () => {
    const s = base();
    open("/courses", {
      course: async (id) => {
        const v = await s.course(id);
        return v && { ...v, ankiReady: false };
      },
    });
    expect(await screen.findByText(/press Sync from Anki to see how much/)).toBeVisible();
  });
});

describe("a unit on a computer", () => {
  it("has its words, its exercises and the way on on the sheet", async () => {
    open("/courses/demo-course/1");
    await screen.findByRole("heading", { level: 1, name: "Thema 1 Kennismaken" });
    expect(sheet().getByRole("heading", { name: "2 of 6 words known" })).toBeVisible();
    expect(sheet().getByText("0 of 6 exercises done")).toBeVisible();
    expect(sheet().getByRole("button", { name: "Continue the unit" })).toBeVisible();
    expect(sheet().getByRole("link", { name: "Talk about this unit" })).toBeVisible();
  });

  it("a unit with no words and no exercises says its pages", async () => {
    open("/courses/demo-course/4");
    await screen.findByRole("heading", { level: 1, name: "Grammatica" });
    expect(sheet().getByRole("heading", { name: "Pages 56–60" })).toBeVisible();
  });

  it("the tab Text starts with the unit's first sentences", async () => {
    open("/courses/demo-course/1", withText("Dag! Ik ben Tom. Ik woon hier."));
    expect(await screen.findByText("Ik ben Tom. Ik woon hier.")).toBeVisible();
    expect(screen.getByRole("link", { name: "Read the text" })).toHaveAttribute("href", "/read/t1");
    expect(screen.getByText("Lezen: Een nieuwe buurman")).toBeVisible();
  });

  const tab = (name: RegExp) => screen.findByRole("tab", { name, selected: true });

  it.each(["computer", "phone"] as const)("opens on its Text (%s)", async (kind) => {
    layout(kind);
    open("/courses/demo-course/1");
    expect(await tab(/^Text/)).toBeVisible();
    expect(screen.getByText("Lezen: Een nieuwe buurman")).toBeVisible();
  });

  it("without a text opens on its exercises", async () => {
    const s = base();
    open("/courses/demo-course/1", {
      unit: async (c, n) => {
        const u = await s.unit(c, n);
        return u && { ...u, texts: [] };
      },
    });
    expect(await tab(/^Exercises/)).toBeVisible();
  });

  it("a link opens the tab it names, and one that names none that is there opens the Text", async () => {
    open("/courses/demo-course/1?tab=words");
    expect(await tab(/^Words/)).toBeVisible();
    cleanup();
    open("/courses/demo-course/1?tab=other");
    expect(await tab(/^Text/)).toBeVisible();
  });

  it("the way back from a page opens the tab that was open, and another unit its Text", async () => {
    const { user, history } = open("/courses/demo-course/1");
    await tab(/^Text/);
    const entries = history.length;
    await user.click(screen.getByRole("tab", { name: /^Words/ }));
    expect(await tab(/^Words/)).toBeVisible();
    expect(history.length).toBe(entries);
    await user.click(screen.getByRole("link", { name: "Open in Words" }));
    await waitFor(() => expect(history.location.pathname).toBe("/words"));
    act(() => history.back());
    expect(await tab(/^Words/)).toBeVisible();
    act(() => history.push("/courses/demo-course/2"));
    await screen.findByRole("heading", { level: 1, name: "Thema 2 Winkelen" });
    expect(await tab(/^Text/)).toBeVisible();
  });
});

describe("sentencesOf", () => {
  it("takes whole sentences, not headings, lists or very long ones", () => {
    const long = `Hij ${"loopt en ".repeat(20)}stopt.`;
    expect(sentencesOf(`De straat\n\n${long} "Waar woon je?" Ik woon hier. Ja.`, 2)).toEqual([
      '"Waar woon je?"',
      "Ik woon hier.",
    ]);
    expect(sentencesOf("een lijst\nmet woorden", 3)).toEqual([]);
  });
});
