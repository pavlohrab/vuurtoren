/**
 * The intro at /intro: its places against the mock's, large letters, a turned phone, keys and
 * swipes, reduced motion, what it leaves behind, what it loads and offline use. The numbers in
 * intro-places.json were read from the mock's page (.plan/html/intro-mock.html) with `?w&h&rm`.
 */
import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

type Box = [number, number, number, number];
type Step = "1" | "2" | "2b" | "3";
type Places = Record<"text" | "button" | "skip" | "lamp" | "words", Box>;
const PLACES = JSON.parse(
  readFileSync(new URL("./intro-places.json", import.meta.url), "utf8"),
) as Record<string, Record<Step, Places>>;

const STEPS: Step[] = ["1", "2", "2b", "3"];
const PHONE = { width: 412, height: 892 };
/** Two clicks closer than this are a double tap, and the second does nothing. */
const BETWEEN = 450;

const sizeOf = (size: string) => {
  const [width, height] = size.split("x").map(Number) as [number, number];
  return { width, height };
};
const scene = (page: Page, n: number) =>
  expect(page.locator(".intro")).toHaveAttribute("data-scene", String(n));

async function open(page: Page, size = PHONE, still = true): Promise<void> {
  await page.setViewportSize(size);
  if (still) await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/intro?demo");
  await scene(page, 1);
  await page.evaluate(() => document.fonts.ready);
}

/** From the step before to this one, by the button. */
async function goTo(page: Page, step: Step): Promise<void> {
  if (step !== "1") {
    await page.locator(".st-btn").click();
    if (step === "2b") await expect(page.locator(".intro")).toHaveAttribute("data-lamp", "on");
    else await scene(page, Number(step));
  }
  await page.waitForTimeout(BETWEEN);
}

const places = (page: Page, step: Step) =>
  page.evaluate((step) => {
    const root = document.querySelector(".intro")!;
    const origin = root.getBoundingClientRect();
    const box = (selector: string) => {
      const r = root.querySelector(selector)!.getBoundingClientRect();
      return [r.x - origin.x, r.y - origin.y, r.width, r.height];
    };
    return {
      text: box(`.st-txt[data-t="${step}"]:not(.st-day)`),
      button: box(".st-btn"),
      skip: box(".st-skip"),
      lamp: box(".st-lamp"),
      words: box(".st-words"),
    };
  }, step) as Promise<Places>;

/** The part that is furthest from the mock, with how far it is in px. */
function furthest(here: Places, mock: Places): { part: string; by: number } {
  let worst = { part: "", by: 0 };
  for (const part of Object.keys(mock) as (keyof Places)[])
    mock[part].forEach((v, i) => {
      const by = Math.abs(here[part][i]! - v);
      if (by > worst.by) worst = { part: `${part}[${i}]`, by };
    });
  return worst;
}

for (const [size, mock] of Object.entries(PLACES))
  test(`each step stands as in the mock at ${size}`, async ({ page }) => {
    await open(page, sizeOf(size));
    let largest = 0;
    for (const step of STEPS) {
      await goTo(page, step);
      const { part, by } = furthest(await places(page, step), mock[step]);
      largest = Math.max(largest, by);
      expect.soft(by, `step ${step}, ${part}`).toBeLessThanOrEqual(1);
    }
    test.info().annotations.push({ type: "largest", description: `${largest}` });
    console.log(`${size}: largest difference ${largest.toFixed(2)} px`);
  });

