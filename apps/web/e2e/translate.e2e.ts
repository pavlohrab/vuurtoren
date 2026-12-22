/**
 * Translate on a selection, on a phone in Scroll: with the pane open the bar sits above or below
 * the selected sentences, never over them, so a Dutch word a tap colors stays in view; and
 * opening Translate keeps the bar on the side it had. On a phone and a computer, in Book and
 * Scroll, the English of the held word is marked.
 */
import { type Page, expect, test } from "@playwright/test";

/** The demo's "Een dag in Utrecht" (pairs from the mock), in Scroll. */
async function open(
  page: Page,
  size = { width: 412, height: 900 },
  pages: "turn" | "scroll" = "scroll",
): Promise<void> {
  await page.setViewportSize(size);
  await page.addInitScript(
    (pages) => localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages })),
    pages,
  );
  await page.goto("/?demo");
  await page.goto("/read/t-utrecht");
  await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(600);
}

const word = (page: Page, text: string) =>
  page
    .locator(".reader-turn .k-reader .k-tok[data-i]", { hasText: new RegExp(`^${text}$`) })
    .first();

/** A mouse held on the word past the long press. */
async function hold(page: Page, text: string): Promise<void> {
  const b = (await word(page, text).boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  await page.waitForTimeout(300);
}

/**
 * The words of the held word's sentence (from the text's punctuation between words) and the
 * colored pairs that lie under the bar.
 */
async function underBar(page: Page, held: number): Promise<string[]> {
  return page.evaluate((held) => {
    const bar = document.querySelector(".sel-bar")!.getBoundingClientRect();
    const over = (r: DOMRect) =>
      r.width > 0 &&
      r.left < bar.right &&
      r.right > bar.left &&
      r.top < bar.bottom &&
      r.bottom > bar.top;
    const words = [
      ...document.querySelectorAll<HTMLElement>(".reader-turn .k-reader .k-tok[data-i]"),
    ];
    const between = (a: HTMLElement, b: HTMLElement) => {
      const r = document.createRange();
      r.setStartAfter(a);
      r.setEndBefore(b);
      return /[.!?]/.test(r.toString());
    };
    const at = words.findIndex((w) => Number(w.dataset["i"]) === held);
    let a = at;
    while (a > 0 && !between(words[a - 1]!, words[a]!)) a--;
    let b = at;
    while (b < words.length - 1 && !between(words[b]!, words[b + 1]!)) b++;
    const out: string[] = [];
    for (let k = a; k <= b; k++)
      if (over(words[k]!.getBoundingClientRect())) out.push(words[k]!.textContent ?? "");
    for (const box of document.querySelectorAll<HTMLElement>(".reader-turn .hl-box"))
      if (over(box.getBoundingClientRect())) out.push(`box ${box.dataset["c"]}`);
    return out;
  }, held);
}

const side = (page: Page) => page.locator(".sel-bar").getAttribute("data-side");

test("a sentence over two lines, the bar below it: Translate never covers its Dutch", async ({
  page,
}) => {
  await open(page);
  await hold(page, "Utrecht");
  const bar = page.getByRole("dialog", { name: "Selection" });
  await expect(bar).toBeVisible();
  const before = await side(page);
  await bar.getByRole("button", { name: "Translate" }).click();
  await expect(bar.locator(".tr-en")).toContainText("canals");
  for (const w of await bar.locator(".tr-w").all()) await w.click();
  await page.waitForTimeout(400);
  expect(await side(page)).toBe(before);
  expect(await page.locator(".reader-turn .hl-box").count()).toBeGreaterThan(0);
  const utrecht = Number(await word(page, "Utrecht").getAttribute("data-i"));
  expect(await underBar(page, utrecht)).toEqual([]);
});

test("the bar above the selection stays above when Translate opens", async ({ page }) => {
  // A long text, so the held word's sentence sits low on the screen with room above it.
  await page.setViewportSize({ width: 412, height: 900 });
  await page.addInitScript(() =>
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" })),
  );
  await page.goto("/?demo");
  await page.goto("/library");
  await page.locator("summary", { hasText: "Other levels" }).first().click();
  await page
    .getByRole("button", { name: /Eline Vere/ })
    .first()
    .click();
  await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(800);
  // A word two thirds down the text area.
  const held = await page.evaluate(() => {
    const area = document.querySelector(".scroll-flow")!.getBoundingClientRect();
    const y = area.top + area.height * 0.66;
    const w = [...document.querySelectorAll<HTMLElement>(".reader-turn .k-reader .k-tok[data-i]")]
      .filter((e) => !e.closest(".k-head"))
      .find((e) => {
        const r = e.getBoundingClientRect();
        return r.top <= y && r.bottom >= y && r.left > 60 && r.right < area.right - 60;
      })!;
    const r = w.getBoundingClientRect();
    return { i: Number(w.dataset["i"]), x: r.left + r.width / 2, y: r.top + r.height / 2 };
  });
  await page.mouse.move(held.x, held.y);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  await page.waitForTimeout(300);
  const bar = page.getByRole("dialog", { name: "Selection" });
  await expect(bar).toBeVisible();
  expect(await side(page), "before Translate").toBe("top");
  await bar.getByRole("button", { name: "Translate" }).click();
  await expect(bar.locator(".tr-pane")).toBeVisible();
  await expect(bar.locator(".tr-pane [role=status]")).toHaveCount(0);
  await page.waitForTimeout(400);
  expect(await side(page), "with Translate open").toBe("top");
  expect(await underBar(page, held.i)).toEqual([]);
});

test("each English word is a target at least 24 px wide, and the English does not move", async ({
  page,
}) => {
  await open(page);
  await hold(page, "Utrecht");
  const bar = page.getByRole("dialog", { name: "Selection" });
  await bar.getByRole("button", { name: "Translate" }).click();
  await expect(bar.locator(".tr-en")).toContainText("canals");
  const got = await page.evaluate(() => {
    const en = document.querySelector(".tr-en")!;
    const words = [...en.querySelectorAll<HTMLElement>(".tr-w")];
    /** Where each piece of the English text is on the screen. */
    const textAt = () => {
      const out: number[] = [];
      const walker = document.createTreeWalker(en, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const r = document.createRange();
        r.selectNodeContents(n);
        for (const b of r.getClientRects())
          out.push(Math.round(b.left * 10), Math.round(b.top * 10));
      }
      return out;
    };
    const padded = textAt();
    const widths = words.map((w) => ({ w: w.textContent, width: w.getBoundingClientRect().width }));
    const pads = words.map((w) => w.getAttribute("style") ?? "");
    for (const w of words) w.removeAttribute("style");
    const bare = textAt();
    words.forEach((w, k) => w.setAttribute("style", pads[k]!));
    return {
      widths,
      moved: JSON.stringify(padded) !== JSON.stringify(bare),
      short: pads.filter(Boolean).length,
    };
  });
  expect(got.short, "the English has short words").toBeGreaterThan(0);
  for (const { w, width } of got.widths) expect(width, `"${w}"`).toBeGreaterThanOrEqual(23.9);
  expect(got.moved).toBe(false);
  await page.screenshot({ path: test.info().outputPath("translate-targets.png") });
});

test("with forced colors, only the marked English words are underlined", async ({ page }) => {
  await page.emulateMedia({ forcedColors: "active" });
  await open(page);
  await hold(page, "bel");
  const bar = page.getByRole("dialog", { name: "Selection" });
  await bar.getByRole("button", { name: "Translate" }).click();
  await expect(bar.locator(".tr-en")).toContainText("calling");
  const underlined = await bar
    .locator(".tr-w")
    .evaluateAll((words) =>
      words
        .filter((w) => getComputedStyle(w).textDecorationLine === "underline")
        .map((w) => w.textContent),
    );
  expect(underlined).toEqual(["'m", "calling"]);
});

/** A style's computed value on a span put inside Translate's pane, to compare the marks with. */
const probe = (page: Page, style: string, prop: "backgroundColor" | "color") =>
  page.locator(".tr-pane").evaluate(
    (pane, [style, prop]) => {
      const el = pane.appendChild(document.createElement("span"));
      el.setAttribute("style", style);
      const value = getComputedStyle(el)[prop];
      el.remove();
      return value;
    },
    [style, prop] as const,
  );

/** What paints a word's or a space's mark (reader.css, .tr-ink). */
const INK = ".tr-w[data-sel] .tr-ink, .tr-gap[data-sel]";
const TINT = "background: color-mix(in srgb, var(--accent) 30%, transparent)";

/** The marked pieces of the English, in order: their boxes, a space at a line's end left out. */
const inks = (page: Page) =>
  page.locator(".tr-en").evaluate(
    (en, sel) =>
      [...en.querySelectorAll<HTMLElement>(sel)]
        .map((el) => {
          const { left, right, top, bottom } = el.getBoundingClientRect();
          return { text: el.textContent, left, right, top, bottom };
        })
        .filter((b) => b.right - b.left > 0.5),
    INK,
  );
type Ink = Awaited<ReturnType<typeof inks>>[number];

/**
 * The marked pieces by line. On each line they share one top and one bottom and leave no hole,
 * but before a word of `after`, which follows punctuation.
 */
function bands(boxes: Ink[], after: string[] = []): Ink[][] {
  const lines: Ink[][] = [];
  for (const b of boxes) {
    const line = lines.at(-1);
    if (line && Math.abs(line[0]!.top - b.top) < 10) line.push(b);
    else lines.push([b]);
  }
  for (const line of lines)
    line.forEach((b, k) => {
      expect(Math.abs(b.top - line[0]!.top), `"${b.text}" top`).toBeLessThanOrEqual(0.1);
      expect(Math.abs(b.bottom - line[0]!.bottom), `"${b.text}" bottom`).toBeLessThanOrEqual(0.1);
      if (k && !after.includes(b.text))
        expect(Math.abs(b.left - line[k - 1]!.right), `"${b.text}" joins`).toBeLessThanOrEqual(0.1);
    });
  return lines;
}

/**
 * The painted pixels ("r,g,b") of the rows at a box's edges: just above it, its first row, the two
 * rows of the underline and just below it. Per row, one pixel for each column inside the box.
 */
async function edgeRows(page: Page, b: Ink) {
  const x = Math.ceil(b.left);
  const top = Math.round(b.top);
  const bottom = Math.round(b.bottom);
  const clip = { x, y: top - 1, width: Math.floor(b.right) - x, height: bottom - top + 2 };
  const png = (await page.screenshot({ clip, animations: "disabled" })).toString("base64");
  const rows = await page.evaluate(async (png) => {
    const img = new Image();
    img.src = `data:image/png;base64,${png}`;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0);
    return Array.from({ length: img.height }, (_, y) =>
      Array.from({ length: img.width }, (_, x) =>
        [...ctx.getImageData(x, y, 1, 1).data.slice(0, 3)].join(),
      ),
    );
  }, png);
  const n = rows.length;
  return {
    above: rows[0]!,
    first: rows[1]!,
    overLine: rows[n - 4]!,
    line: [...rows[n - 3]!, ...rows[n - 2]!],
    below: rows[n - 1]!,
  };
}

