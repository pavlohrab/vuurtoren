/** Grammar on a computer: the next topic on the sheet, and the levels under it. */
import { createMemoryHistory } from "@tanstack/react-router";
import { cleanup, configure, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { curriculum, grammarTopic, grammarTopics } from "@app/content";
import type { TopicScore } from "@app/core";
import { App } from "../../App.js";
import { goalTopics } from "../../services/liveRoute.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";
import { layout } from "../../shell/testLayout.js";
import { PRACTICE_NEEDS_SERVER, ServerUnreachableError } from "../../services/errors.js";
import { topicsToPractise } from "./Grammar.js";
import { nextTopics } from "./GrammarNext.js";
import { litSpans, sheetExample } from "./topicExample.js";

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

const never = () => new Promise<never>(() => undefined);
const score = (state: TopicScore["state"], percent: number, lastAt = 1): TopicScore => ({
  state,
  answers: 20,
  window: 20,
  right: percent / 5,
  percent,
  lastAt,
  refreshDue: false,
  refreshOn: null,
  inProgressSince: null,
});
const SCORES = {
  "present-tense": score("mastered", 95),
  "separable-verbs": score("in-progress", 70),
  "perfect-tense": score("mastered", 90),
};
const named = (...ids: string[]) => ({
  slips: async () => ({
    met: null,
    mistakes: null,
    more: null,
    topics: ids.map((id) => ({ id, title: id, percent: 70, state: "progress" as const })),
  }),
});

function open(more: Partial<AppServices> = {}) {
  const services = {
    ...createMockServices({ latencyMs: 0 }),
    grammarScores: async () => SCORES,
    topicPracticeReady: async () => true,
    ...named("separable-verbs"),
    ...more,
  } as AppServices;
  const history = createMemoryHistory({ initialEntries: ["/grammar"] });
  render(<App services={services} history={history} />);
  return { history, services, user: userEvent.setup() };
}
const sheet = async () => {
  await screen.findByRole("heading", { level: 1, name: "Grammar" });
  return within(document.querySelector<HTMLElement>(".k-psheet")!);
};
const level = async (name: string) =>
  (await screen.findByRole("heading", { level: 2, name })).closest("section")!;

describe("the sheet of Grammar", () => {
  it("has the topic that Practice names first, its score, an example and one button", async () => {
    open();
    const s = await sheet();
    expect(await s.findByRole("heading", { level: 2, name: "Separable verbs" })).toBeVisible();
    expect(s.getByText("Next for you, 70% right")).toBeVisible();
    expect([...document.querySelectorAll(".k-psheet .k-lit")].map((e) => e.textContent)).toEqual([
      "sta",
      "op",
    ]);
    expect(s.getByRole("link", { name: "Practice this topic" })).toHaveAttribute(
      "href",
      "/grammar/separable-verbs/practice",
    );
    expect(document.querySelectorAll(".k-psheet .k-btn--primary")).toHaveLength(1);
    expect(await s.findByRole("link", { name: "Practice grammar" })).toBeVisible();
  });

  it("offers to read about the topic when none has its exercises", async () => {
    open({ topicPracticeReady: async () => false });
    expect(
      await (await sheet()).findByRole("link", { name: "Read about this topic" }),
    ).toHaveAttribute("href", "/grammar/separable-verbs");
    expect(document.querySelector(".grammar-said")).toHaveTextContent(/^$/);
  });

  it("says why there is no practice when the server can't be reached", async () => {
    const { user } = open({
      topicPracticeReady: async () => Promise.reject(new ServerUnreachableError()),
    });
    expect(await screen.findByText(PRACTICE_NEEDS_SERVER, {}, { timeout: 15_000 })).toHaveClass(
      "grammar-said",
    );
    expect(
      await (await sheet()).findByRole("link", { name: "Read about this topic" }),
    ).toBeVisible();
    // A search says its number there.
    await user.type(screen.getByRole("searchbox"), "separable");
    expect(document.querySelector(".grammar-said")).toHaveTextContent(/^\d+ topics?$/);
  });

  it("has only its words on Practice grammar, and opens the topic seen most", async () => {
    const { services } = open();
    const [most] = topicsToPractise(curriculum(), await services.grammarOverview());
    expect(most!.id).not.toBe("separable-verbs");
    const go = await (await sheet()).findByRole("link", { name: "Practice grammar" });
    expect(go).toHaveAttribute("href", `/grammar/${most!.id}/practice`);
    expect(go).toHaveAttribute("title", most!.title);
  });

  it("passes over a named topic that has no exercises", async () => {
    open({
      ...named("separable-verbs", "conjunctions"),
      topicPracticeReady: async ({ topicId }) => topicId !== "separable-verbs",
    });
    const s = await sheet();
    expect(
      await s.findByRole("heading", { level: 2, name: grammarTopic("conjunctions")!.title }),
    ).toBeVisible();
    expect(s.getByRole("link", { name: "Practice this topic" })).toHaveAttribute(
      "href",
      "/grammar/conjunctions/practice",
    );
  });

  it("offers a topic of the learner's level when the named ones have no exercises", async () => {
    const no = ["te-infinitive", "relative-pronouns", "passive"];
    const mock = createMockServices({ latencyMs: 0 });
    open({
      ...named(...no),
      grammarScores: async () => ({}),
      route: async () => {
        const route = await mock.route();
        return { ...route, current: { ...route.current, stop: "B1" as const } };
      },
      topicPracticeReady: async ({ topicId }) => !no.includes(topicId!),
    });
    const go = await (await sheet()).findByRole("link", { name: "Practice this topic" });
    expect(grammarTopic(go.getAttribute("href")!.split("/")[2]!)!.level).toBe("B1");
  });

  it("offers to read after 3 seconds without an answer, and keeps that button", async () => {
    let answer: (ready: boolean) => void = () => undefined;
    const ready = new Promise<boolean>((done) => (answer = done));
    const { history } = open({ topicPracticeReady: () => ready });
    const s = await sheet();
    await waitFor(() => expect(document.querySelector(".k-psheet[aria-busy]")).not.toBeNull());
    const read = await s.findByRole("link", { name: "Read about this topic" }, { timeout: 4500 });
    expect(read).toHaveAttribute("href", "/grammar/separable-verbs");
    answer(true);
    // "Practice grammar" shows that the page has the answer.
    expect(await s.findByRole("link", { name: /^Practice grammar/ })).toBeVisible();
    expect(s.getByRole("link", { name: "Read about this topic" })).toBeVisible();
    expect(s.queryByRole("link", { name: "Practice this topic" })).toBeNull();
    history.push("/words");
    await screen.findByRole("heading", { level: 1, name: "Words" });
    history.push("/grammar");
    expect(await (await sheet()).findByRole("link", { name: "Practice this topic" })).toBeVisible();
  });

  it("offers to read when the topics of Practice never come", async () => {
    open({ slips: never });
    expect(
      await (
        await sheet()
      ).findByRole("link", { name: "Read about this topic" }, { timeout: 4500 }),
    ).toBeVisible();
  });

  it("waits as high as the sheet was last time", async () => {
    localStorage.setItem("vuurtoren.practice.place.grammar", "131");
    open({ slips: never });
    await sheet();
    expect(document.querySelector<HTMLElement>(".k-psheet .k-nx")!.parentElement).toHaveStyle({
      height: "131px",
    });
  });

  it("waits with quiet bars, and has no topic before it is known", async () => {
    open({ slips: never });
    const s = await sheet();
    expect(document.querySelector(".k-psheet")).toHaveAttribute("aria-busy", "true");
    expect(s.queryByRole("heading", { level: 2 })).toBeNull();
    // The list does not wait.
    expect(within(await level("A2")).getByText("Separable verbs")).toBeVisible();
  });

  it("goes on without the topics of Practice, and says when the scores can't be read", async () => {
    let fail = true;
    const { user } = open({
      slips: async () => Promise.reject(new Error("no")),
      grammarScores: async () => {
        if (fail) throw new Error("no");
        return SCORES;
      },
    });
    const s = await sheet();
    expect(
      await s.findByText(/Your grammar scores could not be loaded/, {}, { timeout: 15_000 }),
    ).toBeVisible();
    expect(await s.findByText("Next for you")).toBeVisible();
    fail = false;
    await user.click(s.getByRole("button", { name: /try again/i }));
    await waitFor(() => expect(s.queryByText(/could not be loaded/)).toBeNull());
    expect(await within(await level("A2")).findByText("70% right")).toBeVisible();
  });
});

describe("the next topic on a phone", () => {
  it("is the one that a computer has on its sheet, in its row", async () => {
    layout("phone");
    open();
    const row = (await screen.findByText(/^Next for you/)).closest(".k-rowlink")!;
    expect(row).toHaveTextContent("Separable verbs");
    expect(screen.queryByRole("link", { name: "Practice this topic" })).toBeNull();
  });
});

describe("which topic comes next", () => {
  const ids = (t: { id: string }[]) => t.map((x) => x.id);
  const path = curriculum();
  const all = [
    ...goalTopics("A1"),
    ...goalTopics("A2"),
    ...goalTopics("B1"),
    ...goalTopics("B2"),
    "er-combined",
  ];

  it("is one of Practice, then the open ones of the path, then the mastered ones", () => {
    const got = ids(nextTopics(["separable-verbs", "perfect-tense"], path, SCORES, "A2"));
    expect(got[0]).toBe("separable-verbs");
    expect(got.slice(-2).sort()).toEqual(["perfect-tense", "present-tense"]);
    expect([...got].sort()).toEqual([...all].sort());
  });

  it("comes from the learner's level first, then the levels before it, then those after", () => {
    const got = nextTopics(["passive"], path, {}, "B1");
    expect(got[0]!.id).toBe("passive");
    expect([...new Set(got.slice(1).map((t) => t.level))]).toEqual(["B1", "A1", "A2", "B2", "C1"]);
    // Mastered ones of the own level come after the open ones of every level.
    const some = nextTopics([], path, { passive: score("mastered", 90) }, "B1");
    expect(some.at(-1)!.id).toBe("passive");
  });

  it("with everything mastered is the one practiced longest ago", () => {
    const done = Object.fromEntries(
      all.map((id) => [id, score("mastered", 90, id === "negation" ? 1 : 2)]),
    );
    expect(ids(nextTopics([], path, done, "A1"))[0]).toBe("negation");
  });
});

describe("the levels under the sheet", () => {
  it("stand by topic when that was chosen last", async () => {
    const { user } = open();
    await level("A1");
    await user.click(screen.getByRole("tab", { name: "By topic" }));
    expect(await level("Word order")).toBeVisible();
    cleanup();
    open();
    expect(await level("Word order")).toBeVisible();
    expect(screen.getByRole("tab", { name: "By topic" })).toHaveAttribute("aria-selected", "true");
    expect(screen.queryByRole("heading", { level: 2, name: "A1" })).toBeNull();
  });

  it("are at the same place with the same search after Back from a topic", async () => {
    const { history, user } = open();
    await level("A2");
    await user.type(screen.getByRole("searchbox"), "separable");
    const row = within(await level("A2")).getByText("Separable verbs");
    let top = 0;
    const place = { get: () => top, set: (v: number) => (top = v), configurable: true };
    const main = row.closest("main")!;
    Object.defineProperty(main, "scrollTop", place);
    main.scrollTop = 640;
    await user.click(row);
    await screen.findByRole("heading", { level: 1, name: "Separable verbs" });
    main.scrollTop = 0;
    history.back();
    await screen.findByRole("heading", { level: 1, name: "Grammar" });
    expect(screen.getByRole("searchbox")).toHaveValue("separable");
    await waitFor(() => expect(top).toBe(640));
  });

  it("count the mastered topics as Progress does", async () => {
    open();
    const a2 = goalTopics("A2");
    const have = a2.filter((id) => SCORES[id as keyof typeof SCORES]?.state === "mastered").length;
    const at = within(await level("A2"));
    expect(await at.findByText(`${have} of ${a2.length} mastered`)).toBeVisible();
    // A search does not change the level's count.
    await userEvent.type(screen.getByRole("searchbox"), "separable");
    expect(within(await level("A2")).getByText(`${have} of ${a2.length} mastered`)).toBeVisible();
    // The page's own status, not one of the shell.
    expect(document.querySelector(".grammar-said")).toHaveTextContent(/^\d+ topics?$/);
  });

  it("have a tick, a bar with the share, or no practice yet, and how often a topic was seen", async () => {
    open();
    const row = async (id: string) => {
      const title = grammarTopic(id)!.title;
      const at = await level(grammarTopic(id)!.level);
      return within(at).getByText(title).closest("a") as HTMLElement;
    };
    const sep = await row("separable-verbs");
    expect(await within(sep).findByText("70% right")).toBeVisible();
    expect(await within(sep).findByText("Seen 4 times")).toBeVisible();
    expect(sep.querySelector<HTMLElement>(".k-share > i")!.style.width).toBe("70%");
    const done = await row("perfect-tense");
    expect(within(done).getByText("Mastered")).toBeVisible();
    expect(done.querySelector(".k-share")).toBeNull();
    expect(within(await row("inversion")).getByText("Not practiced yet")).toBeVisible();
    // No exercises: the words of its own page.
    expect((await row("time-manner-place")).querySelector(".k-row-end")).toHaveTextContent(
      /^No exercises$/,
    );
  });

  it("say on the first day that a text shows which topics it uses", async () => {
    open({
      grammarScores: async () => ({}),
      grammarOverview: async () => ({ counts: {}, textCounts: {}, texts: 0, missing: 0 }),
    });
    expect(await screen.findByText(/^Open one of your texts to see/)).toBeVisible();
    expect(await within(await level("A1")).findByText(/^0 of \d+ mastered$/)).toBeVisible();
  });
});

describe("the example on a sheet", () => {
  it("has the places of the marked words", () => {
    expect(litSpans("Ik **sta** om zeven uur **op**.")).toEqual({
      text: "Ik sta om zeven uur op.",
      spans: [
        [3, 6],
        [20, 22],
      ],
    });
  });

  it("is there for every topic, with a lit word and no marks left", () => {
    for (const t of grammarTopics()) {
      const e = sheetExample(t)!;
      expect(e.spans.length, t.id).toBeGreaterThan(0);
      expect(e.text, t.id).not.toMatch(/[*_`]/);
    }
  });
});