/** What is cut, covered or out of reach at the step that shows. */
const faults = (page: Page, step: "0" | Step) =>
  page.evaluate((step) => {
    const root = document.querySelector<HTMLElement>(".intro")!;
    const rect = (s: string) => root.querySelector(s)!.getBoundingClientRect();
    const out: string[] = [];
    const meet = (a: DOMRect, b: DOMRect) =>
      Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
      Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1;
    const boxes: [string, string][] = [["Skip", ".st-skip"]];
    if (step === "0") boxes.push(["name", ".st-name"]);
    else {
      const text = `.st-txt[data-t="${step}"]:not(.st-day)`;
      boxes.push(["text", text], ["button", ".st-btn"]);
      if (step === "2" || step === "2b") boxes.push(["words", ".st-words"]);
      const t = root.querySelector<HTMLElement>(text)!;
      // Larger than its place, the text scrolls.
      if (t.scrollHeight > t.clientHeight + 1 && getComputedStyle(t).overflowY !== "auto")
        out.push(`text cut by ${t.scrollHeight - t.clientHeight}`);
      if (t.scrollWidth > t.clientWidth + 1) out.push("text too wide");
      const button = root.querySelector<HTMLElement>(".st-btn")!;
      if (button.scrollWidth > button.clientWidth + 1) out.push("button's word cut");
    }
    for (const [i, [name, s]] of boxes.entries()) {
      const r = rect(s);
      if (
        r.left < -0.5 ||
        r.top < -0.5 ||
        r.right > innerWidth + 0.5 ||
        r.bottom > innerHeight + 0.5
      )
        out.push(`${name} leaves the page`);
      for (const [other, o] of boxes.slice(i + 1))
        if (meet(r, rect(o))) out.push(`${name} on ${other}`);
    }
    for (const s of [".st-skip", ...(step === "0" ? [] : [".st-btn"])]) {
      const r = rect(s);
      const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      if (!top?.closest(s)) out.push(`${s} cannot be reached`);
    }
    return out;
  }, step);

/**
 * As Android's own letter size: every px letter is larger, also the hidden line that measures it
 * and the size that the script gives the Dutch words.
 */
const zoomText = (page: Page, by: number) =>
  page.evaluate((by) => {
    const larger = (rules: CSSRuleList) => {
      for (const rule of rules) {
        if (rule instanceof CSSGroupingRule) larger(rule.cssRules);
        if (!(rule instanceof CSSStyleRule) || !rule.selectorText.includes(".intro")) continue;
        rule.style.cssText = rule.style.cssText.replace(
          /(?<![-\w])(font(?:-size)?:)([^;]*)/g,
          (_, name: string, value: string) =>
            name +
            value.replace(/([\d.]+)(px|rem)/g, (_, n: string, unit: string) => `${+n * by}${unit}`),
        );
      }
    };
    for (const sheet of document.styleSheets) larger(sheet.cssRules);
    const words = document.querySelector<HTMLElement>(".st-words")!;
    const set = (v: string) => words.style.setProperty("font-size", `${parseFloat(v) * by}px`);
    set(words.style.fontSize);
    Object.defineProperty(words.style, "fontSize", { set });
    dispatchEvent(new Event("resize"));
  }, by);

for (const by of [1.3, 1.5, 2])
  for (const how of ["zoom of text", "root size"])
    test(`letters at ${by * 100}% by ${how}: nothing cut or covered`, async ({ page }) => {
      for (const size of ["320x640", "412x892", "915x412", "1440x900"]) {
        await open(page, sizeOf(size));
        if (how === "zoom of text") await zoomText(page, by);
        else
          await page.evaluate((px) => {
            document.documentElement.style.fontSize = `${px}px`;
            dispatchEvent(new Event("resize"));
          }, 14.5 * by);
        for (const step of STEPS) {
          await goTo(page, step);
          expect.soft(await faults(page, step), `${size}, step ${step}`).toEqual([]);
        }
      }
    });

test("turned at each step, also in a move: the same step, the lamp still lit", async ({ page }) => {
  await open(page, PHONE, false);
  const turned = { width: 915, height: 412 };
  for (const step of STEPS) {
    if (step !== "1") {
      await page.waitForTimeout(BETWEEN);
      await page.locator(".st-btn").click();
    }
    // In the middle of the move.
    await page.waitForTimeout(300);
    for (const size of [turned, PHONE, turned]) await page.setViewportSize(size);
    await scene(page, Number(step[0]));
    await expect(page.locator(".intro")).toHaveAttribute("data-lamp", step === "2b" ? "on" : "off");
    // At rest it stands as in the mock at the new size.
    await expect
      .poll(async () => furthest(await places(page, step), PLACES["915x412"]![step]).by, {
        message: `step ${step}`,
      })
      .toBeLessThanOrEqual(1);
    await page.setViewportSize(PHONE);
  }
});