/** `color` (a computed value) over the pane's background, as "r,g,b". */
const onPane = (page: Page, color: string) =>
  page.locator(".tr-pane").evaluate((pane, color) => {
    const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const under: string[] = [];
    for (let el: Element | null = pane; el; el = el.parentElement)
      under.unshift(getComputedStyle(el).backgroundColor);
    for (const c of [...under, color]) {
      ctx.fillStyle = c;
      ctx.fillRect(0, 0, 1, 1);
    }
    return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)].join();
  }, color);

/** Every pixel has this color, to 3 of 255 a channel (blending rounds). */
function expectPixels(got: string[], want: string, what: string): void {
  expect(got.length, what).toBeGreaterThan(0);
  const w = want.split(",").map(Number);
  const off = got.filter((p) => p.split(",").some((v, k) => Math.abs(Number(v) - w[k]!) > 3));
  expect(off, `${what}: every pixel is ${want}`).toEqual([]);
}

/** The space is painted as one with the words: the tint, and the accent line under it. */
async function expectSpacePainted(page: Page, space: Ink): Promise<void> {
  const px = await edgeRows(page, space);
  const tint = await onPane(page, await probe(page, TINT, "backgroundColor"));
  const bare = await onPane(page, "transparent");
  expectPixels(px.above, bare, "above the space");
  expectPixels(px.first, tint, "the space's first row");
  expectPixels(px.overLine, tint, "over the space's underline");
  expectPixels(
    px.line,
    await onPane(page, await probe(page, "color: var(--accent)", "color")),
    "the underline under the space",
  );
  expectPixels(px.below, bare, "below the space");
}

