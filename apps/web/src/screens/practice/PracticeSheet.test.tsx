/** Practice on a computer: the sheet, the Games shelf and the columns. */
import { createMemoryHistory } from "@tanstack/react-router";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { Slips } from "../../services/todayTypes.js";
import { studyChanged } from "../../services/studyWrites.js";
import type { AppServices } from "../../services/types.js";
import { layout } from "../../shell/testLayout.js";
import { clearLesson } from "../practiceReturn.js";
import { type Game, GamesShelf } from "./GamesShelf.js";

const never = () => new Promise<never>(() => undefined);
const slipOf = (...words: string[]) => ({ keys: words.map((w) => `${w}~noun`), words });
const MISTAKES = slipOf("de afspraak", "verhuizen", "het gesprek");
const MET = { ...slipOf("vers", "halen"), textId: "t1", title: "In de winkel" };
const MORE = { ...slipOf("de buurman", "meenemen"), usedToday: false };
const KNOWN = slipOf("de keuken", "vertellen");
const some = (o: Partial<Slips>) => async (): Promise<Slips> => ({
  mistakes: null,
  met: null,
  more: null,
  topics: [],
  ...o,
});

beforeEach(() => layout("computer"));
afterEach(() => {
  cleanup();
  clearLesson();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function open(more: Partial<AppServices> = {}, path = "/practice", native = true) {
  const services = {
    ...createMockServices({ latencyMs: 0, native, day: "normal" }),
    lessonSources: async () => ({ weak: null, tomorrow: [] }),
    ...more,
  } as AppServices;
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App services={services} history={history} />);
  return { services, history, user: userEvent.setup() };
}

const sheet = async () => {
  await screen.findByRole("heading", { level: 1 });
  return document.querySelector<HTMLElement>(".k-psheet")!;
};
const nextName = async (name: RegExp) =>
  within(await sheet()).findByRole("heading", { level: 2, name });

describe("the sheet of Practice", () => {
  it("has your mistakes with their words, and one button that starts them", async () => {
    const start = vi.fn(async () => []);
    const { user } = open({
      slips: some({ mistakes: MISTAKES, known: KNOWN, met: MET, more: MORE }),
      startPractice: start,
    });
    expect(await nextName(/^Your mistakes this week\s*3$/)).toBeVisible();
    const on = within(await sheet());
    for (const word of MISTAKES.words) expect(on.getByText(word).tagName).toBe("MARK");
    // They are not named a second time under it.
    const words = within(screen.getByRole("region", { name: "Words" }));
    expect(words.queryByText(/mistakes/)).toBeNull();
    expect(words.getByRole("button", { name: /^Words you know/ })).toBeVisible();
    // These are on Words.
    expect(
      screen.queryByText(/^(Words you met while reading|More new words|Learn new words)$/),
    ).toBeNull();
    await user.click(on.getByRole("button", { name: "Practice these words" }));
    await waitFor(() =>
      expect(start).toHaveBeenCalledWith(expect.objectContaining({ keys: MISTAKES.keys })),
    );
  });

  it("without mistakes it has the words you know, which starts their lesson", async () => {
    const start = vi.fn(async () => []);
    const { user } = open({
      slips: some({ known: KNOWN, met: MET, more: MORE }),
      startKnownWords: start,
    });
    expect(await nextName(/^Words you know\s*2$/)).toBeVisible();
    await user.click(within(await sheet()).getByRole("button", { name: "Practice these words" }));
    await waitFor(() => expect(start).toHaveBeenCalled());
  });

  it("with no words at all it has only its title", async () => {
    open({ slips: some({}) });
    await waitFor(() =>
      expect(document.querySelector(".pr-wait, .pg-group .k-skeleton")).toBeNull(),
    );
    expect(within(await sheet()).queryByRole("heading", { level: 2 })).toBeNull();
    expect((await sheet()).querySelector(".k-psheet-next")).toBeEmptyDOMElement();
  });

  it("holds its place while it is read, and not after a visit that had nothing", async () => {
    open({ slips: never });
    await waitFor(async () =>
      expect((await sheet()).querySelector(".pr-wait")).toHaveAttribute("aria-hidden", "true"),
    );
    cleanup();
    localStorage.setItem("vuurtoren.practice.place.next.computer", "0");
    open({ slips: never });
    expect((await sheet()).querySelector(".pr-wait")).toBeNull();
  });

  it("says on the sheet that the lesson failed, with another try", async () => {
    const start = vi.fn(async () => {
      throw new Error("no");
    });
    const { user } = open({ slips: some({ mistakes: MISTAKES }), startPractice: start });
    await nextName(/mistakes/);
    const on = within(await sheet());
    await user.click(on.getByRole("button", { name: "Practice these words" }));
    expect(await on.findByText("The lesson could not be prepared.")).toBeVisible();
    await user.click(on.getByRole("button", { name: /try again/i }));
    await waitFor(() => expect(start).toHaveBeenCalledTimes(2));
  });

  it("takes a press only when its number is of now", async () => {
    let reads = 0;
    const { user, history } = open({
      slips: async () => (reads++ ? never() : some({ mistakes: MISTAKES })()),
    });
    await nextName(/mistakes/);
    await user.click(screen.getByRole("link", { name: "Exam" }));
    await screen.findByRole("heading", { level: 1, name: "Exam" });
    // Something was written meanwhile.
    studyChanged();
    history.back();
    await nextName(/mistakes/);
    await waitFor(() => expect(reads).toBe(2));
    expect(
      within(await sheet()).getByRole("button", { name: "Practice these words" }),
    ).toHaveAttribute("aria-disabled", "true");
  });

  it("says there that the words can't be read, once, with Try again", async () => {
    let away = true;
    const { user } = open({
      slips: async () => {
        if (away) throw new Error("no");
        return some({ mistakes: MISTAKES })();
      },
    });
    const on = within(await sheet());
    expect(await on.findByRole("alert")).toHaveTextContent("The words could not be loaded.");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    away = false;
    await user.click(on.getByRole("button", { name: "Try again" }));
    expect(await nextName(/mistakes/)).toBeVisible();
  });

  it("has the day beside its title, and not with words in Anki", async () => {
    open();
    const day = await within(await sheet()).findByRole("link", { name: /to practice today/ });
    expect(day).toHaveAttribute("href", "/");
    cleanup();
    open({}, "/practice", false);
    await nextName(/./);
    expect(within(await sheet()).queryByRole("link")).toBeNull();
    expect(screen.queryByText(/^(More|Learn) new words/)).toBeNull();
  });

  it("names the way to Today while the day is still read", async () => {
    open({ today: never });
    expect(await within(await sheet()).findByRole("link", { name: "Open Today" })).toHaveAttribute(
      "href",
      "/",
    );
  });

  it("with nothing to practice yet it has the story to read, and no games", async () => {
    open({
      slips: some({}),
      practiceOverview: async () => ({
        due: 0,
        dueBySkill: {},
        newAvailable: 0,
        learned: 0,
        bySkill: { recognition: 0, recall: 0, form: 0, gender: 0, listening: 0 },
        lastSession: null,
      }),
    });
    expect(await nextName(/^Nothing to practice yet$/)).toBeVisible();
    expect(await within(await sheet()).findByRole("button", { name: /^Read / })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Games" })).toBeNull();
  });

  it("after a visit with nothing to practice, waits before it shows Games and Exercises", async () => {
    const overview = async () => ({
      due: 0,
      dueBySkill: {},
      newAvailable: 0,
      learned: 0,
      bySkill: { recognition: 0, recall: 0, form: 0, gender: 0, listening: 0 },
      lastSession: null,
    });
    const groups = () => [...document.querySelectorAll(".pg-group h2")].map((h) => h.textContent);
    open({ slips: some({}), practiceOverview: overview });
    await nextName(/^Nothing to practice yet$/);
    cleanup();
    open({ slips: some({}), practiceOverview: never });
    await waitFor(() => expect(groups()).toContain("Grammar"));
    expect(groups()).toEqual(["Grammar"]);
    cleanup();
    // With words again they are there at once, on this visit and the next.
    open({ slips: some({ mistakes: MISTAKES }), practiceOverview: never });
    await nextName(/mistakes/);
    expect(groups()).toContain("Games");
    cleanup();
    open({ slips: never, practiceOverview: never });
    await screen.findByRole("region", { name: "Games" });
    expect(groups()).toContain("Exercises");
  });

  it("hides the words on it while their number is known to be wrong", async () => {
    let reads = 0;
    const { user } = open({
      slips: async () => (reads++ ? never() : some({ mistakes: MISTAKES })()),
      // An empty lesson marks the words as old, and they are read once more.
      startPractice: async () => [],
    });
    await nextName(/mistakes/);
    await user.click(within(await sheet()).getByRole("button", { name: "Practice these words" }));
    await waitFor(async () =>
      expect((await sheet()).querySelector(".pr-next")).toHaveAttribute("data-held", "hidden"),
    );
    expect((await sheet()).querySelector(".pr-next")).toHaveAttribute("aria-hidden", "true");
  });

  it("is not there on a phone, and nothing of it is", async () => {
    layout("phone");
    open({ slips: some({ mistakes: MISTAKES }) });
    expect(await screen.findByRole("button", { name: /^Your mistakes this week/ })).toBeVisible();
    expect(document.querySelector(".k-psheet, .gm, .pr-cols")).toBeNull();
    expect(screen.queryByRole("button", { name: "Practice these words" })).toBeNull();
  });
});

describe("under the sheet of Practice", () => {
  it("has the games first, then words, grammar and exercises", async () => {
    open();
    await nextName(/./);
    await waitFor(() =>
      expect([...document.querySelectorAll(".pg-group h2")].map((h) => h.textContent)).toEqual([
        "Games",
        "Words",
        "Grammar",
        "Exercises",
      ]),
    );
  });

  it("Match the pairs starts from its shelf, and says there when it is empty", async () => {
    const start = vi.fn(async () => []);
    const { user } = open({ startPractice: start });
    const games = within(await screen.findByRole("region", { name: "Games" }));
    await user.click(games.getByRole("button", { name: /^Match the pairs/ }));
    await waitFor(() =>
      expect(start).toHaveBeenCalledWith(expect.objectContaining({ kinds: ["pairs"] })),
    );
    expect(await games.findByRole("status")).toBeVisible();
  });

  it("Words keeps the way to all your words when its only words are on the sheet", async () => {
    open({ slips: some({ mistakes: MISTAKES }) });
    await nextName(/mistakes/);
    const words = within(screen.getByRole("region", { name: "Words" }));
    const all = words.getByRole("link", { name: "All your words" });
    expect(all).toHaveClass("k-rowlink");
    expect(all).toHaveAttribute("href", "/words");
  });

  it("Back tomorrow stays when no words can be chosen", async () => {
    open({
      slips: some({ met: MET, more: MORE }),
      lessonSources: async () => ({ weak: null, tomorrow: ["halen"] }),
    });
    const words = within(await screen.findByRole("region", { name: "Words" }));
    expect(await words.findByText("Back tomorrow")).toBeVisible();
    expect(await words.findByRole("link", { name: "All your words" })).toHaveClass("k-rowlink");
  });

  it("says mistakes for the weak topic, as the sheet does", async () => {
    open({
      lessonSources: async () => ({ weak: { topic: "de-het", misses: 3 }, tomorrow: ["halen"] }),
      topicPracticeReady: async () => true,
    });
    expect(await screen.findByRole("link", { name: /3 mistakes this week/ })).toBeVisible();
    expect(screen.getByText("Back tomorrow")).toBeVisible();
  });
});

describe("the Games shelf", () => {
  const games = (n: number): Game[] =>
    Array.from({ length: n }, (_, i) => ({ id: `g${i}`, title: `Game ${i}`, art: null }));
  const shelf = (n: number) =>
    render(<GamesShelf games={games(n)} onPlay={() => {}} busy={null} said={() => null} />);

  it.each([1, 2])("gives %i game its whole width", (n) => {
    shelf(n);
    expect(screen.getAllByRole("button", { name: /^Game \d Play$/ })).toHaveLength(n);
    expect(document.querySelector(".gm-g")).toHaveAttribute("data-few");
  });
  it("sets 8 games beside each other", () => {
    shelf(8);
    expect(screen.getAllByRole("button", { name: /^Game \d$/ })).toHaveLength(8);
    expect(document.querySelector(".gm-g")).not.toHaveAttribute("data-few");
  });
});

describe("named words on a computer", () => {
  it("stand on the sheet, lit, with Start", async () => {
    const start = vi.fn(async () => []);
    const { user } = open({ startPractice: start }, "/practice?words=afspraak,halen");
    expect(
      await screen.findByRole("heading", { level: 1, name: "Practice these words" }),
    ).toBeVisible();
    const on = within(await sheet());
    expect(on.getByRole("heading", { level: 2, name: "2 words" })).toBeVisible();
    expect(on.getByText("afspraak").tagName).toBe("MARK");
    expect(on.getByRole("link", { name: "Open Today" })).toBeVisible();
    await user.click(on.getByRole("button", { name: /^Start, 2 words/ }));
    await waitFor(() => expect(start).toHaveBeenCalled());
  });
});
