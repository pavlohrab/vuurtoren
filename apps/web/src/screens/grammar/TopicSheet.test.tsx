/** A topic's page on a computer: what stands on its sheet, its two columns and its foot. */
import { createMemoryHistory } from "@tanstack/react-router";
import { cleanup, configure, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { grammarTopic } from "@app/content";
import { type TopicScore, topicScore } from "@app/core";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";
import { layout } from "../../shell/testLayout.js";

beforeAll(async () => {
  configure({ asyncUtilTimeout: 5000 });
  await import("./Grammar.js");
}, 30_000);
vi.setConfig({ testTimeout: 20_000 });
beforeEach(() => layout("computer"));
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

const ASKS =
  "You master this topic when at least 80% of your answers are right. It takes 10 answers or more, and only your last 20 answers count.";
const never = () => new Promise<never>(() => undefined);
const score = (right: number, answers: number, state: TopicScore["state"] = "in-progress") => ({
  "separable-verbs": {
    state,
    answers,
    window: Math.min(answers, 20),
    right,
    percent: Math.round((right / Math.min(answers, 20)) * 100),
    lastAt: 1,
    refreshDue: false,
    refreshOn: null,
    inProgressSince: null,
  } satisfies TopicScore,
});
const scored = (...args: Parameters<typeof score>): Partial<AppServices> => ({
  grammarScores: async () => score(...args),
});

function open(id = "separable-verbs", more: Partial<AppServices> = {}, from?: string) {
  const services = {
    ...createMockServices({ latencyMs: 0 }),
    grammarScores: async () => ({}),
    topicPracticeReady: async () => true,
    ...more,
  } as AppServices;
  const path = `/grammar/${id}`;
  const history = createMemoryHistory({ initialEntries: from ? [from, path] : [path] });
  render(<App services={services} history={history} />);
  return { history, user: userEvent.setup() };
}
const sheet = async (name = "Separable verbs") => {
  await screen.findByRole("heading", { level: 1, name });
  return within(document.querySelector<HTMLElement>(".k-psheet")!);
};
const text = () => document.querySelector(".k-psheet")!.textContent;

describe("the sheet of a topic", () => {
  it("has an example with its words lit, its English, the level and one button", async () => {
    open();
    const s = await sheet();
    expect(await s.findByRole("link", { name: "Practice this topic" })).toHaveAttribute(
      "href",
      "/grammar/separable-verbs/practice",
    );
    expect(document.querySelector(".k-psheet .k-nx-line")).toHaveTextContent(
      "Ik sta elke dag om zeven uur op.",
    );
    expect([...document.querySelectorAll(".k-psheet .k-lit")].map((e) => e.textContent)).toEqual([
      "sta",
      "op",
    ]);
    expect(s.getByText("I get up at seven every day.")).toBeVisible();
    expect(text()).toContain("A2, Verbs");
    expect(document.querySelectorAll(".k-btn--primary")).toHaveLength(1);
    // The example is on the page once.
    const examples = screen.getByRole("heading", { name: "Examples" }).closest("section")!;
    expect(within(examples).queryByText("I get up at seven every day.")).toBeNull();
    expect(within(examples).getAllByRole("listitem")).toHaveLength(
      grammarTopic("separable-verbs")!.examples.length - 1,
    );
  });

  it("says the score and what mastering asks", async () => {
    open("separable-verbs", scored(14, 20));
    const s = await sheet();
    expect(await s.findByText("70% right")).toBeVisible();
    expect(s.getByText("of your last 20 answers")).toBeVisible();
    expect(s.getByText(ASKS)).toBeVisible();
    expect(document.querySelector<HTMLElement>(".k-psheet .k-share i")!.style.width).toBe("70%");
  });

  it("asks for 10 answers first, also with every answer right", async () => {
    open("separable-verbs", scored(9, 9));
    let s = await sheet();
    expect(await s.findByText("100% right")).toBeVisible();
    expect(s.getByText("of your last 9 answers")).toBeVisible();
    expect(s.getByText(ASKS)).toBeVisible();
    cleanup();
    open();
    s = await sheet();
    expect(await s.findByText("Not practiced yet")).toBeVisible();
    expect(s.getByText(ASKS)).toBeVisible();
  });

  it("says in words whether the only answer was right", async () => {
    for (const [right, said] of [
      [1, "Your last answer was right"],
      [0, "Your last answer was wrong"],
    ] as const) {
      open("separable-verbs", scored(right, 1));
      const s = await sheet();
      expect(await s.findByText(said)).toBeVisible();
      expect(s.queryByText(/% right/)).toBeNull();
      expect(s.getByText(ASKS)).toBeVisible();
      cleanup();
    }
  });

  it("asks for what the score asks, at every number of answers", async () => {
    open();
    const asks = (await (await sheet()).findByText(/^You master/)).textContent!;
    // The numbers of the sentence itself.
    const share = Number(/at least (\d+)%/.exec(asks)![1]);
    const least = Number(/(\d+) answers or more/.exec(asks)![1]);
    const last = Number(/your last (\d+) answers count/.exec(asks)![1]);
    for (const n of [0, 1, 9, 10, 14, 19, 20, 21, 35])
      for (let wrong = 0; wrong <= n; wrong++) {
        // The wrong ones first, so the topic is not mastered on the way and lost again.
        const answers = Array.from({ length: n }, (_, i) => ({ correct: i >= wrong, at: i }));
        const counted = answers.slice(-last);
        const said =
          n >= least && counted.filter((a) => a.correct).length * 100 >= share * counted.length;
        expect(topicScore(answers, n).state === "mastered", `${n - wrong} of ${n}`).toBe(said);
      }
  });

  it("says that the topic is mastered", async () => {
    open("separable-verbs", scored(17, 20, "mastered"));
    const s = await sheet();
    expect(await s.findByText("Mastered")).toBeVisible();
    expect(s.getByText("85% right")).toBeVisible();
    expect(s.getByText("17 of your last 20 answers")).toBeVisible();
    expect(s.queryByText(/^You master/)).toBeNull();
  });

  it("has no button for a topic without exercises", async () => {
    open("word-formation");
    const s = await sheet(grammarTopic("word-formation")!.title);
    expect(s.getByText("Only to read")).toBeVisible();
    expect(s.queryByRole("link", { name: /^Practice/ })).toBeNull();
    expect(s.queryByText(/^You master|^Not practiced/)).toBeNull();
  });

  it("says why there is no practice, in the place of the button", async () => {
    open("separable-verbs", { topicPracticeReady: async () => false });
    const s = await sheet();
    expect(await s.findByText(/This topic needs more sentences/)).toBeVisible();
    expect(s.queryByRole("link", { name: /^Practice/ })).toBeNull();
  });

  it("keeps the places of the button and the score while they are looked for", async () => {
    open("separable-verbs", { topicPracticeReady: never, grammarScores: never });
    await sheet();
    expect(document.querySelector(".k-psheet .grammar-practice-wait")).toHaveClass("k-btn--lg");
    expect(document.querySelector(".k-psheet .topic-score")).toBeEmptyDOMElement();
    expect(text()).not.toMatch(/Not practiced|You master/);
  });

  it("says that the scores could not be loaded, and tries again", async () => {
    let fails = true;
    const { user } = open("separable-verbs", {
      grammarScores: async () => {
        if (fails) throw new Error("no");
        return score(14, 20);
      },
    });
    const s = await sheet();
    expect(
      await s.findByText("Your grammar scores could not be loaded.", undefined, { timeout: 15000 }),
    ).toBeVisible();
    fails = false;
    await user.click(s.getByRole("button", { name: "Try again" }));
    expect(await s.findByText("70% right")).toBeVisible();
  });

  it("says how many times your texts have the topic", async () => {
    open("separable-verbs", {
      grammarOverview: async () =>
        ({
          counts: { "separable-verbs": 3 },
          textCounts: { "separable-verbs": 2 },
          texts: 2,
          missing: 0,
        }) as never,
    });
    await sheet();
    await waitFor(() => expect(text()).toContain("A2, Verbs, seen 3 times in 2 texts of yours"));
  });
});

describe("a topic under its sheet", () => {
  it("has the explanation with the pattern left, and the rest right", async () => {
    open();
    await sheet();
    const [left, right] = [...document.querySelectorAll<HTMLElement>(".topic-cols > *")];
    expect(within(left!).getByText(grammarTopic("separable-verbs")!.summary)).toBeVisible();
    expect(within(left!).getByRole("figure", { name: "Pattern" })).toBeVisible();
    await within(right!).findByRole("heading", { name: "Examples from your reading" });
    const names = within(right!).getAllByRole("heading", { level: 2 });
    expect(names.map((h) => h.textContent)).toEqual([
      "Examples",
      "Examples from your reading",
      "More examples",
      "Common mistakes",
      "Related topics",
    ]);
    expect(within(right!).getByText(/^Sources:/)).toBeVisible();
    const pager = screen.getByRole("navigation", { name: "Learning path" });
    expect(right!.contains(pager)).toBe(false);
    expect(within(pager).getAllByRole("link")).toHaveLength(2);
  });

  it("goes back to Grammar", async () => {
    const { history, user } = open("separable-verbs", {}, "/grammar");
    await user.click((await sheet()).getByRole("link", { name: "Grammar" }));
    await waitFor(() => expect(history.location.pathname).toBe("/grammar"));
  });

  it("stands on a sheet for an unknown topic too", async () => {
    open("nope");
    expect(await screen.findByText("This topic was not found")).toBeVisible();
    expect(document.querySelector(".page > .k-psheet h1")).toHaveTextContent("Grammar");
    expect(screen.getByRole("link", { name: "All grammar topics" })).toBeVisible();
  });
});
