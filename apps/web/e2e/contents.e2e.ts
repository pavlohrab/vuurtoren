/**
 * Contents in the reader: a long list scrolls inside the sheet and the column, the phone's bar keeps
 * its title and ribbon, the computer's bar has Contents before the title, and the jump's flash
 * shows in every theme. `CONTENTS_SHOTS=<dir>` also saves screenshots there.
 */
import { expect, test } from "@playwright/test";
import {
  openContents,
  openPasted,
  openStory,
  barsUp,
  shot,
  swipe,
  withHeadings,
} from "./reader.js";

const SHOTS = process.env["CONTENTS_SHOTS"];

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
      const panel = page.locator(".contents-panel [role=tabpanel]:not([hidden])");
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
        const ribbon = (await page.locator(".rbar .ribbon").boundingBox())!;
        expect(ribbon.x).toBeGreaterThanOrEqual(0);
        expect(ribbon.x + ribbon.width).toBeLessThanOrEqual(width);
        const title = (await page.locator(".rbar-title").boundingBox())!;
        expect(title.width).toBeGreaterThanOrEqual(40);
        expect(title.x + title.width).toBeLessThanOrEqual(width);
        await expect(page.locator(".rbar-contents--phone")).toBeInViewport({ ratio: 1 });
        // The title is the page's one h1.
        await expect(page.getByRole("heading", { level: 1 })).toHaveText([
          "Een dag met koppen in Amsterdam",
        ]);
        // The way back is the chevron, with its name.
        await expect(page.getByRole("link", { name: "Back to Library" }).first()).toBeVisible();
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
      const toggle = await x(".rbar-sidebar");
      const contents = await x(".rbar-contents--desk");
      const title = await x(".rbar-title");
      expect(toggle).toBeLessThan(contents);
      expect(contents).toBeLessThan(title);
      await expect(page.locator(".topbar")).toHaveCount(0);
      await expect(page.locator(".rbar-title")).toHaveText("Een dag met koppen");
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

const LONG_TITLE = "Een lange dag met koppen in Amsterdam en de rest van Nederland";

for (const width of [1024, 1280, 1440]) {
  test.describe(`computer ${width}px: a long title`, () => {
    test.use({ viewport: { width, height: 800 }, hasTouch: false, isMobile: false });

    test("the mode tabs stay on one line and the bar keeps its height", async ({ page }) => {
      await openPasted(page, { pages: "turn" }, withHeadings(3), "Kort");
      await barsUp(page);
      const short = (await page.locator(".rbar").boundingBox())!.height;
      await openPasted(page, { pages: "turn" }, withHeadings(3), LONG_TITLE);
      await barsUp(page);
      expect((await page.locator(".rbar").boundingBox())!.height).toBe(short);
      const tabs = page.locator(".rbar .rbar-modes [role=tab]");
      await expect(tabs).toHaveCount(4);
      // Each tab's label on one line: its text's line boxes share one top.
      const lines = await tabs.evaluateAll((els) =>
        els.map((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
        }),
      );
      expect(lines).toEqual([1, 1, 1, 1]);
      const bar = (await page.locator(".rbar").boundingBox())!;
      for (const b of await tabs.evaluateAll((els) => els.map((el) => el.getBoundingClientRect())))
        expect(b.bottom).toBeLessThanOrEqual(bar.y + bar.height);
      const title = page.locator(".rbar-title");
      await expect(title).toHaveText(LONG_TITLE);
      // The title gives way (…), it does not push the tabs.
      const t = (await title.boundingBox())!;
      const first = (await tabs.first().boundingBox())!;
      expect(t.x + t.width).toBeLessThanOrEqual(first.x);
      await shot(page, SHOTS, `computer${width}-long-title`);
    });
  });
}

/** The bar's controls that are cut by its edges, or are smaller than 44 px (the modes are 36 high). */
const badTargets = (page: import("@playwright/test").Page) =>
  page.evaluate(() => {
    const bar = document.querySelector(".rbar")!.getBoundingClientRect();
    return [...document.querySelectorAll(".rbar button, .rbar h1")]
      .map((el) => ({ el, b: el.getBoundingClientRect() }))
      .filter(({ el, b }) => {
        if (!b.width) return false;
        const off = b.left < bar.left || b.right > bar.right + 0.5 || b.bottom > bar.bottom + 0.5;
        const small = el.matches("button:not([role=tab])") && (b.width < 44 || b.height < 44);
        return off || small;
      })
      .map(({ el }) => el.getAttribute("aria-label") ?? el.textContent);
  });

