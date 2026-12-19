/**
 * Contents in the reader: a long list scrolls inside the sheet and the column, the phone's bar keeps
 * its title and ribbon, the computer's bar has Contents before the title, and the jump's flash
 * shows in every theme. `CONTENTS_SHOTS=<dir>` also saves screenshots there.
 */
import { type Page, expect, test } from "@playwright/test";
import { shot, swipe } from "./reader.js";

const SHOTS = process.env["CONTENTS_SHOTS"];

const PARA =
  "Vandaag reis ik met de trein naar Amsterdam. De reis duurt een uur, dus ik lees een boek. Het boek gaat over een meisje dat in een klein dorp woont.";

/** A pasted text: each heading line (guessed on open) then a paragraph. */
const withHeadings = (n: number) =>
  Array.from({ length: n }, (_, k) => `Hoofdstuk ${k + 1}\n\n${PARA}`).join("\n\n");

async function openPasted(
  page: Page,
  prefs: Record<string, unknown>,
  text: string,
  title = "Een dag met koppen",
): Promise<void> {
  await page.addInitScript(
    (p) => localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify(p)),
    prefs,
  );
  await page.goto("/?demo");
  await page.goto("/import");
  await page.getByLabel("Title").fill(title);
  await page.getByLabel("Dutch text", { exact: true }).fill(text);
  await page.getByRole("button", { name: "Add text" }).click();
  await page.waitForURL(/\/read\//);
  await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(500);
}

async function barsUp(page: Page): Promise<void> {
  if ((await page.locator("html").getAttribute("data-book-bare")) !== null)
    await page.getByRole("button", { name: "Reading controls" }).click();
  await expect(page.locator("html")).not.toHaveAttribute("data-book-bare", "");
  await page.waitForTimeout(400);
}

async function openContents(page: Page): Promise<void> {
  await barsUp(page);
  await page.locator(".rbar-contents:visible").click();
  await expect(page.getByRole("complementary", { name: "Contents" })).toHaveAttribute(
    "data-open",
    "",
  );
  await page.waitForTimeout(500);
}

const PHONE = { viewport: { width: 412, height: 900 }, hasTouch: true, isMobile: true };
const COMPUTER = { viewport: { width: 1440, height: 900 }, hasTouch: false, isMobile: false };

for (const [name, size] of [
  ["phone 412px", PHONE],
  ["computer 1440px", COMPUTER],
] as const) {
  test.describe(`${name}: a long list`, () => {
    test.use(size);

    test("the last of 30 headings can be reached inside the panel", async ({ page }) => {
      await openPasted(page, { pages: "scroll" }, withHeadings(30));
      await openContents(page);
      const panel = page.locator(".contents-panel [role=tabpanel]");
      const last = page.locator(".contents-row", { hasText: /^Hoofdstuk 30/ });
      await expect(page.locator(".contents-row")).toHaveCount(30);
      // What shows of the list: the panel below its head, on the screen.
      const listTop = (await panel.boundingBox())!.y;
      const aside = (await page.locator(".contents-panel").boundingBox())!;
      const bottom = Math.min(aside.y + aside.height, size.viewport.height);
      const box = { x: aside.x, y: listTop, width: aside.width, height: bottom - listTop };
      const inView = async () => {
        const r = (await last.boundingBox())!;
        return r.y >= box.y && r.y + r.height <= box.y + box.height + 1;
      };
      expect(await inView()).toBe(false);
      if (size.hasTouch) {
        for (let k = 0; k < 6 && !(await inView()); k++) {
          await swipe(
            page,
            [box.x + box.width / 2, box.y + box.height - 40],
            [box.x + box.width / 2, box.y + 40],
            { steps: 8 },
          );
          await page.waitForTimeout(300);
        }
      } else {
        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        for (let k = 0; k < 10 && !(await inView()); k++) {
          await page.mouse.wheel(0, 600);
          await page.waitForTimeout(150);
        }
      }
      expect(await inView()).toBe(true);
      await shot(page, SHOTS, `${size.viewport.width}-long-list-end`);
      // The panel's head and tabs stayed; only the list moved.
      await expect(page.getByRole("tab", { name: "Contents" })).toBeInViewport();
    });
  });
}

