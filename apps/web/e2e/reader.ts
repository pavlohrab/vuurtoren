/** What the reader's e2e files share: made-up words, slow English, the demo's long story and a swipe. */
import { type Page, expect } from "@playwright/test";

/** A made-up noun, so its English comes from the fake language server, not from the starter words. */
export const noun = (n: number): string => {
  let w = "";
  for (let k = 0, m = n + 7; k < 4; k++, m = Math.floor(m * 1.7) + 13)
    w += "bdfgklmnprst"[m % 12]! + "aeou"[Math.floor(m / 12) % 4]!;
  return `${w}k`;
};

/** English that is wider than its word. */
export const wide = (w: string) => `the rather long ${w} thing`;

/** The fake language server answers glosses after `ms`, as a slow phone network does. */
export async function slowGlosses(page: Page, ms: number, english = wide): Promise<void> {
  await page.route("**/nlp/gloss", async (route) => {
    const body = route.request().postDataJSON() as { words?: string[] };
    await new Promise((r) => setTimeout(r, ms));
    const answer = (w: string) => [{ pos: "noun", article: null, glosses: [english(w)] }];
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(Object.fromEntries((body.words ?? []).map((w) => [w, answer(w)]))),
    });
  });
}

/**
 * A long story of several screens to a page, in the demo, in Book. A new learner's start writes 5,000 words
 * to the database first, and with ten tests at once that took 27 of the 60 s a test has.
 */
export async function openDemoStory(page: Page): Promise<void> {
  await page.goto("/?demo");
  await page.goto("/library");
  await page.getByRole("tab", { name: "B2" }).click();
  await page
    .getByRole("button", { name: /Eline Vere/ })
    .first()
    .click();
  await expect(page.locator(".book .k-tok").first()).toBeVisible();
  await page.waitForTimeout(600);
}

/** The demo's long story (Eline Vere) with these reader prefs (`pages` "turn" or "scroll"). */
export async function openStory(page: Page, prefs: Record<string, unknown>): Promise<void> {
  await page.addInitScript(
    (p) => localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify(p)),
    prefs,
  );
  await page.goto("/?demo");
  await page.goto("/library");
  await page.getByRole("tab", { name: "B2" }).click();
  await page
    .getByRole("button", { name: /Eline Vere/ })
    .first()
    .click();
  await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(800);
}

/** A box on the screen, as `boundingBox()` gives it. */
export type Box = { x: number; y: number; width: number; height: number };

/** The box of the one element `selector` finds. */
export async function boxOf(page: Page, selector: string): Promise<Box> {
  const box = await page.locator(selector).boundingBox();
  expect(box, selector).not.toBeNull();
  return box!;
}

/** The bar's box `a` and the float's box `b` are the same, within 1 px. */
export function expectSameBox(a: Box, b: Box, what: string): void {
  for (const k of ["x", "y", "width", "height"] as const)
    expect(Math.abs(a[k] - b[k]), `${what} ${k}: bar ${a[k]}, float ${b[k]}`).toBeLessThanOrEqual(
      1,
    );
}

/**
 * On a phone with the bars down, the float's box keeps the bar's x centre, is 34 × 32 on the
 * band's foot, and ends at least 6 px above the text. The band is `.book-margin`'s box; the text's
 * top is the top of `.book-vp, .scroll-flow`.
 */
export async function expectInBand(page: Page, bar: Box, float: Box, what: string): Promise<void> {
  const band = await boxOf(page, ".book-margin");
  const textTop = await page.evaluate(
    () => document.querySelector(".book-vp, .scroll-flow")!.getBoundingClientRect().top,
  );
  const cx = (b: Box) => b.x + b.width / 2;
  const foot = band.y + band.height - 2;
  const bottom = float.y + float.height;
  expect(
    Math.abs(cx(float) - cx(bar)),
    `${what} x centre: bar ${cx(bar)}, float ${cx(float)}`,
  ).toBeLessThanOrEqual(1);
  expect(Math.abs(float.width - 34), `${what} width: 34, float ${float.width}`).toBeLessThanOrEqual(
    1,
  );
  expect(
    Math.abs(float.height - 32),
    `${what} height: 32, float ${float.height}`,
  ).toBeLessThanOrEqual(1);
  expect(
    Math.abs(bottom - foot),
    `${what} bottom: band foot ${foot}, float ${bottom}`,
  ).toBeLessThanOrEqual(1);
  expect(
    textTop - bottom,
    `${what} clear of the text: text ${textTop}, float ${bottom}`,
  ).toBeGreaterThanOrEqual(5.5);
  expect(float.y, `${what} top: 0, float ${float.y}`).toBeGreaterThanOrEqual(0);
}