test("the whole way with the keyboard, and with a swipe forward and back", async ({ page }) => {
  await open(page, { width: 1440, height: 900 });
  const root = page.locator(".intro");
  const key = (k: string) => page.keyboard.press(k);
  await expect(root).toBeFocused();
  await key("Tab");
  await expect(page.locator(".st-btn")).toBeFocused();
  await key("Tab");
  await expect(page.locator(".st-skip")).toBeFocused();
  await key("ArrowRight");
  await scene(page, 2);
  await key("Alt+ArrowRight");
  await key("Control+ArrowRight");
  await expect(root).toHaveAttribute("data-lamp", "off");
  await key("ArrowRight");
  await expect(root).toHaveAttribute("data-lamp", "on");
  await key("ArrowRight");
  await scene(page, 3);

  const swipe = async (from: number, to: number) => {
    await page.mouse.move(from, 450);
    await page.mouse.down();
    await page.mouse.move(to, 450, { steps: 4 });
    await page.mouse.up();
  };
  await swipe(400, 800);
  await scene(page, 2);
  await swipe(400, 800);
  await scene(page, 1);
  await swipe(800, 400);
  await scene(page, 2);

  await root.focus();
  await key("Tab");
  await expect(page.locator(".st-btn")).toBeFocused();
  while ((await root.getAttribute("data-scene")) !== "3") await key("Enter");
  await key("Enter");
  await expect(page).toHaveURL(/\/welcome/);
});

type Point = [number, number];

/** Real touch events, which the browser may take for scrolling (a mouse never is). */
async function finger(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", at: Point[]) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: at.map(([x, y], id) => ({ x, y, id })),
    });
  return {
    send,
    async swipe(from: Point, by: Point) {
      await send("touchStart", [from]);
      for (let i = 1; i <= 8; i++)
        await send("touchMove", [[from[0] + (by[0] * i) / 8, from[1] + (by[1] * i) / 8]]);
      await send("touchEnd", []);
    },
  };
}
const textAt = (page: Page, step: Step) => page.locator(`.st-txt[data-t="${step}"]:not(.st-day)`);
const middle = async (page: Page, step: Step): Promise<Point> => {
  const box = (await textAt(page, step).boundingBox())!;
  return [box.x + box.width / 2, box.y + box.height / 2];
};
const lamp = (page: Page, on: "on" | "off") =>
  expect(page.locator(".intro")).toHaveAttribute("data-lamp", on);

test.describe("by touch", () => {
  test.use({ hasTouch: true });

  test("a swipe that starts on the text goes on and back, at every step", async ({ page }) => {
    await open(page);
    const touch = await finger(page);
    const swipe = async (step: Step, by: number) => {
      await page.waitForTimeout(BETWEEN);
      const [x, y] = await middle(page, step);
      await touch.swipe([x - by / 2, y], [by, 0]);
    };
    await swipe("1", -200);
    await scene(page, 2);
    await swipe("2", -200);
    await lamp(page, "on");
    await swipe("2b", -200);
    await scene(page, 3);
    await swipe("3", 200);
    await scene(page, 2);
    await swipe("2", 200);
    await scene(page, 1);
  });

  test("two fingers are no swipe", async ({ page }) => {
    await open(page);
    const touch = await finger(page);
    for (const step of STEPS) {
      await goTo(page, step);
      await touch.send("touchStart", [[80, 500]]);
      await touch.send("touchStart", [
        [80, 500],
        [330, 500],
      ]);
      await touch.send("touchEnd", []);
      await scene(page, Number(step[0]));
      await lamp(page, step === "2b" ? "on" : "off");
      await expect(page).toHaveURL(/\/intro/);
    }
  });

  test("very large letters on a low, wide page: the text scrolls, once", async ({ page }) => {
    await open(page, { width: 915, height: 412 });
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "29px";
      dispatchEvent(new Event("resize"));
    });
    const touch = await finger(page);
    const text = textAt(page, "3");
    const at = () => text.evaluate((t) => t.scrollTop);
    const copy = () => page.locator(".st-day").evaluate((t) => t.scrollTop);
    const fades = () => text.evaluate((t) => getComputedStyle(t).maskImage !== "none");
    for (const step of STEPS) await goTo(page, step);
    expect(await text.evaluate((t) => t.scrollHeight - t.clientHeight)).toBeGreaterThan(1);
    expect(await fades()).toBe(true);
    // Up and down by finger scrolls it, and is no swipe.
    const [x, y] = await middle(page, "3");
    await touch.swipe([x, y + 60], [0, -120]);
    await expect.poll(at).toBeGreaterThan(0);
    await expect.poll(async () => (await copy()) - (await at())).toBe(0);
    await scene(page, 3);
    await text.evaluate((t) => (t.scrollTop = 0));
    for (const from of [".intro", ".st-skip", ".st-btn"]) {
      await page.locator(from).focus();
      await page.keyboard.press("ArrowDown");
      await expect.poll(at, { message: from }).toBeGreaterThan(0);
      await expect.poll(async () => (await copy()) - (await at())).toBe(0);
      await page.keyboard.press("ArrowUp");
      await expect.poll(at, { message: from }).toBe(0);
    }
    for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowDown");
    await expect.poll(fades).toBe(false);
    // Sideways it is still a swipe, on the text too.
    await touch.swipe([x - 100, y], [200, 0]);
    await scene(page, 2);
  });

  test("where the text fits, it does not fade", async ({ page }) => {
    for (const size of [PHONE, { width: 915, height: 412 }, { width: 1440, height: 900 }]) {
      await open(page, size);
      for (const step of STEPS) {
        await goTo(page, step);
        await expect(page.locator(".st-txt[data-more]")).toHaveCount(0);
      }
    }
  });
});

