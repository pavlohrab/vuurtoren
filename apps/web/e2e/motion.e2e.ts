/**
 * Motion and speed checks from the 3 Dec review: what moves, how long, and what it costs the
 * page while it moves. Each test stands alone.
 */
import { expect, test } from "@playwright/test";

test("desktop reader: the word panel snaps open, the book keeps its page", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?demo");
  await page.goto("/read/t-utrecht?demo");
  await expect(page.locator("html[data-book]")).toHaveCount(1);
  const left = page.locator(".book-left");
  await expect(left).toBeVisible();
  const before = await left.innerText();
  await page.locator(".k-tok").first().click();
  await expect(page.locator(".shell")).toHaveAttribute("data-inspector", "open");
  const prop = await page
    .locator(".inspector-panel")
    .evaluate((el) => getComputedStyle(el).transitionProperty);
  expect(prop).not.toContain("width");
  expect(await left.innerText()).toBe(before);
});

test("phone scroll mode: the bar hides by transform only", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 340 });
  await page.addInitScript(() => {
    localStorage["vuurtoren-reader-prefs"] = '{"pages":"scroll"}';
  });
  // The first visit loads the demo data; the reader then opens on it.
  await page.goto("/?demo");
  await page.goto("/read/t-utrecht?demo");
  const bar = page.locator(".topbar[data-reader]");
  await expect(bar).toHaveCount(1);
  const prop = await bar.evaluate((el) => getComputedStyle(el).transitionProperty);
  expect(prop).not.toContain("margin-top");
  // Scrolled, the bar slides away by transform.
  await page.evaluate(() => {
    const s = document.querySelector("main.content");
    if (s) s.scrollTop = 300;
  });
  await expect(page.locator("html[data-reader-scrolled]")).toHaveCount(1);
  await expect(bar).toHaveCSS("transform", /matrix/);
});

test("phone scroll mode: the text doesn't move while the bar goes and comes (M7)", async ({
  page,
}) => {
  await page.setViewportSize({ width: 412, height: 340 });
  await page.addInitScript(() => {
    localStorage["vuurtoren-reader-prefs"] = '{"pages":"scroll"}';
  });
  await page.goto("/?demo");
  await page.goto("/read/t-utrecht?demo");
  await expect(page.locator(".topbar[data-reader]")).toHaveCount(1);
  await expect(page.locator(".k-tok").first()).toBeVisible();
  // Every frame of the hide and the show: where the scroller starts, and whether the bar is away.
  const frames = await page.evaluate(async () => {
    const s = document.querySelector<HTMLElement>("main.content")!;
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    const out: { top: number; away: boolean }[] = [];
    const snap = () =>
      out.push({
        top: s.getBoundingClientRect().top,
        away: document.documentElement.hasAttribute("data-reader-scrolled"),
      });
    // The demo text is short and has no help banner: the low window gives it room to scroll 100 px.
    // 100 px down puts the bar away, 30 px back up brings it.
    snap();
    s.scrollTop = 100;
    for (let i = 0; i < 20; i++) {
      await frame();
      snap();
    }
    s.scrollTop = 70;
    for (let i = 0; i < 20; i++) {
      await frame();
      snap();
    }
    return out;
  });
  expect(frames.some((f) => f.away)).toBe(true);
  expect(frames[frames.length - 1]!.away).toBe(false);
  const tops = [...new Set(frames.map((f) => Math.round(f.top)))];
  expect(tops).toEqual([tops[0]]);
});

test("a swiped toast follows the finger and comes back if let go early", async ({ page }) => {
  // A drag to a shelf toasts "Moved to ...", as in shelves.e2e.ts.
  await page.setViewportSize({ width: 1440, height: 2400 });
  await page.goto("/?demo");
  const news = page.getByRole("region", { name: "News", exact: true });
  await expect(news).toBeVisible({ timeout: 20000 });
  await expect(page.getByRole("region", { name: /A1/ })).toBeVisible();
  await page.waitForLoadState("networkidle");
  const weer = page
    .getByRole("region", { name: "De Opmaat" })
    .getByRole("link", { name: "Het weer" });
  const from = (await weer.boundingBox())!;
  const to = (await news.locator(".lib-row").boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 20, from.y + from.height / 2, { steps: 5 });
  await page.mouse.move(to.x + to.width - 60, to.y + to.height / 2, { steps: 15 });
  await page.mouse.up();
  const toast = page.locator(".k-toast");
  await expect(toast.getByText("Moved to “News”")).toBeVisible();
  // Let the open animation settle, then play the swipe by hand.
  await page.waitForTimeout(400);
  await toast.evaluate((el) => {
    el.setAttribute("data-swipe", "move");
    (el as HTMLElement).style.setProperty("--radix-toast-swipe-move-x", "-30px");
  });
  await expect(toast).toHaveCSS("transform", "matrix(1, 0, 0, 1, -30, 0)");
  await toast.evaluate((el) => el.setAttribute("data-swipe", "cancel"));
  await expect(toast).toHaveCSS("transform", "none");
});

test("practice: nothing loops, the tick doesn't start from nothing (M11)", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.addInitScript(() =>
    localStorage.setItem("vuurtoren.practice.feel", JSON.stringify({ movement: true })),
  );
  await page.goto("/?demo");
  await page.goto("/practice?demo");
  await page.getByRole("button", { name: /^Start/ }).click();
  await expect(page.getByText(/^1 of \d+$/)).toBeVisible();
  await expect(page.locator(".practice-move")).toHaveCount(1);
  // The demo's first exercise is "de gracht": choose the meaning, and "canal" is right.
  await page.getByRole("button", { name: "1 canal" }).click();
  const right = page.locator(".ex-strip--right");
  const cont = page.locator(".ex-continue");
  await expect(right).toBeVisible();
  await expect(cont).toBeVisible();
  expect(await cont.evaluate((el) => getComputedStyle(el).animationIterationCount)).toBe("2");
  const first = await page.evaluate(() => {
    for (const sheet of Array.from(document.styleSheets))
      for (const rule of Array.from(sheet.cssRules))
        if (rule instanceof CSSKeyframesRule && rule.name === "ex-tick-grow")
          return (rule.cssRules[0] as CSSKeyframeRule).style.transform;
    return null;
  });
  expect(first).toBe("scale(0.6)");
});
