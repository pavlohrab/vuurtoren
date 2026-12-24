/**
 * Desktop layout: the sidebar and the word panel are columns of the layout, never layers over
 * the text. Side by side reflows with the width the reader really has: two columns from 640px
 * of reader width, English under each sentence below. Checked at 1024, 1280 and 1440 wide,
 * with the sidebar expanded and collapsed and the word panel open and closed, and while the
 * window is resized.
 */
import { type Page, expect, test } from "@playwright/test";
import { fakeAnki } from "./fakeAnki.js";
import { fakeNlp } from "./fakeNlp.js";
import { finishOnboarding } from "./onboarding.js";

type Box = { x: number; y: number; width: number; height: number };

const right = (b: Box) => b.x + b.width;

async function box(page: Page, selector: string): Promise<Box | null> {
  const el = page.locator(selector).first();
  if ((await el.count()) === 0 || !(await el.isVisible())) return null;
  return el.boundingBox();
}

/** Nothing of the reader is under the sidebar or the open word panel, and nothing scrolls sideways. */
async function expectClear(page: Page, panelOpen: boolean): Promise<void> {
  const sidebar = (await box(page, ".sidebar"))!;
  const content = (await box(page, ".content"))!;
  const panel = panelOpen ? await box(page, ".inspector-panel") : null;
  if (panelOpen) {
    expect(panel, "the word panel is open").not.toBeNull();
    expect(panel!.width).toBeGreaterThan(200);
  }
  expect(content.x).toBeGreaterThanOrEqual(right(sidebar) - 1);
  if (panel) expect(right(content)).toBeLessThanOrEqual(panel.x + 1);
  const rows = page.locator(".k-sbs-row");
  for (let i = 0; i < (await rows.count()); i++) {
    for (const part of [".k-sbs-nl", ".k-sbs-en"]) {
      const b = (await rows.nth(i).locator(part).boundingBox())!;
      expect(b.x, `${part} of row ${i} starts after the sidebar`).toBeGreaterThanOrEqual(
        right(sidebar) - 1,
      );
      if (panel) {
        expect(right(b), `${part} of row ${i} ends before the panel`).toBeLessThanOrEqual(
          panel.x + 1,
        );
      }
    }
  }
  const sideways = await page.locator(".content").evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(sideways).toBeLessThanOrEqual(1);
}

/** Two columns when the reader is at least 640px wide, English under the Dutch below. */
async function expectColumnsFit(page: Page): Promise<void> {
  const row = page.locator(".k-sbs-row").nth(1);
  const width = await page.locator(".k-sbs-box").evaluate((el) => el.clientWidth);
  const nl = (await row.locator(".k-sbs-nl").boundingBox())!;
  const en = (await row.locator(".k-sbs-en").boundingBox())!;
  if (width >= 640) expect(en.x).toBeGreaterThan(right(nl) - 1);
  else expect(en.y).toBeGreaterThan(nl.y + 10);
}

/** Side by side in the scroll reader: its wide layout, Dutch and English apart. */
async function openSideBySide(page: Page): Promise<void> {
  await page.addInitScript(() =>
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" })),
  );
  await page.goto("/?demo");
  await page.goto("/read/t-regen");
  await page.getByRole("tab", { name: "Side by side" }).click();
  // The whole text as one flow: four sentences.
  await expect(page.locator(".k-sbs-row")).toHaveCount(4);
}

async function setSidebar(page: Page, collapsed: boolean): Promise<void> {
  const now = await page.locator(".shell").getAttribute("data-sidebar");
  if ((now === "collapsed") !== collapsed) {
    await page.getByRole("button", { name: /(Collapse|Expand) sidebar/ }).click();
  }
  await expect(page.locator(".shell")).toHaveAttribute(
    "data-sidebar",
    collapsed ? "collapsed" : "expanded",
  );
}

async function setPanel(page: Page, open: boolean): Promise<void> {
  const shell = page.locator(".shell");
  if (open) {
    await page.locator('.k-sbs-row [data-side="nl"]', { hasText: /^bleven$/ }).click();
    await expect(shell).toHaveAttribute("data-inspector", "open");
  } else if ((await shell.getAttribute("data-inspector")) === "open") {
    await page.locator(".inspector-panel").getByRole("button", { name: "Close" }).click();
    await expect(shell).toHaveAttribute("data-inspector", "closed");
  }
  // The panel's column opens and closes with a short transition.
  await page.waitForTimeout(400);
}

