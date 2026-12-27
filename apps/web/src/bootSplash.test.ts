import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cssRules } from "../../../packages/ui/src/test-fixtures.js";
import { FOOT, LAMP, poses } from "./screens/intro/poses.js";

const SEEN = "vuurtoren-boot-seen";
const page = window as Window & { __vuurtorenBootAt?: number };
const boot = () => document.getElementById("boot");
/** What fades or moves since the app came on screen, by the class of the element. */
let moving: string[];
const leaving = () => moving.length > 0;
const seen = () => {
  localStorage.setItem(SEEN, "1");
  document.documentElement.classList.add("boot-seen");
};
const reducedMotion = () =>
  vi
    .spyOn(window, "matchMedia")
    .mockImplementation((query) => ({ matches: query.includes("reduce") }) as MediaQueryList);
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** The module as a start of the app loads it. */
const splash = () => import("./bootSplash.js");

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({
    now: 0,
    toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "performance"],
  });
  page.__vuurtorenBootAt = performance.now();
  localStorage.clear();
  moving = [];
  document.body.innerHTML = `<div class="boot" id="boot"><div class="boot-bg"></div>
<div class="boot-pic"><img class="boot-beam"><div class="logo"><i class="boot-glow"></i></div><p class="boot-name"></p></div></div>`;
  // jsdom has no animations: this one ends when its time is over.
  Element.prototype.animate = function (_frames, o) {
    moving.push(this.className);
    const { delay = 0, duration = 0 } = o as { delay?: number; duration?: number };
    const finished = new Promise((r) => setTimeout(r, delay + duration));
    return { finished } as unknown as Animation;
  };
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.documentElement.className = "";
  document.body.innerHTML = "";
  delete (Element.prototype as Partial<Element>).animate;
  delete page.__vuurtorenBootAt;
});

describe("leaving", () => {
  it("a first start without the intro leaves at 2.4 s", async () => {
    const { finishBoot } = await splash();
    finishBoot();
    await advance(2399);
    expect(boot()).not.toBeNull();
    expect(leaving()).toBe(false);
    await advance(1);
    expect(leaving()).toBe(true);
    await advance(2000);
    expect(boot()).toBeNull();
  });
  it("the words, the beam and the glow go before the lighthouse", async () => {
    const { finishBoot } = await splash();
    finishBoot();
    await advance(2400);
    expect(moving.sort()).toEqual(["boot-beam", "boot-glow", "boot-name"]);
    await advance(20);
    expect(moving).toContain("logo");
  });
  it("with the intro it stays until it is taken over", async () => {
    const { finishBoot, takeOver } = await splash();
    finishBoot({ intro: true });
    await advance(5000);
    expect(boot()).not.toBeNull();
    expect(leaving()).toBe(false);
    takeOver();
    expect(boot()).toBeNull();
    takeOver();
    await advance(8000);
    expect(leaving()).toBe(false);
  });
  it("with the intro a later start stays too", async () => {
    seen();
    const { finishBoot, takeOver } = await splash();
    finishBoot({ intro: true });
    await advance(5000);
    expect(leaving()).toBe(false);
    takeOver();
    expect(boot()).toBeNull();
  });
  it("an intro that never comes does not hold the app", async () => {
    const { finishBoot } = await splash();
    finishBoot({ intro: true });
    await advance(8000 + 2000);
    expect(boot()).toBeNull();
  });
  it("a later start fades at once", async () => {
    seen();
    const { finishBoot } = await splash();
    finishBoot();
    expect(leaving()).toBe(true);
    await advance(250);
    expect(boot()).toBeNull();
  });
  it("reduced motion: it goes at once and nothing moves", async () => {
    reducedMotion();
    const { finishBoot } = await splash();
    finishBoot();
    await advance(50);
    expect(boot()).toBeNull();
    expect(leaving()).toBe(false);
  });
  it("taken over on its way to the sidebar, the sidebar's logo shows again", async () => {
    document.body.insertAdjacentHTML(
      "beforeend",
      '<a class="sidebar-brand"><svg><path /></svg></a>',
    );
    const mark = document.querySelector<SVGElement>(".sidebar-brand svg")!;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(10, 10, 26, 26),
    );
    const { finishBoot, takeOver } = await splash();
    finishBoot();
    await advance(2500);
    expect(mark.style.opacity).toBe("0");
    takeOver();
    expect(mark.style.opacity).toBe("");
  });
  it("a storage that refuses: the drawing plays and the app opens", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("no");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("no");
    });
    const { finishBoot } = await splash();
    finishBoot();
    await advance(2400 + 2000);
    expect(boot()).toBeNull();
  });
});

