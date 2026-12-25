import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { ActivityWeek, KnownPoint } from "../../services/activity.js";
import { ServicesProvider } from "../../services/context.js";
import type { AppServices } from "../../services/types.js";
import { AddedChart, WeekCharts } from "./Charts.js";

const EMPTY_LINE = "Your first week shows here as you study.";
const ADDED = "Cards added in the last 12 weeks that you know today";

/** Monday 28 September to Monday 14 December 2026. */
const monday = (i: number) =>
  new Date(Date.UTC(2026, 8, 28 + 7 * i)).toISOString().slice(0, 10) as string;
const weeks = (of: Partial<Record<"reviews" | "exercises" | "pages", number[]>>): ActivityWeek[] =>
  Array.from({ length: 12 }, (_, i) => ({
    start: monday(i),
    added: 0,
    reviews: of.reviews?.[i] ?? 0,
    exercises: of.exercises?.[i] ?? 0,
    pages: of.pages?.[i] ?? 0,
  }));
const SOME = weeks({
  reviews: [1, 1751, 0, 0, 0, 0, 0, 0, 0, 0, 29, 30],
  exercises: [72, 84, 90, 96, 88, 102, 108, 96, 108, 108, 102, 18],
  pages: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1],
});
const POINTS: KnownPoint[] = [
  { date: "2026-09-28", known: 0 },
  ...Array.from({ length: 12 }, (_, i) => ({ date: monday(i), known: 100 * i })),
  // Today.
].map((p, i) => (i === 12 ? { date: "2026-12-15", known: 1533 } : p));

const day = (iso: string) =>
  `${Number(iso.slice(8))} ${["Sep", "Oct", "Nov", "Dec"][Number(iso.slice(5, 7)) - 9]}`;

function draw(ui: ReactNode, over: Partial<AppServices> = {}) {
  const services = {
    activityWeeks: async () => SOME,
    addedOverTime: async () => POINTS,
    ...over,
  } as AppServices;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const view = render(
    <QueryClientProvider client={client}>
      <ServicesProvider services={services}>{ui}</ServicesProvider>
    </QueryClientProvider>,
  );
  return { ...view, client };
}

const chart = (title: string) =>
  screen.getByRole("heading", { name: title }).closest<HTMLElement>(".wchart")!;
const bars = (title: string) => [...chart(title).querySelectorAll<HTMLElement>(".wchart-bar")];
const loaded = () => screen.findByRole("table", { name: "Reading per week" });