for (const width of [1024, 1280, 1440]) {
  test(`side by side at ${width}px: no column under the sidebar or the word panel`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await openSideBySide(page);
    // Below 1200px the sidebar is a rail of icons, with nothing to collapse.
    for (const collapsed of width < 1200 ? [false] : [false, true]) {
      await setSidebar(page, collapsed);
      for (const open of [false, true]) {
        await setPanel(page, open);
        await expectClear(page, open);
        await expectColumnsFit(page);
      }
      await setPanel(page, false);
    }
  });
}

/** The sizes and edges of what stands in the text: as they are, and with the page's look taken off. */
async function withAndWithoutLook(page: Page, selectors: string[]) {
  const measure = () =>
    page.evaluate(
      (all) =>
        all.map((selector) => {
          const el = document.querySelector(selector)!;
          const s = getComputedStyle(el);
          const b = el.getBoundingClientRect();
          return [b.width, b.height, s.borderTopWidth, s.borderTopColor, s.fontSize, s.paddingLeft];
        }),
      selectors,
    );
  await expect(page.locator(selectors[0]!).first()).toBeAttached();
  const now = await measure();
  await page.evaluate(() =>
    document.querySelectorAll("[data-look]").forEach((el) => el.removeAttribute("data-look")),
  );
  return { now, without: await measure() };
}

for (const [where, use] of [
  ["on a phone", { viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true }],
  ["on a computer", { viewport: { width: 1440, height: 900 } }],
] as const) {
  test.describe(`the reader's look stays out of the text, ${where}`, () => {
    test.use(use);

    for (const pages of ["turn", "scroll"]) {
      test(`the row of Side by side, ${pages}`, async ({ page }) => {
        await page.addInitScript(
          (p) => localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: p })),
          pages,
        );
        await page.goto("/?demo");
        await page.goto("/read/t-regen");
        await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
        const controls = page.getByRole("button", { name: "Reading controls" });
        const tab = page.getByRole("tab", { name: "Side by side" });
        if (where === "on a phone") {
          const mode = page.getByRole("button", { name: /^Reading mode/ });
          if (!(await mode.isVisible())) await controls.click();
          await mode.click();
          await page.getByRole("radio", { name: /^Side/ }).click();
        } else await tab.click();
        await expect(page.locator(".k-sbs-row")).toHaveCount(4);
        const sizes = await withAndWithoutLook(page, [".k-sbs-row .play-btn", ".k-sbs-row"]);
        expect(sizes.now).toEqual(sizes.without);
      });

      test(`the box of the last page, ${pages}`, async ({ page }) => {
        await page.addInitScript(
          (p) => localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: p })),
          pages,
        );
        await page.goto("/?demo");
        await page.goto("/read/t-regen");
        await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
        // Two tapped words: the end of the text offers to practice them.
        for (const i of [1, 4]) {
          await page.waitForTimeout(600);
          await page.locator(".k-reader .k-tok").nth(i).click();
          await page.waitForTimeout(400);
          await page.keyboard.press("Escape");
        }
        const sizes = await withAndWithoutLook(page, [
          ".page-end",
          ".page-end .k-btn",
          ...(pages === "scroll" ? [".scroll-end .k-btn"] : []),
        ]);
        expect(sizes.now).toEqual(sizes.without);
      });
    }
  });
}

