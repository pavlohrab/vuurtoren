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

for (const { width, height, touch } of [
  { width: 412, height: 900, touch: true },
  { width: 1440, height: 900, touch: false },
])
  for (const pages of ["turn", "scroll"] as const)
    for (const theme of ["light", "dark"] as const)
      test.describe(() => {
        test.use({ hasTouch: touch });

        const name = `${width} ${pages === "turn" ? "book" : "scroll"} ${theme}`;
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
          const tint = await probe(
            page,
            "background: color-mix(in srgb, var(--accent) 30%, transparent)",
            "backgroundColor",
          );
          const accent = await probe(page, "color: var(--accent)", "color");
          for (const w of await lit.all()) {
            await expect(w).toHaveCSS("background-color", tint);
            await expect(w).toHaveCSS("text-decoration-line", /underline/);
            await expect(w).toHaveCSS("text-decoration-thickness", "2px");
            await expect(w).toHaveCSS("text-underline-offset", "3px");
            await expect(w).toHaveCSS("text-decoration-color", accent);
          }
          await page.screenshot({
            path: test.info().outputPath("translate-marked.png"),
            animations: "disabled",
          });
          const first = lit.first();
          await first.click();
          await expect(first).toHaveAttribute("data-c", /.+/);
          const c = await first.getAttribute("data-c");
          const color = await probe(page, `background: var(--hl-${c})`, "backgroundColor");
          await expect(first).toHaveCSS("background-color", color);
          // The pair's color takes the accent underline with it.
          await expect(first).toHaveCSS("text-decoration-color", "rgba(0, 0, 0, 0)");
          await page.screenshot({
            path: test.info().outputPath("translate-tapped.png"),
            animations: "disabled",
          });
        });

        // "bel" pairs with "'m calling": two marked words and the space between them.
        test(`${name}: a run of marked words is one band, the space included`, async ({ page }) => {
          await page.emulateMedia({ colorScheme: theme });
          await open(page, { width, height }, pages);
          await hold(page, "bel");
          const bar = page.getByRole("dialog", { name: "Selection" });
          await bar.getByRole("button", { name: "Translate" }).click();
          await expect(bar.locator(".tr-en")).toContainText("calling");
          await expect(bar.locator(".tr-w[data-sel]")).toHaveText(["'m", "calling"]);
          const gap = bar.locator(".tr-gap[data-sel]");
          await expect(gap).toHaveCount(1);
          const tint = await probe(
            page,
            "background: color-mix(in srgb, var(--accent) 30%, transparent)",
            "backgroundColor",
          );
          const accent = await probe(page, "color: var(--accent)", "color");
          await expect(gap).toHaveCSS("background-color", tint);
          await expect(gap).toHaveCSS("text-decoration-line", /underline/);
          await expect(gap).toHaveCSS("text-decoration-color", accent);
          // The painted band: the gap's box and the words' boxes start and end together.
          const boxes = await bar
            .locator(".tr-en [data-sel]")
            .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect));
          expect(boxes).toHaveLength(3);
          const [before, between, after] = boxes as [DOMRect, DOMRect, DOMRect];
          for (const w of [before, after]) {
            expect(Math.abs(between.top - w.top)).toBeLessThanOrEqual(1);
            expect(Math.abs(between.bottom - w.bottom)).toBeLessThanOrEqual(1);
          }
          await page.screenshot({
            path: test.info().outputPath("translate-run.png"),
            animations: "disabled",
          });
        });
      });