describe("the weeks", () => {
  // First in the file: a session is one load of the module.
  it("grows its bars once in a session, and never the empty plots", async () => {
    const first = draw(<WeekCharts firstDay native />);
    expect(first.container.querySelector("[data-grow]")).toBeNull();
    first.unmount();
    const second = draw(<WeekCharts firstDay={false} native />);
    await loaded();
    expect(second.container.querySelectorAll("[data-grow]")).toHaveLength(3);
    second.unmount();
    const third = draw(<WeekCharts firstDay={false} native />);
    await loaded();
    expect(third.container.querySelector("[data-grow]")).toBeNull();
  });

  it("no bar grows with Movement off", async () => {
    vi.resetModules();
    localStorage.setItem("vuurtoren.practice.feel", JSON.stringify({ movement: false }));
    const fresh = await import("./Charts.js");
    const { ServicesProvider: Provider } = await import("../../services/context.js");
    const { container } = render(
      <QueryClientProvider client={new QueryClient()}>
        <Provider services={{ activityWeeks: async () => SOME } as unknown as AppServices}>
          <fresh.WeekCharts firstDay={false} native />
        </Provider>
      </QueryClientProvider>,
    );
    await loaded();
    expect(container.querySelector("[data-grow]")).toBeNull();
    localStorage.clear();
  });

  it("the last bar is this week so far", async () => {
    draw(<WeekCharts firstDay={false} native />);
    await loaded();
    const practice = bars("Practice per week");
    expect(practice).toHaveLength(12);
    expect(practice.filter((b) => b.hasAttribute("data-now"))).toEqual([practice[11]]);
    expect(chart("Practice per week")).toHaveTextContent("This week so far: 18");
    expect(chart("Practice per week")).toHaveTextContent(`${day("2026-09-28")}1,072 in 12 weeks`);
  });

  it("is named by its section, with the charts in order", async () => {
    draw(<WeekCharts firstDay={false} native />);
    await loaded();
    const section = screen.getByRole("region", { name: "Each week" });
    expect(
      within(section)
        .getAllByRole("heading", { level: 3 })
        .map((h) => h.textContent),
    ).toEqual(["Reviews per week", "Practice per week", "Reading per week"]);
  });

  it("1 card", async () => {
    draw(<WeekCharts firstDay={false} native />);
    await loaded();
    const [one, many] = bars("Reviews per week");
    expect(one).toHaveAttribute("title", `Week from ${day("2026-09-28")}: 1 card`);
    expect(many).toHaveAttribute("title", `Week from ${day("2026-10-05")}: 1,751 cards`);
    expect(chart("Reviews per week")).toHaveTextContent("1,811 in 12 weeks");
    expect(bars("Reading per week")[11]!.title).toMatch(/: 1 page$/);
    expect(bars("Practice per week")[11]!.title).toMatch(/: 18 exercises$/);
  });

  it("marks a week with nothing, so that only a week with something has a least height", async () => {
    draw(<WeekCharts firstDay={false} native />);
    await loaded();
    const [one, , none] = bars("Reviews per week");
    expect(one).not.toHaveAttribute("data-zero");
    expect(none).toHaveAttribute("data-zero");
  });

  it("each chart is also a table", async () => {
    draw(<WeekCharts firstDay={false} native />);
    const table = await screen.findByRole("table", { name: "Reviews per week" });
    expect([...table.querySelectorAll("th")].map((h) => h.textContent)).toEqual([
      "Week from",
      "Reviews",
    ]);
    expect(table.querySelectorAll("tbody tr")).toHaveLength(12);
    expect(table.querySelectorAll("tbody td")[3]).toHaveTextContent("1,751");
  });

  it("says in the table that the last week is this week so far", async () => {
    draw(<WeekCharts firstDay={false} native />);
    const table = await screen.findByRole("table", { name: "Practice per week" });
    const first = [...table.querySelectorAll("tbody td:first-child")].map((c) => c.textContent);
    expect(first[11]).toBe(`${day("2026-12-14")}, this week so far`);
    expect(first[10]).toBe(day("2026-12-07"));
  });

  it("draws each bar as high as its number beside the highest", async () => {
    draw(<WeekCharts firstDay={false} native />);
    await loaded();
    const height = (b: HTMLElement) => b.querySelector("i")!.style.getPropertyValue("--h");
    const practice = bars("Practice per week");
    // 72 and 108 exercises; 108 is the most.
    expect(height(practice[0]!)).toBe(String(72 / 108));
    expect(height(practice[8]!)).toBe("1");
  });

  it("says when there is nothing yet in a chart", async () => {
    draw(<WeekCharts firstDay={false} native />, { activityWeeks: async () => weeks({}) });
    await loaded();
    for (const none of ["No reviews yet", "No practice yet", "Nothing read yet"])
      expect(screen.getByText(none)).toBeInTheDocument();
  });

  it("one line for three empty charts", () => {
    const { container } = draw(<WeekCharts firstDay native />);
    expect(screen.getAllByText(EMPTY_LINE)).toHaveLength(1);
    expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(3);
    expect(container.querySelectorAll(".wchart--empty")).toHaveLength(3);
    expect(container.querySelector(".wchart-bar, table")).toBeNull();
    expect(container).not.toHaveTextContent("in 12 weeks");
  });

  it("no Reviews with Anki", async () => {
    const full = draw(<WeekCharts firstDay={false} native={false} />);
    await loaded();
    expect(screen.queryByRole("heading", { name: "Reviews per week" })).toBeNull();
    expect(screen.getAllByRole("table")).toHaveLength(2);
    full.unmount();
    draw(<WeekCharts firstDay native={false} />);
    expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(2);
  });

  it("asks again after a failure, and each chart says what it could not load", async () => {
    let fail = true;
    let calls = 0;
    draw(<WeekCharts firstDay={false} native />, {
      activityWeeks: async () => {
        calls++;
        if (fail) throw new Error("no log");
        return SOME;
      },
    });
    for (const what of ["reviews", "practice", "reading"])
      expect(
        await screen.findByText(`Your ${what} could not be loaded.`, { selector: "strong" }),
      ).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    expect(calls).toBe(1);
    fail = false;
    fireEvent.click(screen.getAllByRole("button", { name: "Try again" })[0]!);
    await loaded();
  });

  it("is read again with the other numbers of activity", async () => {
    const { client } = draw(
      <>
        <WeekCharts firstDay={false} native />
        <AddedChart firstDay={false} known={20} />
      </>,
    );
    await loaded();
    await screen.findByRole("table", { name: ADDED });
    expect(client.getQueryCache().findAll({ queryKey: ["activity"] })).toHaveLength(2);
  });
});