for (const [where, use] of [
  ["a phone", { viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true }],
  ["a computer", { viewport: { width: 1440, height: 900 } }],
] as const) {
  test.describe(`the end of a text on ${where}`, () => {
    test.use(use);

    test("the number at Still to sort stands under the others, with a target of 44px", async ({
      page,
    }) => {
      await page.addInitScript(() =>
        localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" })),
      );
      await page.goto("/?demo");
      await page.goto("/read/t-regen");
      await page.getByRole("button", { name: "Finish" }).click();
      const link = page.locator(".text-done-learn a");
      await link.scrollIntoViewIfNeeded();
      const ends = await page.locator(".text-done-rows .k-row-end").evaluateAll((all) =>
        all.map((el) => {
          const range = document.createRange();
          range.selectNodeContents(el.querySelector("a") ?? el);
          return range.getBoundingClientRect().right;
        }),
      );
      expect(ends).toHaveLength(3);
      for (const end of ends) expect(Math.abs(end - ends[0]!)).toBeLessThan(0.5);
      // A press 21px from the middle of the number, to every side, is a press on the link.
      const hit = await link.evaluate((a) => {
        const b = a.getBoundingClientRect();
        const [x, y] = [b.x + b.width / 2, b.y + b.height / 2];
        return [
          [-21, 0],
          [21, 0],
          [0, -21],
          [0, 21],
        ].map(([dx, dy]) => document.elementFromPoint(x + dx!, y + dy!) === a);
      });
      expect(hit).toEqual([true, true, true, true]);
    });
  });
}

test("side by side follows the window as it is resized, with the word panel open", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await openSideBySide(page);
  await setPanel(page, true);
  for (const width of [1360, 1200, 1100, 1000, 920, 1300]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(100);
    await expectClear(page, true);
    await expectColumnsFit(page);
  }
});

for (const size of [
  { width: 760, height: 320 },
  { width: 800, height: 360 },
]) {
  test(`a dialog fits a short landscape screen (${size.width}×${size.height}): Save stays reachable`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await page.goto("/?demo");
    await page.goto("/read/t-regen");
    // A short screen reads like a phone: the controls start hidden.
    await page.getByRole("button", { name: "Reading controls" }).click();
    await page.getByRole("button", { name: "More reading options" }).click();
    await page.getByRole("menuitem", { name: "Edit details…" }).click();
    const dialog = page.getByRole("dialog", { name: "Edit details" });
    await expect(dialog).toBeVisible();
    await page.waitForTimeout(300);
    const box = (await dialog.boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(size.height);
    const save = dialog.getByRole("button", { name: "Save" });
    const cancel = dialog.getByRole("button", { name: "Cancel" });
    await expect(save).toBeInViewport({ ratio: 1 });
    await expect(cancel).toBeInViewport({ ratio: 1 });
    // The fields scroll under the actions; the actions stay put.
    await dialog.evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await expect(save).toBeInViewport({ ratio: 1 });
    await dialog.evaluate((el) => el.scrollTo(0, 0));
    await expect(save).toBeInViewport({ ratio: 1 });
    await cancel.click();
    await expect(dialog).toBeHidden();
  });
}

for (const size of [
  { width: 760, height: 320 },
  { width: 360, height: 640 },
]) {
  test(`the tour keeps Next and Skip on screen from Read to the end (${size.width}×${size.height})`, async ({
    page,
  }) => {
    await page.setViewportSize(size);
    await page.addInitScript(() => localStorage.setItem("vuurtoren.tour", "pending"));
    await page.goto("/?demo");
    for (let step = 1; step <= 10; step++) {
      const card = page.locator(".tour-card");
      await expect(card).toContainText(/\d+ of 10/, { timeout: 10_000 });
      await expect(page.getByRole("button", { name: "Skip the tour" })).toBeInViewport({
        ratio: 1,
      });
      const next = card.getByRole("button", { name: /^(Next|Back to the story|Go to Words)$/ });
      await expect(next).toBeInViewport({ ratio: 1 });
      const n = Number((await page.locator(".tour-count").textContent())!.split(" ")[0]);
      if (n === 10) break;
      // The reader steps bring the story themselves; a tap on the word also goes on.
      await next.click();
    }
    await page
      .locator(".tour-card")
      .getByRole("button", { name: /^(Next|Back to the story)$/ })
      .click();
    await expect(page.locator(".tour-card")).toHaveCount(0);
  });
}

test("a short window scrolls the sidebar and squeezes nothing in it", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?demo");
  const nav = page.getByRole("navigation", { name: "Main" });
  const heights = () =>
    nav
      .locator(".sidebar-scroll > :not(.nav-spacer)")
      .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
  await expect(nav.locator(".nav-divider")).toBeVisible();
  const tall = await heights();
  await page.setViewportSize({ width: 1440, height: 540 });
  expect(await heights()).toEqual(tall);
});