test.describe("computer 1024px: the bar beside the word card", () => {
  test.use({ viewport: { width: 1024, height: 768 }, hasTouch: false, isMobile: false });

  test("the bookmark is whole and the title gives way", async ({ page }) => {
    await openPasted(page, { pages: "turn" }, withHeadings(3), LONG_TITLE);
    const known = page.locator(".rbar-known");
    const line = page.locator(".rbar-names");
    await page.locator(".book .k-tok").nth(3).click();
    await expect(page.locator(".shell")).toHaveAttribute("data-inspector", "open");
    const ribbon = (await page.locator(".rbar .ribbon").boundingBox())!;
    const card = (await page.locator(".inspector-panel").boundingBox())!;
    expect(ribbon.width).toBe(44);
    expect(ribbon.x + ribbon.width).toBeLessThanOrEqual(card.x);
    await expect(page.locator(".rbar-modes [role=tab]:visible")).toHaveCount(4);
    const title = page.locator(".rbar-title");
    expect(await title.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
    // The share known went first: it is out of the line.
    const names = (await line.boundingBox())!;
    expect((await known.boundingBox())!.y).toBeGreaterThanOrEqual(names.y + names.height);
    expect(await badTargets(page)).toEqual([]);
  });
});

test.describe("phone 320px: the bar", () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true });

  for (const size of ["100%", "200%"])
    test(`text at ${size}: nothing falls off, with a title in one word`, async ({ page }) => {
      const word = "Meervoudigepersoonlijkheidsstoornissenonderzoek";
      await openPasted(page, { pages: "turn" }, withHeadings(3), word);
      await barsUp(page);
      await page.evaluate((s) => {
        const all = [...document.querySelectorAll<HTMLElement>(".rbar, .rbar *")];
        const px = all.map((el) => parseFloat(getComputedStyle(el).fontSize));
        all.forEach((el, k) => (el.style.fontSize = `${(px[k]! * parseFloat(s)) / 100}px`));
      }, size);
      expect(await badTargets(page)).toEqual([]);
      // ‹ and the title are one link.
      const link = await page.locator(".rbar-title").evaluate((el) => {
        const r = el.getBoundingClientRect();
        const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
        return at?.closest("a")?.getAttribute("aria-label");
      });
      expect(link).toBe("Back to Library");
    });
});

/** The color of an element's text and the background it sits on, blended down to the page. */
async function textOnBackground(page: import("@playwright/test").Page, selector: string) {
  return page.evaluate((sel) => {
    // Any CSS color (rgb, color-mix, oklab…) as [r, g, b, alpha], read back from a canvas.
    const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
    const rgba = (s: string) => {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = s;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data;
      return [r!, g!, b!, a! / 255];
    };
    const el = document.querySelector<HTMLElement>(sel)!;
    const layers: number[][] = [];
    for (let n: HTMLElement | null = el; n; n = n.parentElement) {
      const c = rgba(getComputedStyle(n).backgroundColor);
      if (c.length === 4 && c[3]! > 0) layers.push(c);
      if (c[3] === 1) break;
    }
    let bg = [255, 255, 255];
    for (const c of layers.reverse()) bg = bg.map((v, k) => v * (1 - c[3]!) + c[k]! * c[3]!);
    return { text: rgba(getComputedStyle(el).color).slice(0, 3), bg };
  }, selector);
}

test.describe("computer 1440px: Book with Contents open", () => {
  test.use(COMPUTER);

  test("the book stays a two-page spread with as many pages; its pages get narrower", async ({
    page,
  }) => {
    await openStory(page, { pages: "turn" });
    const book = () =>
      page.evaluate(() => {
        const stage = document.querySelector<HTMLElement>(".book")!;
        return {
          spread: stage.hasAttribute("data-spread"),
          col: parseFloat(stage.style.getPropertyValue("--book-col")),
          of: /of (\d+)/.exec(document.querySelector(".book-left")?.textContent ?? "")?.[1],
        };
      });
    const before = await book();
    expect(before.spread).toBe(true);
    await openContents(page);
    await expect.poll(async () => (await book()).col).toBeLessThan(before.col);
    const open = await book();
    expect(open.spread, "still two pages").toBe(true);
    expect(open.of, "as many pages").toBe(before.of);
    await shot(page, SHOTS, "book-contents-spread");
    // Closed again: the pages as they were.
    await page.locator(".rbar-contents:visible").click();
    await expect.poll(async () => (await book()).col).toBe(before.col);
    expect((await book()).of).toBe(before.of);
  });
});