for (const { width, height, touch } of [
  { width: 412, height: 900, touch: true },
  { width: 1440, height: 900, touch: false },
])
  for (const pages of ["turn", "scroll"] as const)
    for (const theme of ["light", "dark"] as const)
      test.describe(() => {
        test.use({ hasTouch: touch });

        const name = `${width} ${pages === "turn" ? "book" : "scroll"} ${theme}`;
        const shot = (page: Page, file: string) =>
          page.screenshot({ path: test.info().outputPath(file), animations: "disabled" });

        test(`${name}: the English of the held word is marked, and a tap's color wins`, async ({
          page,
        }) => {
          await page.emulateMedia({ colorScheme: theme });
          await open(page, { width, height }, pages);
          await hold(page, "Utrecht");
          const bar = page.getByRole("dialog", { name: "Selection" });
          await bar.getByRole("button", { name: "Translate" }).click();
          await expect(bar.locator(".tr-en")).toContainText("canals");
          const lit = bar.locator(".tr-w[data-sel]");
          expect(await lit.count()).toBeGreaterThan(0);
          const tint = await probe(page, TINT, "backgroundColor");
          const accent = await probe(page, "color: var(--accent)", "color");
          for (const w of await lit.locator(".tr-ink").all()) {
            await expect(w).toHaveCSS("background-color", tint);
            // The underline: 2 px of accent along the bottom.
            await expect(w).toHaveCSS("box-shadow", `${accent} 0px -2px 0px 0px inset`);
          }
          await shot(page, "translate-marked.png");
          const first = lit.first();
          await first.click();
          await expect(first).toHaveAttribute("data-c", /.+/);
          const c = await first.getAttribute("data-c");
          const color = await probe(page, `background: var(--hl-${c})`, "backgroundColor");
          await expect(first.locator(".tr-ink")).toHaveCSS("background-color", color);
          // The pair's color takes the accent underline with it, also under the pointer.
          await expect(first.locator(".tr-ink")).toHaveCSS("box-shadow", "none");
          await expect(first).toHaveCSS("text-decoration-color", "rgba(0, 0, 0, 0)");
          await shot(page, "translate-tapped.png");
        });

        // "bel" pairs with "'m calling": two marked words and the space between them.
        test(`${name}: a run of marked words is one band, the space included, and a tap colors all of it`, async ({
          page,
        }) => {
          await page.emulateMedia({ colorScheme: theme });
          await open(page, { width, height }, pages);
          await hold(page, "bel");
          const bar = page.getByRole("dialog", { name: "Selection" });
          await bar.getByRole("button", { name: "Translate" }).click();
          await expect(bar.locator(".tr-en")).toContainText("calling");
          await expect(bar.locator(".tr-w[data-sel]")).toHaveText(["'m", "calling"]);
          await expect(bar.locator(".tr-gap[data-sel]")).toHaveCount(1);
          const boxes = await inks(page);
          expect(boxes.map((b) => b.text)).toEqual(["'m", " ", "calling"]);
          expect(bands(boxes)).toHaveLength(1);
          await expectSpacePainted(page, boxes[1]!);
          // The words' targets keep the whole 24 px line.
          for (const w of await bar.locator(".tr-w").all())
            expect((await w.boundingBox())!.height).toBeCloseTo(24, 1);
          await shot(page, "translate-run.png");

          // Tapped: the space takes the pair's color with the words, and no underline is left.
          const calling = bar.getByRole("button", { name: "calling" });
          await calling.click();
          await expect(calling).toHaveAttribute("data-c", /.+/);
          const c = await calling.getAttribute("data-c");
          const color = await probe(page, `background: var(--hl-${c})`, "backgroundColor");
          for (const ink of await bar.locator(INK).all()) {
            await expect(ink).toHaveCSS("background-color", color);
            await expect(ink).toHaveCSS("box-shadow", "none");
          }
          const tapped = await inks(page);
          expect(bands(tapped)).toHaveLength(1);
          const px = await edgeRows(page, tapped[1]!);
          expectPixels(
            [...px.first, ...px.overLine, ...px.line],
            await onPane(page, color),
            "the space of a tapped pair",
          );
          await shot(page, "translate-run-tapped.png");
        });

        // Held on "bel" and dragged to "grachten", in the next sentence: the English takes two lines.
        test(`${name}: a run over two lines is one band on each`, async ({ page }) => {
          await page.emulateMedia({ colorScheme: theme });
          await open(page, { width, height }, pages);
          const mid = async (w: string) => {
            const b = (await word(page, w).boundingBox())!;
            return [b.x + b.width / 2, b.y + b.height / 2] as const;
          };
          const to = await mid("grachten");
          await page.mouse.move(...(await mid("bel")));
          await page.mouse.down();
          await page.waitForTimeout(700);
          await page.mouse.move(...to, { steps: 8 });
          await page.mouse.up();
          const bar = page.getByRole("dialog", { name: "Selection" });
          await bar.getByRole("button", { name: "Translate" }).click();
          await expect(bar.locator(".tr-en")).toContainText("canals");
          // "my sister. She lives in Utrecht, a beautiful city": the period and the comma have no
          // Dutch word, so they are not marked.
          const lines = bands(await inks(page), ["She", "a"]);
          expect(lines).toHaveLength(2);
          for (const line of lines) {
            const space = line.find((b) => b.text === " ");
            expect(space, "a space on each line").toBeDefined();
            await expectSpacePainted(page, space!);
          }
          // The two bands do not touch.
          expect(lines[1]![0]!.top - lines[0]![0]!.bottom).toBeGreaterThanOrEqual(2);
          await shot(page, "translate-wrapped.png");
        });
      });