test("the top bar has no Collapse where the sidebar is a rail", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  // The gallery of a test build keeps the top bar; the pages of the menu have none.
  await page.goto("/elements?demo");
  await expect(page.locator(".topbar")).toBeVisible();
  await expect(page.getByRole("button", { name: /(Collapse|Expand) sidebar/ })).toHaveCount(0);
});

test.describe("a touch tablet", () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: true, isMobile: true });

  test("the cloud sign at the sidebar's foot keeps its size and its target", async ({ page }) => {
    await page.goto("/?demo");
    const foot = page.locator(".side-sync");
    await expect(foot).toBeAttached();
    // As DegradedIndicator draws it, with a message longer than the sidebar is wide.
    await foot.evaluate((el) => {
      el.insertAdjacentHTML(
        "beforeend",
        `<button class="k-btn k-btn--ghost k-btn--sm topbar-degraded">
          <svg width="14" height="14" viewBox="0 0 24 24"></svg>
          <span class="topbar-degraded-text">${"Translation is off for now. ".repeat(4)}</span>
        </button>`,
      );
    });
    const button = foot.locator(".topbar-degraded");
    expect((await button.locator("svg").boundingBox())!.width).toBe(14);
    expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  });
});

for (const [name, use] of [
  ["1024 x 768 with a mouse", { viewport: { width: 1024, height: 768 } }],
  ["768 x 1024 with a finger", { viewport: { width: 768, height: 1024 }, hasTouch: true }],
] as const)
  test.describe(`the sidebar over the page, ${name}`, () => {
    test.use(use);

    test("opens with its labels, and closes with Esc, a tap beside it or a choice", async ({
      page,
    }) => {
      await page.goto("/?demo");
      const title = page.getByRole("heading", { level: 1, name: "Today" });
      await expect(title).toBeVisible();
      const nav = page.getByRole("navigation", { name: "Main" });
      const button = nav.getByRole("button", { name: /^(Expand|Collapse) the sidebar$/ });
      const shell = page.locator(".shell");
      const main = page.locator(".main");
      const before = await main.boundingBox();
      expect((await nav.boundingBox())!.width).toBe(56);

      const open = async () => {
        await button.click();
        await expect(shell).toHaveAttribute("data-over", "open");
        await expect(button).toHaveAttribute("aria-expanded", "true");
        await expect(nav.getByRole("link", { name: "Today", exact: true })).toBeFocused();
      };
      const closed = async (focus = button) => {
        await expect(shell).not.toHaveAttribute("data-over");
        await expect(button).toHaveAttribute("aria-expanded", "false");
        await expect(focus).toBeFocused();
        expect((await nav.boundingBox())!.width).toBe(56);
      };

      await open();
      expect(await nav.boundingBox()).toMatchObject({ x: 0, y: 0, width: 232 });
      const label = nav.locator(".nav-label", { hasText: "Practice" });
      await expect(label).toHaveCSS("opacity", "1");
      expect((await label.boundingBox())!.width).toBeGreaterThan(40);
      // The page does not move and takes no focus.
      expect(await main.boundingBox()).toEqual(before);
      await expect(main).toHaveAttribute("inert");
      for (let i = 0; i < 20; i++) {
        await page.keyboard.press("Tab");
        expect(await main.evaluate((el) => el.contains(document.activeElement))).toBe(false);
      }
      await page.keyboard.press("Escape");
      await closed();

      await open();
      await page.mouse.click(600, 400);
      await closed();
      await expect(page).toHaveURL(/\/(\?demo)?$/);

      await open();
      await nav.getByRole("link", { name: "Practice" }).click();
      await expect(page).toHaveURL(/\/practice/);
      // After a choice the new page's title has it, as after any link.
      await closed(page.getByRole("heading", { level: 1, name: "Practice" }));
      // What was chosen for a wide window is as it was.
      await expect(shell).toHaveAttribute("data-sidebar", "expanded");
    });

    test("Esc halfway turns the fade back from where it is", async ({ page }) => {
      await page.goto("/?demo");
      await expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();
      // All in the page, so that a slow machine cannot let the fade end between two steps.
      const seen = await page.evaluate(async () => {
        const shell = document.querySelector(".shell")!;
        const paper = () =>
          Number(getComputedStyle(document.querySelector(".sidebar")!, "::before").opacity);
        const becomes = (state: string) =>
          new Promise<void>((done) => {
            const look = new MutationObserver(() => {
              if (shell.getAttribute("data-over") !== state) return;
              look.disconnect();
              done();
            });
            look.observe(shell, { attributes: true });
          });
        const open = becomes("open");
        document.querySelector<HTMLElement>(".side-collapse")!.click();
        await open;
        for (const a of document.getAnimations()) {
          a.pause();
          a.currentTime = 30;
        }
        const half = paper();
        const closing = becomes("closing");
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
        await closing;
        return {
          half,
          after: paper(),
          scrim: getComputedStyle(document.querySelector(".side-scrim")!).pointerEvents,
          inert: document.querySelector(".main")!.hasAttribute("inert"),
        };
      });
      expect(seen.half).toBeGreaterThan(0.05);
      expect(seen.half).toBeLessThan(0.95);
      // It goes on from where it was, and the page takes clicks at once.
      expect(seen.after).toBeLessThanOrEqual(seen.half + 0.01);
      expect(seen.after).toBeGreaterThan(0);
      expect(seen).toMatchObject({ scrim: "none", inert: false });
      await expect(page.locator(".shell")).not.toHaveAttribute("data-over");
    });
  });