/** Book's stage and its paper (with the 2 px rule drawn outside it), and how it is laid out. */
const bookFrame = (page: import("@playwright/test").Page) =>
  page.evaluate(() => {
    const stage = document.querySelector<HTMLElement>(".book")!;
    const s = stage.getBoundingClientRect();
    const p = document.querySelector(".book > .book-inner > .book-paper")!.getBoundingClientRect();
    return {
      spread: stage.hasAttribute("data-spread"),
      per: stage.style.getPropertyValue("--book-per"),
      col: parseFloat(stage.style.getPropertyValue("--book-col")),
      stage: { left: s.left, right: s.right },
      paper: { left: p.left - 2, right: p.right + 2 },
    };
  });

for (const width of [1366, 1440])
  test.describe(`computer ${width}px: Book with Contents open`, () => {
    test.use({ ...COMPUTER, viewport: { width, height: 900 } });

    test("the paper and its frame lie inside the stage on both sides", async ({ page }) => {
      await openStory(page, { pages: "turn" });
      await openContents(page);
      await page.waitForTimeout(300);
      const f = await bookFrame(page);
      expect(f.spread).toBe(true);
      expect(f.paper.left, JSON.stringify(f)).toBeGreaterThanOrEqual(f.stage.left);
      expect(f.paper.right, JSON.stringify(f)).toBeLessThanOrEqual(f.stage.right);
      await shot(page, SHOTS, `book-contents-frame-${width}`);
    });
  });

test.describe("computer 1280px: Book with Contents open", () => {
  test.use({ ...COMPUTER, viewport: { width: 1280, height: 900 } });

  test("no room for two pages of 300 px and their frame: the book is one page", async ({
    page,
  }) => {
    await openStory(page, { pages: "turn" });
    const before = await bookFrame(page);
    expect(before.spread, "a spread with Contents closed").toBe(true);
    await openContents(page);
    await expect.poll(async () => (await bookFrame(page)).spread).toBe(false);
    expect((await bookFrame(page)).per).toBe("1");
  });
});

test.describe("computer 1440px: You are here", () => {
  test.use(COMPUTER);
  for (const [theme, scheme] of [
    ["app", "light"],
    ["app", "dark"],
    ["paper", "light"],
    ["sepia", "light"],
    ["night", "dark"],
  ] as const) {
    test(`${theme} ${scheme}: at least 4.5:1 on its row`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await openPasted(page, { pages: "scroll", theme }, withHeadings(3));
      await openContents(page);
      const c = await textOnBackground(page, ".contents-here");
      expect(contrast(c.text, c.bg)).toBeGreaterThanOrEqual(4.5);
    });
  }
});

test.describe("computer 1440px: You are here in Book", () => {
  test.use(COMPUTER);
  test("stays at the heading jumped to when the pages are cut again, until a turn", async ({
    page,
  }) => {
    await openPasted(page, { pages: "turn", turn: "none" }, withHeadings(40));
    await openContents(page);
    const here = page.locator(".contents-row[aria-current]");
    // Several headings, so some are in the middle of a page before and after the cut.
    for (const n of [7, 12, 16, 21]) {
      const name = new RegExp(`^Hoofdstuk ${n}(?!\\d)`);
      await page.locator(".contents-row", { hasText: name }).click();
      await expect(here).toHaveText(name);
      const pages = await page.locator(".book-left").textContent();
      await page.keyboard.press("Control+Equal");
      await expect(page.locator(".book-left")).not.toHaveText(pages!);
      await page.waitForTimeout(300);
      await expect(here).toHaveText(name);
      await page.keyboard.press("Control+Minus");
      await page.waitForTimeout(300);
      await expect(here).toHaveText(name);
    }
    await page.keyboard.press("ArrowRight");
    await expect(here).not.toHaveText(/^Hoofdstuk 21/);
  });
});