/** A point in the middle third of the page that is not on a word. */
export async function emptyMiddle(page: Page): Promise<{ x: number; y: number }> {
  const spot = await page.evaluate(() => {
    const r = document.querySelector(".book-vp, .scroll-flow")!.getBoundingClientRect();
    for (let y = r.top + r.height * 0.3; y < r.bottom - r.height * 0.3; y += 3) {
      for (let x = r.left + r.width * 0.4; x < r.left + r.width * 0.6; x += 4) {
        const el = document.elementFromPoint(x, y);
        if (el && !el.closest(".k-tok, a, button, input, .k-gmark")) return { x, y };
      }
    }
    return null;
  });
  expect(spot).not.toBeNull();
  return spot!;
}

/** A paragraph of three sentences. */
export const PARA =
  "Vandaag reis ik met de trein naar Amsterdam. De reis duurt een uur, dus ik lees een boek. Het boek gaat over een meisje dat in een klein dorp woont.";

/** A pasted text: each heading line (guessed on open) then a paragraph. */
export const withHeadings = (n: number, para = PARA): string =>
  Array.from({ length: n }, (_, k) => `Hoofdstuk ${k + 1}\n\n${para}`).join("\n\n");

/**
 * On Add text: paste `text`, give it `title` and add it. The title comes after the text, since on a
 * computer its field shows once there is a text. The caller waits for the text to open.
 */
export async function addText(page: Page, text: string, title: string): Promise<void> {
  await page.getByLabel(/^Dutch text/).fill(text);
  await page.getByLabel("Title (optional)").fill(title);
  await page.getByRole("button", { name: "Add text" }).click();
}

/** Paste `text` in the demo with these reader prefs, and open it; a long text may take `wait` ms. */
export async function openPasted(
  page: Page,
  prefs: Record<string, unknown>,
  text: string,
  title = "Een dag met koppen",
  wait = 10_000,
): Promise<void> {
  await page.addInitScript(
    (p) => localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify(p)),
    prefs,
  );
  await page.goto("/?demo");
  await page.goto("/import");
  await addText(page, text, title);
  await page.waitForURL(/\/read\//, { timeout: wait });
  await expect(page.locator(".k-reader .k-tok").first()).toBeVisible({ timeout: wait });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
}

/** The reader's bars up (a phone opens with them down). */
export async function barsUp(page: Page): Promise<void> {
  if ((await page.locator("html").getAttribute("data-book-bare")) !== null)
    await page.getByRole("button", { name: "Reading controls" }).click();
  await expect(page.locator("html")).not.toHaveAttribute("data-book-bare", "");
  await page.waitForTimeout(400);
}

/** Open Contents from the bar. */
export async function openContents(page: Page): Promise<void> {
  await barsUp(page);
  await page.locator(".rbar-contents:visible").click();
  const isPhone = await page.evaluate(
    () => window.matchMedia("(max-width: 699px), (max-height: 559px)").matches,
  );
  // A column (complementary) on a computer, a modal sheet (dialog) on a phone.
  await expect(
    page.getByRole(isPhone ? "dialog" : "complementary", { name: "Contents" }),
  ).toHaveAttribute("data-open", "");
  await page.waitForTimeout(500);
}

