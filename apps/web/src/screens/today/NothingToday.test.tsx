/** A day with nothing to do, words that are in Anki, and Enter on Today. */
import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AppServices, TodayView } from "../../services/types.js";
import { TODAY_KEY } from "../../todayQuery.js";
import { startNext } from "./startNext.js";
import { demo, renderApp, viewOf } from "./testKit.js";

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});

const main = () => within(screen.getByRole("main"));
const noNewWords = async () => ({ met: null, mistakes: null, more: null, topics: [] });
const common = () => ({ ...demo({ day: "none" }), commonWordsAgain: async () => true });

describe("a day with nothing to do", () => {
  it("says so and offers ten new words", async () => {
    renderApp("/", demo({ day: "none" }));
    expect(await screen.findByRole("heading", { name: "No exercises today" })).toBeVisible();
    expect(await screen.findByRole("link", { name: "Learn 10 new words" })).toHaveAttribute(
      "href",
      "/review?more=new&from=today",
    );
    expect(main().queryByRole("link", { name: "Practice" })).toBeNull();
    expect(document.querySelectorAll(".k-btn--primary").length).toBeLessThanOrEqual(1);
  });

  it("nothing due and no new words left: the way to Practice", async () => {
    renderApp("/", { ...demo({ day: "none" }), slips: noNewWords, tomorrowDue: async () => null });
    expect(await screen.findByText("No exercises today")).toBeVisible();
    expect(await main().findByRole("link", { name: "Practice" })).toHaveAttribute(
      "href",
      "/practice",
    );
  });

  it("without the common words: they are added, and their lesson opens", async () => {
    const services = common();
    const calls: string[] = [];
    const add = vi.fn((...args: Parameters<AppServices["addStarterLevels"]>) => {
      calls.push("add");
      return services.addStarterLevels(...args);
    });
    // Today's own look makes the empty list anew; Start would keep it.
    const today = () => {
      calls.push("today");
      return services.today();
    };
    const app = renderApp("/", { ...services, today, addStarterLevels: add });
    const offer = await screen.findByRole("button", {
      name: "Start with the most common A1 words",
    });
    expect(screen.queryByRole("link", { name: "Learn 10 new words" })).toBeNull();
    const atLeaving: string[] = [];
    app.history.subscribe(() => {
      if (atLeaving.length === 0) atLeaving.push(...calls.slice(calls.indexOf("add")));
    });
    await userEvent.dblClick(offer);
    await waitFor(() => expect(atLeaving).not.toHaveLength(0));
    expect(atLeaving).toContain("today");
    expect(add).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["A1", undefined, 1],
    ["A2", 3, 3],
    ["B1", 5, 5],
    ["B2", 8, 8],
  ] as const)("the common words are named by their level, %s", async (level, starterFrom, from) => {
    const services = common();
    const add = vi.fn(services.addStarterLevels);
    const languageProfile = async () => ({
      ...(await services.languageProfile())!,
      ...(starterFrom ? { starterFrom } : {}),
    });
    renderApp("/", { ...services, languageProfile, addStarterLevels: add });
    await userEvent.click(
      await screen.findByRole("button", { name: `Start with the most common ${level} words` }),
    );
    await waitFor(() => expect(add).toHaveBeenCalled());
    expect(add.mock.calls[0]![0].from).toBe(from);
  });

  it("the words are added and Today can't be read after: no word of a failed change", async () => {
    const services = common();
    let added = false;
    let failed = false;
    const addStarterLevels: AppServices["addStarterLevels"] = async (...args) => {
      const result = await services.addStarterLevels(...args);
      added = true;
      return result;
    };
    const today: AppServices["today"] = async (...args) => {
      if (added && !failed) {
        failed = true;
        throw new Error("no");
      }
      return services.today(...args);
    };
    renderApp("/", { ...services, today, addStarterLevels });
    await userEvent.click(await screen.findByRole("button", { name: /most common/ }));
    await waitFor(() => expect(failed).toBe(true));
    await act(() => new Promise((done) => setTimeout(done, 50)));
    expect(screen.queryByText(/Could not change the words/)).toBeNull();
  });

  it.each(["normal", "done"] as const)("a %s day with only grammar asks too", async (day) => {
    const services = { ...demo({ day }), commonWordsAgain: async () => true };
    const grammarOnly = (view: TodayView | null) =>
      view && {
        ...view,
        plan: { ...view.plan, steps: view.plan.steps.filter((s) => s.kind === "grammar") },
      };
    const app = renderApp("/", {
      ...services,
      today: async (...args) => grammarOnly(await services.today(...args)),
    });
    await userEvent.click(await screen.findByRole("button", { name: /most common A1 words/ }));
    // The day has its list, so they are its new words, as flashcards.
    await waitFor(() => expect(app.history.location.href).toBe("/review?more=new&from=today"));
  });

  it("a day with words in its list does not ask", async () => {
    renderApp("/", { ...demo({ day: "normal" }), commonWordsAgain: async () => true });
    expect(await screen.findByRole("link", { name: "Continue" })).toBeVisible();
    await act(() => new Promise((done) => setTimeout(done, 50)));
    expect(screen.queryByRole("button", { name: /most common/ })).toBeNull();
  });

  it("the words are not added: it says so", async () => {
    const addStarterLevels = () => Promise.reject(new Error("no"));
    renderApp("/", { ...common(), addStarterLevels });
    await userEvent.click(await screen.findByRole("button", { name: /most common/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not change the words.");
  });
});

describe("a day that is old", () => {
  const goes = async (mark: (qc: QueryClient) => unknown) => {
    const qc = new QueryClient();
    qc.setQueryData(TODAY_KEY, await viewOf("done"));
    await mark(qc);
    const navigate = vi.fn(async () => {});
    await startNext(qc, navigate);
    return navigate.mock.calls;
  };
  const anew = [[{ to: "/lesson", search: { from: "today", next: "1" } }]];

  it("a day that had nothing to do: Enter opens Practice at once", async () => {
    const qc = new QueryClient();
    qc.setQueryData(TODAY_KEY, await viewOf("none"));
    const navigate = vi.fn(async () => {});
    await startNext(qc, navigate);
    expect(navigate).toHaveBeenCalledWith({ to: "/practice", search: { start: "1" } });
  });

  it("marked old: Enter does not trust it", async () => {
    expect(
      await goes((qc) => qc.invalidateQueries({ queryKey: TODAY_KEY, refetchType: "none" })),
    ).toEqual(anew);
  });

  it("past its end: Enter does not trust it", async () => {
    expect(
      await goes(() => {
        vi.useFakeTimers({ toFake: ["Date"] });
        vi.setSystemTime(Date.now() + 2 * 86_400_000);
      }),
    ).toEqual(anew);
    vi.useRealTimers();
  });
});

describe("words in Anki", () => {
  it("no lesson and no count, and the way to move them", async () => {
    renderApp("/", demo({ mode: "connected" }));
    expect(await screen.findByRole("link", { name: "Move my words" })).toHaveAttribute(
      "href",
      "/settings?section=words#cards-h",
    );
    expect(
      screen.getByText(
        "Your words are in Anki. Move them to Vuurtoren to get daily lessons and the words goal.",
      ),
    ).toBeVisible();
    expect(screen.queryByText(/to practice today/)).toBeNull();
    expect(screen.queryByRole("link", { name: "Continue" })).toBeNull();
  });
});

describe("Enter on Today", () => {
  const enter = () => userEvent.keyboard("{Enter}");
  const blur = () => act(async () => (document.activeElement as HTMLElement).blur());
  const opened = async (services: AppServices) => {
    const app = renderApp("/", services);
    await screen.findByRole("heading", { level: 2, name: /Flashcards|Done for today/ });
    return app;
  };

  it("starts the flashcards, but not from a focused button", async () => {
    const app = await opened(demo({ day: "normal" }));
    (await screen.findByRole("button", { name: /to practice today/ })).focus();
    await enter();
    expect(app.history.location.pathname).toBe("/");
    await blur();
    await enter();
    await waitFor(() => expect(app.history.location.href).toBe("/review?from=today"));
  });

  it("starts the lesson once the flashcards are done", async () => {
    const app = renderApp("/", demo({ day: "walk" }));
    await screen.findByRole("heading", { level: 2, name: "Lesson" });
    await enter();
    await waitFor(() => expect(app.history.location.pathname).toBe("/lesson"));
  });

  it("pressed twice starts one run", async () => {
    const app = await opened(demo({ day: "normal" }));
    const paths: string[] = [];
    app.history.subscribe(() => paths.push(app.history.location.pathname));
    await userEvent.keyboard("{Enter}{Enter}");
    await waitFor(() => expect(paths).toContain("/review"));
    expect(paths).toEqual(["/review"]);
  });

  const visited = (app: ReturnType<typeof renderApp>) => {
    const urls: string[] = [];
    app.history.subscribe(() => urls.push(app.history.location.href));
    return urls;
  };
  const flashcard = () => screen.findByRole("button", { name: /^Show answer/ });

  it("on a finished day: the due words that Today offers", async () => {
    const app = await opened(demo({ day: "done" }));
    const urls = visited(app);
    await enter();
    expect(await flashcard()).toBeVisible();
    expect(urls.at(-1)).toBe("/review?more=due&from=today");
    // Back opens Today, not the address in between.
    act(() => app.history.back());
    await waitFor(() => expect(app.history.location.href).toBe("/"));
  });

  it("a day that was not read and is finished: on to the due words", async () => {
    const app = renderApp("/lesson?from=today&next=1", demo({ day: "done" }));
    expect(await flashcard()).toBeVisible();
    expect(app.history.location.href).toBe("/review?more=due&from=today");
  });

  it("finished with no due words left: Practice, and no new words by itself", async () => {
    const services = demo({ day: "clear" });
    const startMoreWords = vi.fn(services.startMoreWords);
    const app = await opened({ ...services, startMoreWords });
    const urls = visited(app);
    await enter();
    await waitFor(() => expect(app.history.location.pathname).toBe("/practice"));
    await act(() => new Promise((done) => setTimeout(done, 50)));
    expect(app.history.location.pathname).toBe("/practice");
    expect(urls.filter((u) => u.startsWith("/lesson?"))).toHaveLength(1);
    expect(startMoreWords).not.toHaveBeenCalled();
  });

  it("not while a dialog is open", async () => {
    const app = await opened(demo({ day: "normal" }));
    await userEvent.keyboard("{Control>}k{/Control}");
    await screen.findByRole("dialog");
    await blur();
    await enter();
    expect(app.history.location.pathname).toBe("/");
  });
});