test.describe("Contents and the word card", () => {
  for (const [width, both] of [
    [880, false],
    [1024, true],
    [1440, true],
  ] as const) {
    test(`${width}px: ${both ? "both stay open" : "opening one closes the other"}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await openPasted(page, { pages: "scroll" }, withHeadings(3));
      // Under 900 px the card is a sheet.
      const card = page.locator(
        width < 900 ? ".k-sheet[data-state='open']" : ".shell[data-inspector='open']",
      );
      const panel = page.locator(".contents-panel");
      await page.locator(".k-reader .k-tok").nth(3).click();
      await expect(card).toHaveCount(1);
      await openContents(page);
      await expect(card).toHaveCount(both ? 1 : 0);
      if (both) {
        // The text column keeps room to read: a page of 300 px at 1024 px.
        const column = (await page.locator(".k-reader").boundingBox())!.width;
        expect(column).toBeGreaterThanOrEqual(width === 1440 ? 480 : 300);
      }
      await page.locator(".k-reader .k-tok").nth(5).click();
      await expect(card).toHaveCount(1);
      if (both) await expect(panel).toHaveAttribute("data-open", "");
      else await expect(panel).not.toHaveAttribute("data-open", "");
      await shot(page, SHOTS, `contents-card-${width}`);
    });
  }
});

test.describe("computer 1440px: keys and focus", () => {
  test.use(COMPUTER);

  test("Book: after the ribbon, ⋯, Contents or a row, the arrow keys turn the page", async ({
    page,
  }) => {
    await openPasted(page, { pages: "turn", turn: "none" }, withHeadings(40));
    await barsUp(page);
    const pageLine = page.locator(".book-left");
    const turns = async (key: "ArrowRight" | "ArrowLeft") => {
      const was = await pageLine.textContent();
      await page.keyboard.press(key);
      await expect(pageLine).not.toHaveText(was!);
    };
    await page.locator(".rbar .ribbon").click();
    await turns("ArrowRight");
    await page.getByRole("button", { name: "More reading options" }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await turns("ArrowLeft");
    await page.locator(".rbar-contents--desk").click();
    await turns("ArrowRight");
    await page.locator(".contents-row", { hasText: /^Hoofdstuk 6/ }).click();
    await turns("ArrowRight");
  });

  test("Contents takes the focus, Escape closes it from the text and gives the focus back", async ({
    page,
  }) => {
    await openPasted(page, { pages: "scroll" }, withHeadings(30));
    await barsUp(page);
    await page.locator(".rbar-contents--desk").click();
    await expect(page.locator(".contents-row[aria-current]")).toBeFocused();
    await page.locator(".k-reader .k-tok").first().click();
    await page.keyboard.press("Escape");
    await expect(page.locator(".contents-panel")).not.toHaveAttribute("data-open", "");
    // The word card was open too: the first Escape is Contents', the next the card's.
    await page.locator(".rbar-contents--desk").click();
    await page.keyboard.press("Escape");
    await expect(page.locator(".rbar-contents--desk")).toBeFocused();
  });

  test("the list opens on the row where you are", async ({ page }) => {
    await openPasted(page, { pages: "scroll" }, withHeadings(30));
    await page.locator(".contents-row", { hasText: /^Hoofdstuk 25/ }).count();
    await page.evaluate(() => {
      const heads = [...document.querySelectorAll<HTMLElement>(".k-reader .k-head")];
      heads[24]?.scrollIntoView({ block: "start" });
    });
    await page.waitForTimeout(600);
    await openContents(page);
    await expect(page.locator(".contents-row[aria-current]")).toBeInViewport();
  });
});

test.describe("phone 412px: the sheet is modal", () => {
  test.use(PHONE);

  test("Tab stays in the sheet; a jump closes it and the focus goes to the heading", async ({
    page,
  }) => {
    await openPasted(page, { pages: "scroll" }, withHeadings(4));
    await openContents(page);
    const sheet = page.getByRole("dialog", { name: "Contents" });
    await expect(sheet).toHaveAttribute("aria-modal", "true");
    for (let k = 0; k < 12; k++) {
      await page.keyboard.press("Tab");
      expect(await sheet.evaluate((el) => el.contains(document.activeElement))).toBe(true);
    }
    await page.locator(".contents-row", { hasText: /^Hoofdstuk 3/ }).click();
    await expect(page.locator(".contents-panel")).not.toHaveAttribute("data-open", "");
    // The bars go down with the jump, so the focus goes to the heading (T7).
    await expect(
      page
        .locator(".k-reader .k-head", { hasText: /^Hoofdstuk 3/ })
        .locator(".k-tok")
        .first(),
    ).toBeFocused();
  });
});
