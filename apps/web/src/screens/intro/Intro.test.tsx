import { createMemoryHistory } from "@tanstack/react-router";
import { act, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { currentDevice } from "../../platform/index.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";
import { layout } from "../../shell/testLayout.js";
import { INTRO_SEEN } from "./due.js";
import type { Stage, StageOptions } from "./stage.js";

/** Each stage that was made: what it was given, and what the page asked of it. */
interface Fake {
  root: HTMLElement;
  o: StageOptions;
  step: number;
  asked: string[];
  set: Parameters<Stage["set"]>[0][];
  destroyed: boolean;
}
const made = vi.hoisted(() => ({
  stages: [] as Fake[],
  canDraw: true,
  broken: false,
  frameFails: false,
  /** An error that nothing in the intro catches: in the page, or in a part of it. */
  pageFails: false,
  childFails: false,
  ready: Promise.resolve(),
}));
vi.mock("./canDraw.js", () => ({
  canDraw: () => {
    // Only the page asks while it is there; the start asks before.
    if (made.pageFails && document.querySelector(".intro")) throw new Error("page broke");
    return made.canDraw;
  },
}));
vi.mock("./texts.js", async (load) => {
  const real = await load<typeof import("./texts.js")>();
  return {
    ...real,
    get INTRO_BUTTONS() {
      if (made.childFails) throw new Error("part broke");
      return real.INTRO_BUTTONS;
    },
  };
});
vi.mock("./stage.js", () => ({
  createStage(root: HTMLElement, o: StageOptions): Stage {
    if (made.broken) throw new Error("no picture");
    const fake: Fake = { root, o, step: 0, asked: [], set: [], destroyed: false };
    made.stages.push(fake);
    return {
      ready: made.ready,
      begin: () => {
        fake.asked.push("begin");
        go(1, fake);
      },
      next: () => fake.asked.push("next"),
      back: () => {
        fake.asked.push("back");
        if (fake.step < 2) return false;
        go(fake.step - 1, fake);
        return true;
      },
      skip: () => fake.asked.push("skip"),
      set: (v) => {
        if (made.frameFails && Object.keys(v).length === 0) throw new Error("no frame");
        fake.set.push(v);
      },
      destroy: () => {
        fake.destroyed = true;
      },
    };
  },
}));
vi.mock("../../platform/index.js", async (load) => {
  const real = await load<typeof import("../../platform/index.js")>();
  return { ...real, currentDevice: vi.fn(real.currentDevice) };
});

configure({ asyncUtilTimeout: 10_000 });

const stage = () => made.stages.at(-1)!;
function go(step: number, fake = stage()) {
  fake.step = step;
  fake.o.onStep(step as 0 | 1 | 2 | 3, false);
}

const setDarkBars = vi.fn();
const exit = vi.fn(() => Promise.resolve());
/** Android's Back. */
let back: () => void;

beforeEach(() => {
  made.stages.length = 0;
  Object.assign(made, {
    canDraw: true,
    broken: false,
    frameFails: false,
    pageFails: false,
    childFails: false,
    ready: Promise.resolve(),
  });
  localStorage.clear();
  setDarkBars.mockClear();
  exit.mockClear();
  window.VuurtorenInsets = { setDarkBars } as never;
  let fire: (() => void) | null = null;
  back = () => act(() => fire!());
  Object.defineProperty(window, "__VUURTOREN_DESKTOP__", {
    configurable: true,
    value: {
      back: {
        listen: (f: () => void) => {
          fire = f;
          return () => {
            if (fire === f) fire = null;
          };
        },
        exit,
      },
    },
  });
});
afterEach(() => {
  Reflect.deleteProperty(window, "__VUURTOREN_DESKTOP__");
  delete window.VuurtorenInsets;
  vi.unstubAllGlobals();
});

async function open(
  entries: string[] = ["/intro"],
  { strict = false, services = {} }: { strict?: boolean; services?: Partial<AppServices> } = {},
) {
  const history = createMemoryHistory({ initialEntries: entries.slice(0, 1) });
  const app = (
    <App
      services={{
        ...createMockServices({ latencyMs: 0 }),
        languageProfile: async () => null,
        ...services,
      }}
      history={history}
      demo={entries.some((e) => e.includes("settings"))}
    />
  );
  const view = render(strict ? <StrictMode>{app}</StrictMode> : app);
  for (const e of entries.slice(1)) {
    await screen.findByRole("heading", { level: 1 });
    act(() => history.push(e));
  }
  await screen.findByRole("region", { name: "First start" });
  await waitFor(() => expect(made.stages.length).toBeGreaterThan(0));
  return { history, ...view };
}
const question = () => screen.findByRole("heading", { level: 1, name: "Do you use Anki?" });
/** A page of Settings, by its title. */
const settings = (name = "Reading") => screen.findByRole("heading", { level: 1, name });

describe("the page", () => {
  it("one h1, a region, and names for both buttons, with no shell around them", async () => {
    await open();
    expect(screen.getAllByRole("heading").map((h) => h.tagName)).toEqual(["H1"]);
    expect(screen.getByRole("heading", { name: "Vuurtoren, lighthouse" })).toBeInTheDocument();
    expect(screen.queryByRole("navigation")).toBeNull();
    // The engine marks the button's word, and the stylesheet hides the others.
    expect(screen.getAllByRole("button").map((b) => b.className)).toEqual(["st-btn", "st-skip"]);
    expect(screen.getByRole("button", { name: "Skip the story" })).toHaveTextContent("Skip");
    const words = [...document.querySelectorAll<HTMLElement>(".st-btn [data-l]")];
    expect(words.map((w) => [w.dataset.l, w.textContent])).toEqual([
      ["next", "Next"],
      ["lamp", "Light the lamp"],
      ["start", "Start"],
    ]);
  });

  it("the drawings, the Dutch sentence in pieces and the lamp are hidden from a screen reader", async () => {
    await open();
    for (const s of ["canvas", ".st-map", ".st-tower", ".st-boat", ".st-glow", ".st-words"])
      expect(stage().root.querySelector(s), s).toHaveAttribute("aria-hidden", "true");
    const lamp = stage().root.querySelector(".st-lamp");
    expect(lamp).toHaveAttribute("aria-hidden", "true");
    expect(lamp).toHaveAttribute("tabindex", "-1");
    expect(screen.getByRole("status")).toHaveClass("st-say");
    expect(stage().root.querySelector('[data-t="2b"]')).toHaveTextContent(
      /rest of the day\. Het licht gaat aan\. The light goes on\.$/,
    );
  });

  it("from Settings it has the focus, draws itself and goes to the first step after 2.4 s", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout"] });
    try {
      await open(["/intro?from=settings"]);
      expect(stage().root).toHaveFocus();
      expect(stage().o.start).toBe("draw");
      expect(stage().asked).toEqual([]);
      act(() => vi.advanceTimersByTime(2400));
      expect(stage().asked).toEqual(["begin"]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("the engine owns the page: a step does not draw it again", async () => {
    await open();
    const { root } = stage();
    root.setAttribute("data-scene", "2");
    root.querySelector(".st-btn")!.toggleAttribute("disabled", true);
    act(() => go(2));
    expect(root).toHaveAttribute("data-scene", "2");
    expect(root.querySelector(".st-btn")).toBeDisabled();
  });

  it("mounted twice, one stage is left", async () => {
    const { unmount } = await open(["/intro"], { strict: true });
    expect(made.stages.map((s) => s.destroyed)).toEqual([true, false]);
    unmount();
    expect(made.stages.map((s) => s.destroyed)).toEqual([true, true]);
  });

  it("follows less motion while it is open", async () => {
    const asked = new Set<() => void>();
    const less = {
      matches: false,
      addEventListener: (_: string, f: () => void) => asked.add(f),
      removeEventListener: (_: string, f: () => void) => asked.delete(f),
    };
    const other = { matches: false, addEventListener() {}, removeEventListener() {} };
    vi.stubGlobal("matchMedia", (q: string) => (q.includes("reduced-motion") ? less : other));
    await open();
    expect(stage().o.still).toBe(false);
    less.matches = true;
    act(() => asked.forEach((f) => f()));
    expect(stage().set.at(-1)).toMatchObject({ still: true });
    expect(made.stages).toHaveLength(1);
  });

  it("has the letters of the mock at the app's own size, and larger ones with a larger page", async () => {
    document.documentElement.style.fontSize = "14.5px"; // styles.css of @app/ui
    try {
      await open();
      expect(stage().o).toMatchObject({ textScale: 1, textZoom: 1 });
      document.documentElement.style.fontSize = "29px";
      fireEvent(window, new Event("resize"));
      expect(stage().set.at(-1)).toEqual({ textScale: 2, textZoom: 1 });
    } finally {
      document.documentElement.style.fontSize = "";
    }
  });

  it("measures Android's letters again on resize, and not after it has gone", async () => {
    const height = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(130);
    const { unmount } = await open();
    expect(stage().o).toMatchObject({ textZoom: 1.3 });
    height.mockReturnValue(200);
    fireEvent(window, new Event("resize"));
    expect(stage().set.at(-1)).toMatchObject({ textZoom: 2 });
    unmount();
    const { length } = stage().set;
    fireEvent(window, new Event("resize"));
    expect(stage().set).toHaveLength(length);
    height.mockRestore();
  });
});

describe("the bars", () => {
  const last = () => setDarkBars.mock.calls.at(-1)?.[0];

  it("are light at night and given back when it goes", async () => {
    const { unmount } = await open();
    expect(last()).not.toBe(true);
    act(() => go(1));
    expect(last()).toBe(true);
    act(() => go(3));
    expect(last()).toBe(true);
    act(() => stage().o.onHigh!(true));
    expect(last()).toBe(false);
    act(() => {
      stage().o.onHigh!(false);
      go(2);
    });
    expect(last()).toBe(true);
    unmount();
    expect(last()).toBe(false);
  });
});

describe("leaving", () => {
  it.each(["skip", "start"] as const)("%s goes to the questions, once", async (how) => {
    const { history } = await open();
    act(() => go(1));
    const { onLeave } = stage().o;
    const replace = vi.spyOn(history, "replace");
    act(() => {
      onLeave(how);
      onLeave(how);
    });
    expect(await question()).toHaveFocus();
    expect(replace).toHaveBeenCalledOnce();
    expect(history.location.pathname).toBe("/welcome");
    expect(history.length).toBe(1);
    expect(stage().destroyed).toBe(true);
    expect(setDarkBars.mock.calls.at(-1)?.[0]).toBe(false);
  });

  it("the second tap of a double tap presses nothing on the next page", async () => {
    // The tests before this one left too, and each waits for its own second tap.
    await new Promise((r) => setTimeout(r, 300));
    await open();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      act(() => stage().o.onLeave("start"));
      // No interval: each one would move the clock that this test is about.
      const there = () => document.activeElement?.tagName === "H1";
      await act(() => vi.waitUntil(there, { interval: 0, timeout: 10_000 }));
      const yes = screen.getByRole("button", { name: "Yes" });
      fireEvent.click(yes, { detail: 1 });
      expect(screen.getByRole("heading", { name: "Do you use Anki?" })).toBeVisible();
      // A tap later than that is for the question.
      act(() => vi.advanceTimersByTime(300));
      fireEvent.click(yes, { detail: 1 });
      expect(screen.getByRole("heading", { name: "Your Anki cards" })).toBeVisible();
    } finally {
      vi.useRealTimers();
    }
  });

  it("from Settings it goes back to the section it was opened from", async () => {
    const { history } = await open(["/settings?section=reading", "/intro?from=settings"]);
    act(() => stage().o.onLeave("skip"));
    expect(await settings()).toHaveFocus();
    expect(history.location.href).toBe("/settings?section=reading");
    expect(history.length).toBe(2);
    expect(stage().destroyed).toBe(true);
  });

  it("on a phone the page of Settings it was opened from has the focus on its title", async () => {
    layout("phone");
    await open(["/settings?section=reading", "/intro?from=settings"]);
    act(() => stage().o.onLeave("skip"));
    expect(await settings()).toHaveFocus();
  });

  it.each(["skip", "start", "Back"] as const)(
    "the row in This app opens it, and %s leads back to that row",
    async (how) => {
      const history = createMemoryHistory({ initialEntries: ["/settings?section=reading"] });
      render(<App services={createMockServices({ latencyMs: 0 })} history={history} demo />);
      const row = await screen.findByRole("button", { name: "Show the intro" });
      expect(row.closest("section")).toHaveAccessibleName("This app");
      expect(row.closest("li")).toHaveTextContent("The intro");
      expect(row.closest("li")).toHaveTextContent("It tells the story of the lighthouses.");
      act(() => row.click());
      await screen.findByRole("region", { name: "First start" });
      expect(history.location.href).toBe("/intro?from=settings");
      await waitFor(() => expect(made.stages.length).toBeGreaterThan(0));
      if (how === "Back") back();
      else act(() => stage().o.onLeave(how));
      expect(await screen.findByRole("button", { name: "Show the intro" })).toHaveFocus();
      expect(history.location.href).toBe("/settings?section=reading");
      expect(localStorage.getItem(INTRO_SEEN)).toBeNull();
    },
  );

  it("from Settings, opened by its address, it goes there with Start", async () => {
    const { history } = await open(["/intro?from=settings"]);
    act(() => stage().o.onLeave("start"));
    expect(await settings("Cards and new words")).toHaveFocus();
    expect(history.location.href).toBe("/settings");
    expect(history.length).toBe(1);
  });

  it("without a canvas it goes on to the questions at once", async () => {
    made.canDraw = false;
    const history = createMemoryHistory({ initialEntries: ["/intro"] });
    const services = createMockServices({ latencyMs: 0 });
    render(<App services={{ ...services, languageProfile: async () => null }} history={history} />);
    expect(await question()).toBeVisible();
    expect(made.stages).toEqual([]);
  });
});

describe("the mark", () => {
  it.each(["skip", "start"] as const)("is set at %s, not before", async (how) => {
    await open();
    act(() => go(3));
    expect(localStorage.getItem(INTRO_SEEN)).toBeNull();
    act(() => stage().o.onLeave(how));
    expect(localStorage.getItem(INTRO_SEEN)).toBe("seen");
    await question();
  });

  it("is not written from Settings", async () => {
    await open(["/intro?from=settings"]);
    act(() => stage().o.onLeave("start"));
    await settings("Cards and new words");
    expect(localStorage.getItem(INTRO_SEEN)).toBeNull();
  });
});

describe("after the loading screen", () => {
  type BootWindow = Window & { __vuurtorenBootAt?: number };
  const boot = () => document.getElementById("boot");
  /** The loading screen stands, and its first frame was `age` ms ago. */
  function loading(age: number) {
    document.body.insertAdjacentHTML("beforeend", '<div id="boot"></div>');
    (window as BootWindow).__vuurtorenBootAt = performance.now() - age;
  }
  beforeEach(async () => {
    // A new page: whether this start draws is asked once.
    localStorage.removeItem("vuurtoren-boot-seen");
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => {
    vi.useRealTimers();
    boot()?.remove();
    delete (window as BootWindow).__vuurtorenBootAt;
  });
  const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

  it("the finished picture takes over at 1.9 s, and the story begins at 2.4 s", async () => {
    loading(0);
    await open();
    expect(stage().o.start).toBe("drawn");
    expect(stage().root).toHaveProperty("inert", true);
    await pass(1700 - (performance.now() - (window as BootWindow).__vuurtorenBootAt!));
    expect(boot()).not.toBeNull();
    expect(stage().root).toHaveProperty("inert", true);
    await pass(300);
    expect(boot()).toBeNull();
    expect(stage().root).toHaveProperty("inert", false);
    expect(stage().root).toHaveFocus();
    expect(stage().asked).toEqual([]);
    await pass(450);
    expect(stage().asked).toEqual(["begin"]);
  });

  it("waits for its own picture, and begins at once when it is late", async () => {
    loading(5000);
    let ready = () => {};
    made.ready = new Promise((done) => (ready = done));
    await open();
    await pass(500);
    expect(boot()).not.toBeNull();
    ready();
    await pass(50);
    expect(boot()).toBeNull();
    expect(stage().asked).toEqual(["begin"]);
  });

  it("a later start: the logo stands for 0.6 s", async () => {
    await open();
    expect(stage().root).toHaveProperty("inert", false);
    expect(stage().root).toHaveFocus();
    expect(stage().o.start).toBe("drawn");
    await pass(400);
    expect(stage().asked).toEqual([]);
    await pass(250);
    expect(stage().asked).toEqual(["begin"]);
  });

  it("the picture fails after the page is there: the questions, and the loading screen goes", async () => {
    loading(2000);
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    let fail: (e: Error) => void = () => {};
    made.ready = new Promise((_, no) => (fail = no));
    await open();
    fail(new Error("no picture"));
    expect(await question()).toBeVisible();
    await waitFor(() => expect(boot()).toBeNull());
    expect(localStorage.getItem(INTRO_SEEN)).toBeNull();
    warned.mockRestore();
  });

  it("the frame of the takeover fails: the questions, not a page that takes no taps", async () => {
    loading(2000);
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    made.frameFails = true;
    await open();
    expect(await question()).toBeVisible();
    await waitFor(() => expect(boot()).toBeNull());
    warned.mockRestore();
  });

  it("the picture can't be made: the questions, and the loading screen goes", async () => {
    loading(2000);
    made.broken = true;
    const error = vi.spyOn(console, "warn").mockImplementation(() => {});
    const services = { ...createMockServices({ latencyMs: 0 }), languageProfile: async () => null };
    render(
      <App services={services} history={createMemoryHistory({ initialEntries: ["/intro"] })} />,
    );
    expect(await question()).toBeVisible();
    await waitFor(() => expect(boot()).toBeNull());
    expect(localStorage.getItem(INTRO_SEEN)).toBeNull();
    error.mockRestore();
  });
});

describe("an error that the intro does not catch", () => {
  afterEach(() => document.getElementById("boot")?.remove());

  it.each([
    ["in the page", "pageFails"],
    ["in a part of it", "childFails"],
  ] as const)("%s: the questions, and it is not tried again", async (_, where) => {
    const boot = document.createElement("div");
    boot.id = "boot";
    document.body.append(boot);
    made[where] = true;
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const services = { ...createMockServices({ latencyMs: 0 }), languageProfile: async () => null };
    const history = createMemoryHistory({ initialEntries: ["/intro"] });
    render(<App services={services} history={history} />);
    expect(await question()).toHaveFocus();
    expect(history.location.pathname).toBe("/welcome");
    expect(screen.queryByText(/are saved/)).toBeNull();
    await waitFor(() => expect(document.getElementById("boot")).toBeNull());
    expect(localStorage.getItem(INTRO_SEEN)).toBe("seen");
    warned.mockRestore();
    error.mockRestore();
  });
});

describe("an error of the intro that was opened from Settings", () => {
  it("goes back to Settings, with the focus on its heading, and sets no mark", async () => {
    made.pageFails = true;
    const warned = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const history = createMemoryHistory({ initialEntries: ["/settings?section=reading"] });
    render(<App services={createMockServices({ latencyMs: 0 })} history={history} demo />);
    await settings();
    act(() => history.push("/intro?from=settings"));
    await waitFor(() => expect(warned).toHaveBeenCalled());
    expect(await settings()).toBeVisible();
    await waitFor(() => expect(document.activeElement?.tagName).toMatch(/^H[12]$/));
    expect(localStorage.getItem(INTRO_SEEN)).toBeNull();
    expect(history.location.href).toBe("/settings?section=reading");
    warned.mockRestore();
    error.mockRestore();
  });
});

describe("a text shared to the app", () => {
  afterEach(() => {
    delete window.VuurtorenShare;
  });

  it("while the intro shows: the intro goes on, and the text is taken", async () => {
    let text = "";
    const take = vi.fn(() => text);
    window.VuurtorenShare = { take };
    const { history } = await open();
    act(() => go(2));
    const visited: string[] = [];
    history.subscribe(() => visited.push(history.location.pathname));
    text = "Het regent in Utrecht.";
    await act(async () => window.__vuurtorenShare!());
    await act(() => new Promise((done) => setTimeout(done, 200)));
    expect(take).toHaveBeenCalledTimes(2);
    expect(visited).toEqual([]);
    expect(history.location.pathname).toBe("/intro");
    expect(made.stages).toHaveLength(1);
    expect(stage().step).toBe(2);
  });
});

describe("Back", () => {
  it("goes one step back, and at the first step puts the app in the background", async () => {
    const { history } = await open();
    act(() => go(3));
    back();
    back();
    expect(stage().step).toBe(1);
    expect(exit).not.toHaveBeenCalled();
    back();
    expect(exit).toHaveBeenCalledOnce();
    expect(history.location.pathname).toBe("/intro");
  });

  it("from Settings it goes there from the first step", async () => {
    const { history } = await open(["/settings?section=reading", "/intro?from=settings"]);
    act(() => go(2));
    back();
    expect(stage().step).toBe(1);
    expect(history.location.pathname).toBe("/intro");
    back();
    expect(await settings()).toHaveFocus();
    expect(history.location.href).toBe("/settings?section=reading");
    expect(exit).not.toHaveBeenCalled();
  });
});

describe("a pairing link", () => {
  const real = currentDevice();
  afterEach(() => vi.mocked(currentDevice).mockImplementation(() => real));
  const LINK =
    "https://vuurtoren.app/connect#server=https%3A%2F%2Fhome.example.org&code=ABCDE-FGHJK";
  function arrives() {
    let tell = () => {};
    vi.mocked(currentDevice).mockReturnValue({
      ...real,
      links: { onArrive: (f: () => void) => ((tell = f), () => {}) },
    } as never);
    let link: string | null = null;
    return {
      services: { pendingConnectLink: vi.fn(async () => link) },
      tell: () => {
        link = LINK;
        return act(async () => tell());
      },
    };
  }

  it("that arrives during the first start goes to the questions and sets the mark", async () => {
    const { services, tell } = arrives();
    const { history } = await open(["/intro"], { services });
    await waitFor(() => expect(services.pendingConnectLink).toHaveBeenCalled());
    expect(localStorage.getItem(INTRO_SEEN)).toBeNull();
    await tell();
    expect(await question()).toBeVisible();
    expect(history.location.pathname).toBe("/welcome");
    expect(localStorage.getItem(INTRO_SEEN)).toBe("seen");
  });

  it("opens Your devices when the intro was opened from Settings", async () => {
    const { services, tell } = arrives();
    const { history } = await open(["/intro?from=settings"], { services });
    await waitFor(() => expect(services.pendingConnectLink).toHaveBeenCalled());
    await tell();
    await waitFor(() => expect(history.location.href).toBe("/settings?section=devices"));
  });
});