/** The mean red of what is on the screen. */
const red = async (page: Page) =>
  page.evaluate(
    async (png) => {
      const picture = new Image();
      picture.src = `data:image/png;base64,${png}`;
      await picture.decode();
      const canvas = document.createElement("canvas");
      Object.assign(canvas, { width: picture.width, height: picture.height });
      const c = canvas.getContext("2d")!;
      c.drawImage(picture, 0, 0);
      const { data } = c.getImageData(0, 0, picture.width, picture.height);
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) sum += data[i]!;
      return (sum * 4) / data.length;
    },
    (await page.screenshot()).toString("base64"),
  );

test("reduced motion: nothing flashes between the two night steps", async ({ page }) => {
  await open(page);
  for (const press of ["ArrowRight", "ArrowLeft"]) {
    await page.waitForTimeout(1000);
    const before = await red(page);
    // Stopped in the same task as the step, so each moment of the fade can be looked at.
    await page.evaluate((key) => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      for (const a of document.getAnimations()) a.pause();
    }, press);
    const pictures: number[] = [];
    for (let ms = 0; ms <= 600; ms += ms < 200 ? 20 : 100) {
      await page.evaluate((ms) => {
        for (const a of document.getAnimations()) a.currentTime = ms;
      }, ms);
      pictures.push(await red(page));
    }
    await page.evaluate(() => document.getAnimations().forEach((a) => a.finish()));
    const after = await red(page);
    console.log(`${press}: red ${[before, ...pictures, after].map(Math.round).join(" ")}`);
    expect(Math.max(...pictures), press).toBeLessThanOrEqual(Math.max(before, after) + 1);
  }
});

test("Start slides on to the first question", async ({ page }) => {
  await open(page, PHONE, false);
  for (const step of STEPS) await goTo(page, step);
  await page.evaluate(() => {
    const real = document.startViewTransition.bind(document);
    const slid: unknown[] = ((window as unknown as { slid: unknown[] }).slid = []);
    document.startViewTransition = (arg) => {
      slid.push((arg as { types?: string[] }).types);
      return real(arg);
    };
  });
  await page.locator(".st-btn").click();
  await expect(page).toHaveURL(/\/welcome/);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { slid: unknown[] }).slid))
    .toEqual([["forward"]]);
});

for (const button of [".st-btn", ".st-skip"])
  test(`Enter held down on ${button} presses nothing on the next screen`, async ({ page }) => {
    await open(page);
    for (const step of STEPS) await goTo(page, step);
    await page.locator(button).focus();
    for (let i = 0; i < 20; i++) {
      await page.keyboard.down("Enter");
      await page.waitForTimeout(30);
    }
    await page.keyboard.up("Enter");
    await expect(page).toHaveURL(/\/welcome(\?demo=?)?$/);
    await expect(page.locator("h1")).toBeFocused();
  });

/** What runs on the page now, other than short fades. */
const moving = (page: Page) =>
  page.evaluate(() => {
    const fade = /^(opacity|color|background-color)$/;
    return document.getAnimations().flatMap((a) => {
      const { duration, delay } = a.effect!.getComputedTiming();
      const property = a instanceof CSSTransition ? a.transitionProperty : "";
      // The one animation of the script is the canvas's fade between steps.
      const plain =
        a instanceof CSSTransition
          ? fade.test(property)
          : !(a instanceof CSSAnimation) &&
            (a.effect as KeyframeEffect)
              .getKeyframes()
              .every((k) =>
                Object.keys(k).every((p) => /offset|easing|composite|opacity/i.test(p)),
              );
      if (plain && Number(duration) <= 200 && !delay) return [];
      const target = (a.effect as KeyframeEffect).target!;
      return [`${target.getAttribute("class")} ${property} ${String(duration)} ms`];
    });
  });