describe("a long start", () => {
  const SAYS =
    "Vuurtoren is getting your words and progress ready. This can take a minute, so please keep Vuurtoren open.";
  it("says after a few seconds what it does, and the words leave with the name", async () => {
    const { finishBoot, sayWhenLong } = await splash();
    sayWhenLong();
    await advance(3999);
    expect(boot()).not.toHaveTextContent(SAYS);
    await advance(1);
    expect(boot()).toHaveTextContent(SAYS);
    finishBoot();
    await advance(0);
    expect(moving).toContain("boot-long");
  });
  it("a start that is ready before says nothing, also while the intro still comes", async () => {
    const { finishBoot, sayWhenLong } = await splash();
    sayWhenLong();
    await advance(3000);
    finishBoot({ intro: true });
    await advance(4000);
    expect(boot()).not.toHaveTextContent(SAYS);
  });
  it("the words are gone before the intro takes over the picture", async () => {
    const { finishBoot, sayWhenLong } = await splash();
    sayWhenLong();
    await advance(4000);
    finishBoot({ intro: true });
    expect(boot()).not.toHaveTextContent(SAYS);
  });
});

describe("the page for a start that failed", () => {
  it("has the same title and words as the app's own screen", () => {
    const page = new DOMParser().parseFromString(
      readFileSync("public/offline.html", "utf8"),
      "text/html",
    );
    const text = (at: string) => page.querySelector(at)!.textContent.replace(/\s+/g, " ").trim();
    expect(text("h1")).toBe("Vuurtoren could not start");
    expect(page.title).toBe("Vuurtoren could not start");
    expect(text("main p")).toBe(
      "Check your internet connection, then press Try again. If this page comes back, close your browser or the Vuurtoren app completely and open it again. Your words and answers were not changed or deleted.",
    );
  });
});

describe("bootLit", () => {
  /** The light of a long start is at `opacity` of its way down and up. */
  const waiting = (opacity: string) => {
    const beam = document.querySelector<HTMLElement>(".boot-beam")!;
    beam.style.opacity = opacity;
    const cancel = vi.fn(() => (beam.style.opacity = "0.8"));
    beam.getAnimations = () => [{ animationName: "boot-wait", cancel } as unknown as Animation];
    return cancel;
  };

  it("the light comes up again before the intro takes over", async () => {
    const cancel = waiting("0.3");
    const { bootLit } = await splash();
    const lit = vi.fn();
    void bootLit().then(lit);
    await advance(249);
    expect(cancel).toHaveBeenCalledOnce();
    expect(moving).toEqual(["boot-beam"]);
    expect(lit).not.toHaveBeenCalled();
    await advance(1);
    expect(lit).toHaveBeenCalledOnce();
  });
  it("a light that is still full stays, and nothing waits", async () => {
    const cancel = waiting("0.8");
    const { bootLit } = await splash();
    const lit = vi.fn();
    void bootLit().then(lit);
    await advance(0);
    expect(cancel).toHaveBeenCalledOnce();
    expect(moving).toEqual([]);
    expect(lit).toHaveBeenCalledOnce();
  });
});

describe("bootDrawn and bootAge", () => {
  const drawnAt = async (o?: { finish?: boolean }) => {
    const { bootDrawn, finishBoot } = await splash();
    if (o?.finish) finishBoot();
    let at: number | undefined;
    void bootDrawn().then(() => (at = performance.now()));
    await advance(3000);
    return at;
  };
  it("drawn at 1.9 s", async () => expect(await drawnAt()).toBe(1900));
  it("also when it is asked after finishBoot", async () =>
    expect(await drawnAt({ finish: true })).toBe(1900));
  it("at once on a later start", async () => {
    seen();
    expect(await drawnAt()).toBe(0);
  });
  it("at once with reduced motion", async () => {
    reducedMotion();
    expect(await drawnAt()).toBe(0);
  });
  it("at once without #boot", async () => {
    boot()!.remove();
    expect(await drawnAt()).toBe(0);
  });
  it("the age counts from the first frame", async () => {
    const { bootAge } = await splash();
    await advance(700);
    expect(bootAge()).toBe(700);
  });
  it("a later start has no age", async () => {
    seen();
    const { bootAge } = await splash();
    expect(bootAge()).toBe(Infinity);
  });
});