test("a sidebar that was collapsed on a wide window stays so after it was over the page", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/?demo");
  await page.getByRole("button", { name: "Collapse the sidebar" }).click();
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.getByRole("button", { name: "Expand the sidebar" }).click();
  const label = page.locator(".sidebar .nav-label", { hasText: "Practice" });
  expect((await label.boundingBox())!.width).toBeGreaterThan(40);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator(".shell")).toHaveAttribute("data-sidebar", "collapsed");
  await expect(page.locator(".shell")).not.toHaveAttribute("data-over");
  expect((await page.locator(".sidebar").boundingBox())!.width).toBe(56);
});

test("five tabs at 320 px without a second row", async ({ page }) => {
  await fakeNlp(page);
  await fakeAnki(page);
  // All five: Photo shows only when the server reads photos.
  await page.route("**/nlp/health", (route) =>
    route.fulfill({ json: { status: "ok", version: "e2e", ocr: true } }),
  );
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/");
  await finishOnboarding(page);
  // AI shows only with a provider: Ollama needs no key, so nothing is asked of anyone.
  await page.goto("/settings?section=ai");
  await page.getByLabel("Provider", { exact: true }).click();
  await page.getByRole("option", { name: /Ollama/ }).click();
  await page.goto("/import");
  const tabs = page.getByRole("tablist", { name: "Add text from" }).getByRole("tab");
  await expect(tabs).toHaveText(["Paste", "Link", "PDF", "Photo", "AI"]);
  const boxes = await tabs.evaluateAll((all) =>
    all.map((el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top, left: r.left, right: r.right };
    }),
  );
  expect(new Set(boxes.map((b) => Math.round(b.top))).size).toBe(1);
  expect(Math.min(...boxes.map((b) => b.left))).toBeGreaterThanOrEqual(0);
  expect(Math.max(...boxes.map((b) => b.right))).toBeLessThanOrEqual(320);
  // Text twice as large on 360 px: still one row, and no word cut in two (the row scrolls).
  await page.setViewportSize({ width: 360, height: 700 });
  await page.addStyleTag({ content: ".k-tabs-trigger { font-size: 30px !important; }" });
  const large = await tabs.evaluateAll((all) =>
    all.map((el) => ({
      top: Math.round(el.getBoundingClientRect().top),
      cut: el.scrollWidth > el.clientWidth,
    })),
  );
  expect(new Set(large.map((t) => t.top)).size).toBe(1);
  expect(large.filter((t) => t.cut)).toEqual([]);
});