for (const width of [360, 412]) {
  for (const pages of ["turn", "scroll"] as const) {
    test.describe(`phone ${width}px, ${pages === "turn" ? "book" : "scroll"}, bars up`, () => {
      test.use({ viewport: { width, height: 760 }, hasTouch: true, isMobile: true });

      test("the title shows and the ribbon is whole on the screen", async ({ page }) => {
        await openPasted(page, { pages }, withHeadings(3), "Een dag met koppen in Amsterdam");
        await barsUp(page);
        const ribbon = (await page.locator(".topbar .ribbon").boundingBox())!;
        expect(ribbon.x).toBeGreaterThanOrEqual(0);
        expect(ribbon.x + ribbon.width).toBeLessThanOrEqual(width);
        const title = (await page.locator(".topbar .rbar-title").boundingBox())!;
        expect(title.width).toBeGreaterThanOrEqual(40);
        expect(title.x + title.width).toBeLessThanOrEqual(width);
        await expect(page.locator(".rbar-contents--phone")).toBeInViewport({ ratio: 1 });
        // The title is the page's one h1.
        await expect(page.getByRole("heading", { level: 1 })).toHaveText([
          "Een dag met koppen in Amsterdam",
        ]);
        // The way back is the chevron, with its name.
        await expect(page.getByRole("link", { name: "Back to library" }).first()).toBeVisible();
        await shot(page, SHOTS, `phone${width}-${pages}-bar`);
      });
    });
  }
}

test.describe("computer 1440px: the bar", () => {
  test.use(COMPUTER);
  for (const pages of ["turn", "scroll"] as const) {
    test(`${pages === "turn" ? "Book" : "Scroll"}: sidebar button, Contents, then the title`, async ({
      page,
    }) => {
      await openPasted(page, { pages }, withHeadings(3));
      await barsUp(page);
      const x = async (sel: string) => (await page.locator(sel).boundingBox())!.x;
      const toggle = await x(".topbar-sidebar-toggle");
      const contents = await x(".rbar-contents--desk");
      const title = await x(".topbar .rbar-title");
      expect(toggle).toBeLessThan(contents);
      expect(contents).toBeLessThan(title);
      await expect(page.locator(".topbar-heading")).toBeHidden();
      await expect(page.locator(".topbar .rbar-title")).toHaveText("Een dag met koppen");
      // The title is the page's one h1.
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(["Een dag met koppen"]);
      await shot(page, SHOTS, `computer-${pages}-bar`);
    });
  }
});

/** WCAG contrast of two rgb colors. */
function contrast(a: number[], b: number[]): number {
  const lum = (c: number[]) => {
    const [r, g, bl] = c.map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

test.describe("computer 1440px: the flash", () => {
  test.use(COMPUTER);
  for (const [theme, scheme] of [
    ["app", "light"],
    ["app", "dark"],
    ["paper", "light"],
    ["sepia", "light"],
    ["night", "dark"],
  ] as const) {
    for (const pages of ["turn", "scroll"] as const) {
      test(`${theme} ${scheme}, ${pages}: the ring is at least 3:1 against the paper`, async ({
        page,
      }) => {
        await page.emulateMedia({ colorScheme: scheme, reducedMotion: "no-preference" });
        await openPasted(page, { pages, theme, turn: "none" }, withHeadings(6));
        await openContents(page);
        await page.locator(".contents-row", { hasText: /^Hoofdstuk 4/ }).click();
        const colors = await page.evaluate(() => {
          const el = document.querySelector<HTMLElement>(".reader-flash")!;
          const a = el.getAnimations()[0]!;
          a.pause();
          a.currentTime = 0;
          // The first color in a value, as [r, g, b, alpha].
          const rgb = (s: string) => {
            const c = /rgba?\([^)]*\)/.exec(s)?.[0] ?? "";
            const n = (c.match(/[\d.]+/g) ?? []).map(Number);
            return n.length === 3 ? [...n, 1] : n;
          };
          const ring = rgb(getComputedStyle(el).outlineColor);
          const inside = Number.parseFloat(getComputedStyle(el).outlineOffset) < 0;
          // The paper: the nearest background behind the paragraph.
          let paper: number[] = [];
          for (let n: HTMLElement | null = el.parentElement; n; n = n.parentElement) {
            const c = rgb(getComputedStyle(n).backgroundColor);
            if (c.length >= 3 && (c[3] ?? 1) > 0) {
              paper = c.slice(0, 3);
              break;
            }
          }
          return { ring, paper, inside };
        });
        expect(colors.ring[3] ?? 1).toBe(1);
        // Inside the paragraph, so a page edge does not cut it.
        expect(colors.inside).toBe(true);
        expect(contrast(colors.ring.slice(0, 3), colors.paper)).toBeGreaterThanOrEqual(3);
        await shot(page, SHOTS, `flash-${theme}-${scheme}-${pages}`);
      });
    }
  }

  test("no flash under reduced motion", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openPasted(page, { pages: "scroll" }, withHeadings(6));
    await openContents(page);
    await page.locator(".contents-row", { hasText: /^Hoofdstuk 4/ }).click();
    await page.waitForTimeout(50);
    await expect(page.locator(".reader-flash")).toHaveCount(0);
  });
});