describe("start.ts", () => {
  const main = vi.fn();
  const start = () => import("./start.js");
  beforeEach(() => {
    main.mockReset();
    vi.doMock("./main.js", () => {
      main(performance.now());
      return {};
    });
  });
  afterEach(() => {
    vi.doUnmock("./main.js");
    delete (window as { __vuurtorenBootDraws?: boolean }).__vuurtorenBootDraws;
  });
  /** public/boot.js as the page runs it, without its frames: the tests say when the first one is. */
  const bootJs = () =>
    new Function("requestAnimationFrame", "setTimeout", readFileSync("public/boot.js", "utf8"))(
      () => 0,
      () => 0,
    );

  it("the app's code waits until the lines are drawn", async () => {
    bootJs();
    await start();
    await advance(1549);
    expect(main).not.toHaveBeenCalled();
    await advance(1);
    expect(main).toHaveBeenCalledWith(1550);
  });
  it("it counts from the first frame, also when that comes later", async () => {
    delete page.__vuurtorenBootAt;
    bootJs();
    await start();
    await advance(300);
    page.__vuurtorenBootAt = performance.now();
    await advance(1549);
    expect(main).not.toHaveBeenCalled();
    await advance(1);
    expect(main).toHaveBeenCalled();
  });
  it("without boot.js it waits no longer", async () => {
    delete page.__vuurtorenBootAt;
    await start();
    await advance(0);
    expect(main).toHaveBeenCalled();
  });
  it("a later start waits for nothing", async () => {
    seen();
    bootJs();
    await start();
    await advance(0);
    expect(main).toHaveBeenCalled();
  });
  it("reduced motion waits for nothing", async () => {
    reducedMotion();
    bootJs();
    await start();
    await advance(0);
    expect(main).toHaveBeenCalled();
  });
  it("an error while it decides does not hold the app", async () => {
    vi.spyOn(window, "matchMedia").mockImplementation(() => {
      throw new Error("no");
    });
    bootJs();
    await start();
    await advance(0);
    expect(main).toHaveBeenCalled();
  });
});

// The loading screen and the intro's first picture change places in one frame (Intro.tsx), so
// what index.html writes out has to be what the engine calculates.
describe("the picture is the intro's first one", () => {
  const html = readFileSync("index.html", "utf8");
  const intro = readFileSync("src/screens/intro/intro.css", "utf8");
  const sheet = /<style>([\s\S]*)<\/style>/.exec(html)![1]!.replace(/\/\*[\s\S]*?\*\//g, "");
  const introSheet = intro.replace(/\/\*[\s\S]*?\*\//g, "");
  const flat = (css: string) => css.replace(/\s+/g, " ").trim();

  it.each([
    ["phone", 412, 892, false, 0],
    ["computer", 1280, 760, true, 1],
  ] as const)("%s: the tower stands where poses() has it", (_, W, H, wide, nth) => {
    const p = poses({ W, H, wide, M: 24, end: { 1: 100, 2: 100, 3: 100 }, by: H - 100 })[0];
    const high = Math.exp(p.z) * 540;
    const foot = p.ly + ((FOOT - LAMP) * high) / 72;
    const measures = [...sheet.matchAll(/--tower-h: ([\d.]+)%;\s*--foot: ([\d.]+)%/g)];
    const [, tower, base] = measures[nth]!.map(Number);
    expect(tower! / 100).toBeCloseTo(high / H, 6);
    expect(base! / 100).toBeCloseTo(foot / H, 6);
    expect(p.lx).toBe(W / 2);
  });

  it("the lighthouse has the engine's lines and colors", () => {
    const rules = (css: string, root: string) =>
      new Map(
        cssRules(css).flatMap((r) =>
          r.selector
            .split(",")
            .map((s) => [flat(s).replace(`${root} `, ""), flat(r.body)] as const),
        ),
      );
    const mine = rules(sheet, ".boot");
    const theirs = rules(introSheet, ".intro");
    for (const part of ["rock", "hatch", "body", "band", "ink", "line", "rail"])
      expect(mine.get(`.lh-${part}`), part).toBe(theirs.get(`.lh-${part}`));

    const tokens = (css: string, selector: string) =>
      Object.fromEntries(
        cssRules(css)
          .filter((r) => r.selector.split(",").some((s) => flat(s) === selector))
          .flatMap((r) => [...r.body.matchAll(/(--[\w-]+):\s*([^;]+)/g)].map((m) => [m[1], m[2]])),
      ) as Record<string, string>;
    const day = tokens(introSheet, ".intro");
    expect(tokens(sheet, ".boot")).toMatchObject({
      "--boot-paper": day["--paper"],
      "--ink": day["--ink"],
      "--accent": day["--accent"],
      "--sheet": day["--sheet"],
      "--tower": day["--tower"],
      "--surface-2": day["--surface-2"],
    });
    const dark = tokens(introSheet, ".intro[data-dark]");
    const tower = tokens(introSheet, ".intro[data-dark] .tw-d");
    expect(tokens(sheet, 'html:not([data-theme="light"]) .boot')).toEqual({
      "--boot-paper": dark["--paper"],
      "--ink": dark["--ink"],
      "--accent": dark["--accent"],
      "--sheet": tower["--sheet"],
      "--tower": tower["--tower"],
      "--surface-2": tower["--surface-2"],
      "--glass": tower["--glass"],
    });
  });

  it("the map's line, which the loading screen lacks, is hidden until the map comes", () => {
    const hidden = cssRules(introSheet).filter((r) => /visibility:\s*hidden/.test(r.body));
    expect(hidden.map((r) => flat(r.selector))).toContain(".intro:not([data-near]) .cm-lane");
  });
});