/** Save a screenshot to `dir` as `name`.png, when a folder for screenshots is given. */
export async function shot(page: Page, dir: string | undefined, name: string): Promise<void> {
  if (!dir) return;
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${dir}/${name}.png` });
}

/**
 * A real finger swipe (Chromium's touch input over CDP) from `from` to `to`, in `steps` moves with
 * `pause` ms after each. The browser turns it into touch pointer events, and decides itself
 * whether the page may pan instead (touch-action). `radius` gives the finger a size.
 */
export async function swipe(
  page: Page,
  from: [number, number],
  to: [number, number],
  {
    steps = 6,
    pause = 0,
    radius = true,
  }: { steps?: number; pause?: number; radius?: boolean } = {},
): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const point = (x: number, y: number) => [
    radius ? { x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 } : { x, y },
  ];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(...from) });
  for (let i = 1; i <= steps; i++) {
    const x = from[0] + ((to[0] - from[0]) * i) / steps;
    const y = from[1] + ((to[1] - from[1]) * i) / steps;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(x, y) });
    if (pause) await new Promise((r) => setTimeout(r, pause));
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

/** Where the book's text is moved to, in px (0 on the first screen). */
export const flowX = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const flow = document.querySelector<HTMLElement>(".book > .book-inner .book-flow")!;
    return new DOMMatrix(getComputedStyle(flow).transform).m41;
  });

/** The token index of the first word all on the book's screen. */
export const firstWordOnScreen = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const vp = document.querySelector(".book-vp")!.getBoundingClientRect();
    const el = [
      ...document.querySelectorAll<HTMLElement>(".book > .book-inner .k-tok[data-i]"),
    ].find((t) => {
      const r = t.getBoundingClientRect();
      return r.left >= vp.left && r.right <= vp.right;
    });
    return Number(el?.dataset["i"] ?? -1);
  });

/** Every frame of a pull on the word sheet: the text's lift, where the text is, the peek's height. */
export interface SheetPull {
  /** `--book-lift` on the text, in px. */
  lifts: number[];
  /** How far the text is moved up, in px. */
  moved: number[];
  /** `--sheet-peek` on the sheet, in px. */
  peeks: number[];
}

/** The reader's word card where it is open: a sheet on a phone, else in the panel. */
export const CARD = '.k-sheet[data-live="page"][data-state="open"], .inspector-panel:not([inert])';

/**
 * The sheet and the text under it are at rest: the card has its word (the peek part is there), no
 * transition runs on either, and the lift is the same on two checks in a row.
 */
async function sheetAtRest(page: Page, size: "peek" | "full"): Promise<void> {
  let last = "";
  await expect
    .poll(
      async () => {
        const now = await page.evaluate((size) => {
          const sheet = document.querySelector<HTMLElement>(".k-sheet")!;
          const text = document.querySelector(".book-vp, .scroll-lift")!;
          const moving =
            sheet.hasAttribute("data-moving") ||
            [sheet, text].some((el) => el.getAnimations().length > 0);
          const ready = sheet.dataset["size"] === size && !!sheet.querySelector(".k-wc-sentence");
          return ready && !moving ? getComputedStyle(text).getPropertyValue("--book-lift") : "";
        }, size);
        const still = now !== "" && now === last;
        last = now;
        return still;
      },
      { intervals: [150] },
    )
    .toBe(true);
}

/**
 * With a word's sheet open at its peek, pull the sheet up to full by its handle and back down to
 * the peek: a finger at 60 Hz on a CPU 4 times slower, as a phone's. Every frame is recorded,
 * from before the first touch until both are at rest again.
 */
export async function pullSheetUpAndDown(page: Page): Promise<SheetPull> {
  await sheetAtRest(page, "peek");
  await page.evaluate(() => {
    const w = window as unknown as { __pull: SheetPull; __pulling: boolean };
    w.__pull = { lifts: [], moved: [], peeks: [] };
    w.__pulling = true;
    const frame = () => {
      if (!w.__pulling) return;
      const sheet = document.querySelector<HTMLElement>(".k-sheet")!;
      const text = document.querySelector(".book-vp, .scroll-lift")!;
      const style = getComputedStyle(text);
      w.__pull.lifts.push(parseFloat(style.getPropertyValue("--book-lift")) || 0);
      w.__pull.moved.push(style.transform === "none" ? 0 : -new DOMMatrix(style.transform).m42);
      w.__pull.peeks.push(parseFloat(getComputedStyle(sheet).getPropertyValue("--sheet-peek")));
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  const drag = async (dy: number) => {
    const grip = (await page.locator(".k-sheet-strip").boundingBox())!;
    const x = grip.x + grip.width / 2;
    const y = grip.y + grip.height / 2;
    const at = (k: number) => [
      { x, y: y + (dy * k) / 36, id: 1, radiusX: 4, radiusY: 4, force: 1 },
    ];
    const t0 = Date.now();
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
    for (let k = 1; k <= 36; k++) {
      const wait = t0 + k * 16.7 - Date.now();
      if (wait > 0) await new Promise((r) => setTimeout(r, wait));
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(k) });
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  await drag(-300);
  await sheetAtRest(page, "full");
  await drag(300);
  await sheetAtRest(page, "peek");
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  await cdp.detach();
  return page.evaluate(() => {
    const w = window as unknown as { __pull: SheetPull; __pulling: boolean };
    w.__pulling = false;
    return w.__pull;
  });
}

/** What a pull should leave alone: the text keeps its lift (above 0) and does not move, and the peek is never negative. */
export function expectTextStill(pull: SheetPull): void {
  const lift = pull.lifts[0]!;
  expect.soft(lift, "a low word lifts the text at the peek").toBeGreaterThan(0);
  expect
    .soft(new Set(pull.lifts), "the lift stays the same while the card is pulled")
    .toEqual(new Set([lift]));
  expect
    .soft(Math.min(...pull.lifts), "the lift never goes to 0 while the card is open")
    .toBeGreaterThan(0);
  const moved = pull.moved.map((m) => Math.abs(m - pull.moved[0]!));
  expect.soft(Math.max(...moved), "the text does not move").toBeLessThan(1);
  expect.soft(Math.min(...pull.peeks), "--sheet-peek is never negative").toBeGreaterThan(0);
}

export interface Word {
  i: number;
  x: number;
  y: number;
}

/**
 * Words fully on screen, in the body text (not a heading), around the middle of the text area:
 * `n` of them in a row on one line, in the words under `within` (Side by side's Dutch is
 * `.k-sbs-nl`).
 */
export async function wordsOnScreen(page: Page, n = 3, within = ".k-reader"): Promise<Word[]> {
  const got = await page.evaluate(
    ([n, within]) => {
      const area = document.querySelector(".book-vp, .scroll-flow")!.getBoundingClientRect();
      const words = [...document.querySelectorAll<HTMLElement>(`${within} .k-tok[data-i]`)]
        .filter((el) => !el.closest(".k-head, .book-leaves"))
        .map((el) => ({ el, r: el.getBoundingClientRect() }))
        .filter(
          ({ r }) =>
            r.width > 0 &&
            r.left >= area.left + 30 &&
            r.right <= area.right - 30 &&
            r.top >= area.top + area.height * 0.3 &&
            r.bottom <= area.top + area.height * 0.7,
        );
      for (let k = 0; k + n <= words.length; k++) {
        const run = words.slice(k, k + n);
        const ids = run.map(({ el }) => Number(el.dataset["i"]));
        const line = run.every(({ r }) => Math.abs(r.top - run[0]!.r.top) < 2);
        if (line && ids.every((id, j) => j === 0 || id > ids[j - 1]!))
          return run.map(({ el, r }) => ({
            i: Number(el.dataset["i"]),
            x: r.left + r.width / 2,
            y: r.top + r.height / 2,
          }));
      }
      return null;
    },
    [n, within] as const,
  );
  expect(got, "words in a row on one line").not.toBeNull();
  return got!;
}

/** A finger down at `from`, held `ms`, moved through `path`, and lifted. */
export async function finger(
  page: Page,
  from: { x: number; y: number },
  ms: number,
  path: { x: number; y: number }[] = [],
): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const at = (p: { x: number; y: number }) => [{ ...p, id: 1, radiusX: 4, radiusY: 4 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(from) });
  await page.waitForTimeout(ms);
  for (const p of path) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(p) });
    await page.waitForTimeout(16);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

/** The selected words, by token index. */
export const selected = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>(".k-reader .k-tok[data-sel]")].map((el) =>
      Number(el.dataset["i"]),
    ),
  );

/**
 * Where Book is: the page in its foot line ("Page 2 of 11", without the minutes left, which drop
 * as pages are seen) and the first word on screen.
 */
export const bookAt = (page: Page) =>
  page.evaluate(() => {
    const vp = document.querySelector(".book-vp")!.getBoundingClientRect();
    const first = [...document.querySelectorAll<HTMLElement>(".book .k-tok[data-i]")].find((t) => {
      if (t.closest(".book-leaves")) return false;
      const r = t.getBoundingClientRect();
      return r.left >= vp.left && r.right <= vp.right;
    });
    const where = document.querySelector(".book-left > span")?.textContent;
    return `${where} @${first?.dataset["i"]}`;
  });

/** The words of the text from token `a` to token `b`. */
export function between(page: Page, a: number, b: number): Promise<number[]> {
  return page.evaluate(
    ([a, b]) =>
      [...document.querySelectorAll<HTMLElement>(".k-reader .k-tok[data-i]")]
        .filter((el) => !el.closest(".book-leaves"))
        .map((el) => Number(el.dataset["i"]))
        .filter((i) => i >= a && i <= b),
    [a, b] as const,
  );
}

/** The fonts are in and the words have stopped moving (the same box on two frames). */
export async function settled(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<boolean>((done) => {
            const box = () => {
              const t = document.querySelector(".k-reader .k-tok")?.getBoundingClientRect();
              const e = document.querySelector(".k-reader")?.getBoundingClientRect();
              return `${t?.top},${t?.left},${e?.height}`;
            };
            const first = box();
            requestAnimationFrame(() => requestAnimationFrame(() => done(first === box())));
          }),
      ),
    )
    .toBe(true);
}

/**
 * Show the reading controls. A phone hides them on opening and 4 s after the last touch on them
 * (CONTROLS_IDLE_MS, ReaderPage.tsx); hidden is `data-book-bare` on the page. The bar still
 * counts as visible while it slides away, so its visibility does not say whether it is going,
 * and controls that are shown may go at any moment. So on a phone they are let go first and
 * then shown with Reading controls (⋯), which gives the next steps the full 4 s. A computer
 * hides them only on a tap in the middle of the page.
 */
export async function showControls(page: Page): Promise<void> {
  const html = page.locator("html");
  const phone = await page.evaluate(
    () => matchMedia("(max-width: 699px), (max-height: 559px)").matches,
  );
  if (phone) await expect(html).toHaveAttribute("data-book-bare", "");
  if ((await html.getAttribute("data-book-bare")) !== null)
    await page.getByRole("button", { name: "Reading controls" }).click();
  await expect(html).not.toHaveAttribute("data-book-bare");
}

export async function tab(page: Page, name: string): Promise<void> {
  const tabEl = page.getByRole("tab", { name });
  if (await tabEl.isVisible()) await tabEl.click();
  else {
    // A phone has the modes in a menu.
    const modeBtn = page.getByRole("button", { name: /^Reading mode:/ });
    await showControls(page);
    await modeBtn.click();
    await page.getByRole("radio", { name: new RegExp(`^${name}`) }).click();
  }
  await settled(page);
}

/** Switch the page mode in the reading settings. */
export async function setPages(page: Page, name: "Book" | "Scroll"): Promise<void> {
  const settings = page.getByRole("button", { name: "Reading settings" });
  await showControls(page);
  await settings.click();
  await page.getByRole("radio", { name }).click();
  await page.keyboard.press("Escape");
  await settled(page);
}