/** Frames asked for in one second. */
const frames = (page: Page) =>
  page.evaluate(async () => {
    const real = window.requestAnimationFrame;
    let asked = 0;
    window.requestAnimationFrame = (f) => {
      asked++;
      return real(f);
    };
    await new Promise((done) => setTimeout(done, 1000));
    window.requestAnimationFrame = real;
    return asked;
  });

test("reduced motion: only short fades, and no frames after the last step", async ({ page }) => {
  await open(page);
  for (const step of STEPS) {
    await page.waitForTimeout(BETWEEN);
    if (step !== "1") await page.locator(".st-btn").click();
    for (const wait of [0, 60]) {
      await page.waitForTimeout(wait);
      expect.soft(await moving(page), `step ${step}`).toEqual([]);
    }
  }
  // The tower's pieces come at step 3, and they only fade.
  const pieces = await page.locator(".st-tower .wxp").evaluateAll((all) => [
    ...new Set(
      all.map((e) => {
        const s = getComputedStyle(e);
        return `${s.transitionDuration} ${s.transform}`;
      }),
    ),
  ]);
  expect(pieces).toEqual(["0.2s none"]);
  await page.waitForTimeout(1500);
  expect(await moving(page)).toEqual([]);
  expect(await frames(page)).toBe(0);
});

test("after it, nothing is left", async ({ page }) => {
  await page.setViewportSize(PHONE);
  await page.goto("/settings?demo&section=reading");
  await expect(page.getByRole("heading", { level: 1, name: "Reading" })).toBeVisible();
  const cdp = await page.context().newCDPSession(page);
  const left = async () => {
    for (let i = 0; i < 3; i++) await cdp.send("HeapProfiler.collectGarbage");
    const listeners: Record<string, number> = {};
    for (const expression of ["window", "document"]) {
      const { result } = await cdp.send("Runtime.evaluate", { expression });
      const got = await cdp.send("DOMDebugger.getEventListeners", { objectId: result.objectId! });
      listeners[expression] = got.listeners.length;
    }
    const { usedSize } = await cdp.send("Runtime.getHeapUsage");
    return { listeners, heap: usedSize };
  };
  const inAndOut = async () => {
    await page.evaluate(() =>
      history.pushState(
        { __TSR_index: 1, key: "x", __TSR_key: "x" },
        "",
        "/intro?from=settings&demo",
      ),
    );
    await scene(page, 1);
    await page.locator(".st-skip").click();
    await expect(page.locator(".intro")).toHaveCount(0);
    // The click listener that takes a double tap stays for 300 ms.
    await page.waitForTimeout(BETWEEN);
  };
  for (let i = 0; i < 2; i++) await inAndOut();
  const two = await left();
  for (let i = 0; i < 3; i++) await inAndOut();
  const five = await left();
  expect(await page.locator("canvas").count()).toBe(0);
  expect(await frames(page)).toBe(0);
  expect(five.listeners).toEqual(two.listeners);
  console.log(`heap after 5 less heap after 2: ${five.heap - two.heap} bytes`);
  expect(five.heap - two.heap).toBeLessThanOrEqual(1024 * 1024);
});

test.describe("without the service worker", () => {
  test.use({ serviceWorkers: "block" });
  test("the intro's files load only here", async ({ page }) => {
    const got: string[] = [];
    page.on("request", (r) => {
      const file = new URL(r.url()).pathname;
      if (/\/assets\/.*intro/i.test(file)) got.push(file);
    });
    for (const url of ["/?demo", "/welcome?demo"]) {
      await page.goto(url);
      await page.waitForLoadState("networkidle");
    }
    expect(got).toEqual([]);
    await page.goto("/intro?demo");
    await scene(page, 1);
    expect(got.length).toBeGreaterThan(0);
  });
});

test("offline after the first load it opens", async ({ page, context }) => {
  await page.goto("/?demo");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.goto("/intro?demo");
  await scene(page, 1);
  await expect(page.locator(".intro canvas")).toHaveCount(1);
  const italic = () =>
    page.evaluate(() =>
      [...document.fonts].some((f) => f.family.includes("Intro Italic") && f.status === "loaded"),
    );
  await expect.poll(italic).toBe(true);
});
