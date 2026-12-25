import { createMemoryHistory } from "@tanstack/react-router";
import { act, configure, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.js";
import { INTRO_SEEN, introAtStart, markIntroSeen } from "../screens/intro/due.js";
import type { StageOptions } from "../screens/intro/stage.js";
import { ONBOARDING_DRAFT } from "../screens/onboarding/unfinished.js";
import { createMockServices } from "../services/mock.js";
import type { AppServices } from "../services/types.js";

const intro = vi.hoisted(() => ({ canDraw: true, leave: null as StageOptions["onLeave"] | null }));
vi.mock("../screens/intro/canDraw.js", () => ({ canDraw: () => intro.canDraw }));
vi.mock("../screens/intro/stage.js", () => ({
  createStage(_: HTMLElement, o: StageOptions) {
    intro.leave = o.onLeave;
    return {
      ready: Promise.resolve(),
      begin() {},
      next() {},
      back: () => false,
      skip() {},
      set() {},
      destroy() {},
    };
  },
}));

configure({ asyncUtilTimeout: 10_000 });

beforeEach(() => {
  localStorage.clear();
  Object.assign(intro, { canDraw: true, leave: null });
});

function open(at: string, services: Partial<AppServices> = {}, demo = false) {
  const history = createMemoryHistory({ initialEntries: [at] });
  const all = { ...createMockServices({ latencyMs: 0 }), ...services };
  render(<App services={all} history={history} demo={demo} />);
  return { history, services: all };
}
const newPerson = { languageProfile: async () => null };
const story = () => screen.findByRole("region", { name: "First start" });
const question = () => screen.findByRole("heading", { level: 1, name: "Do you use Anki?" });
const today = () => screen.findByRole("heading", { level: 1, name: "Today" });

describe("the first start", () => {
  it("a new person gets the intro, then the questions, and Back does not lead to the intro", async () => {
    const { history } = open("/", newPerson);
    await story();
    expect(history.location.pathname).toBe("/intro");
    act(() => intro.leave!("skip"));
    await question();
    expect(history.location.pathname).toBe("/welcome");
    expect(history.length).toBe(1);
  });

  it.each([
    ["a draft", () => localStorage.setItem(ONBOARDING_DRAFT, "{}")],
    ["the mark", () => markIntroSeen()],
    ["no canvas", () => (intro.canDraw = false)],
  ])("%s goes to the questions, also from /intro", async (_, before) => {
    before();
    for (const at of ["/", "/intro"]) {
      const { history } = open(at, newPerson);
      await waitFor(() => expect(history.location.pathname).toBe("/welcome"));
    }
    expect(intro.leave).toBeNull();
  });

  it("who is at /welcome stays there", async () => {
    const { history } = open("/welcome", newPerson);
    await question();
    expect(history.location.pathname).toBe("/welcome");
    expect(intro.leave).toBeNull();
  });
});

describe("set up", () => {
  it("at /intro without from: Today", async () => {
    const { history } = open("/intro");
    await today();
    expect(history.location.pathname).toBe("/");
    expect(intro.leave).toBeNull();
  });

  it("at /intro without from, with a database that does not answer: the app, never an empty page", async () => {
    const { history } = open("/intro", {
      languageProfile: () => Promise.reject(new Error("closed")),
    });
    await waitFor(() => expect(history.location.pathname).toBe("/"));
    expect(await screen.findAllByRole("navigation")).not.toEqual([]);
  });

  it("in the demo /intro shows the intro", async () => {
    const { history } = open("/intro", {}, true);
    await story();
    expect(history.location.pathname).toBe("/intro");
    expect(localStorage.getItem(INTRO_SEEN)).toBeNull();
  });

  it("the profile that the start read is not asked for again", async () => {
    const real = createMockServices({ latencyMs: 0 });
    const languageProfile = vi.fn(() => real.languageProfile());
    const services = { ...real, languageProfile };
    expect(await introAtStart(services, false)).toBe(false);
    render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/progress"] })} />,
    );
    expect(await screen.findAllByRole("navigation")).not.toEqual([]);
    await act(async () => {});
    expect(languageProfile).toHaveBeenCalledOnce();
  });
});