describe("the cards added", () => {
  it("is a line from 0 that ends at today's number", async () => {
    draw(<AddedChart firstDay={false} known={20} />);
    const table = await screen.findByRole("table", { name: ADDED });
    expect(chart(ADDED).querySelector(".wchart-line")!.getAttribute("d")).toMatch(/^M0,96L/);
    expect(chart(ADDED)).toHaveTextContent(`${day("2026-09-28")}Today: 1,533`);
    // A week ends each row; the 0 before the first week is none.
    expect(table.querySelectorAll("tbody tr")).toHaveLength(12);
    expect(table.querySelector("tbody tr:last-child")).toHaveTextContent(
      `${day("2026-12-15")}1,533`,
    );
  });

  it("places each point by its date, so a week of two days is narrow", async () => {
    // Monday, two Sundays, and today, a Tuesday: 15 days.
    const points = [
      { date: "2026-09-28", known: 0 },
      { date: "2026-10-04", known: 50 },
      { date: "2026-10-11", known: 100 },
      { date: "2026-10-13", known: 100 },
    ];
    draw(<AddedChart firstDay={false} known={20} />, { addedOverTime: async () => points });
    await screen.findByRole("table", { name: ADDED });
    expect(chart(ADDED).querySelector(".wchart-line")).toHaveAttribute(
      "d",
      "M0,96L120,53L260,10L300,10",
    );
    // Each point answers the mouse up to halfway to the next one.
    expect(
      [...chart(ADDED).querySelectorAll(".wchart-hit")].map((r) => [
        r.getAttribute("x"),
        r.getAttribute("width"),
      ]),
    ).toEqual([
      ["0", "60"],
      ["60", "130"],
      ["190", "90"],
      ["280", "20"],
    ]);
  });

  it("shows a week's number under the mouse", async () => {
    draw(<AddedChart firstDay={false} known={20} />);
    await screen.findByRole("table", { name: ADDED });
    const titles = [...chart(ADDED).querySelectorAll("title")].map((t) => t.textContent);
    expect(titles).toHaveLength(13);
    expect(titles.at(-1)).toBe(`${day("2026-12-15")}: 1,533 known`);
  });

  it("is left out below 20 known words", () => {
    const { container } = draw(<AddedChart firstDay={false} known={19} />);
    expect(container).toBeEmptyDOMElement();
  });

  it("is empty on the first day, with its line", () => {
    const { container } = draw(<AddedChart firstDay known={0} />);
    expect(screen.getByRole("heading", { level: 3, name: ADDED })).toBeInTheDocument();
    expect(screen.getByText(EMPTY_LINE)).toBeInTheDocument();
    expect(container.querySelector("svg, table")).toBeNull();
  });

  it("a failed chart leaves the others", async () => {
    const both = (
      <>
        <WeekCharts firstDay={false} native />
        <AddedChart firstDay={false} known={20} />
      </>
    );
    const one = draw(both, { addedOverTime: () => Promise.reject(new Error("no words")) });
    expect(
      await screen.findByText("The history could not be loaded.", { selector: "strong" }),
    ).toBeInTheDocument();
    expect(await loaded()).toBeInTheDocument();
    one.unmount();
    draw(both, { activityWeeks: () => Promise.reject(new Error("no log")) });
    expect(await screen.findByRole("table", { name: ADDED })).toBeInTheDocument();
    expect(screen.getAllByRole("alert")).toHaveLength(3);
  });
});
