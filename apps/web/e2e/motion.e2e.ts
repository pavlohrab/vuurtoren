/**
 * Motion and speed checks from a review: what moves, how long, and what it costs the page while it
 * moves. Each test stands alone.
 */
import { expect, test } from "@playwright/test";
import { takesTaps } from "./motionStills.js";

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

test("a swiped toast follows the finger and comes back if let go early", async ({ page }) => {
  // A drag to a shelf toasts "Moved to ...", as in shelves.e2e.ts.
  await page.setViewportSize({ width: 1440, height: 2400 });
  await page.goto("/library?demo");
  const news = page.getByRole("region", { name: "News", exact: true });
  await expect(news).toBeVisible({ timeout: 20000 });
  // The stories load last; the demo's learner is at A2.
  await expect(page.getByRole("region", { name: "A2", exact: true })).toBeVisible();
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
    (el as HTMLElement).style.setProperty("--radix-toast-swipe-move-y", "30px");
  });
  await expect(toast).toHaveCSS("transform", "matrix(1, 0, 0, 1, 0, 30)");
  await toast.evaluate((el) => el.setAttribute("data-swipe", "cancel"));
  await expect(toast).toHaveCSS("transform", "none");
});

test("practice: nothing loops, the tick doesn't start from nothing", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await page.addInitScript(() =>
    localStorage.setItem("vuurtoren.practice.feel", JSON.stringify({ movement: true })),
  );
  await page.goto("/?demo");
  // A lesson of the demo's words met while reading; its tile on Words opens flashcards.
  await page.goto("/practice?words=zus,gracht,trein,vertrekken,boek,reis,duren&start=1&from=words");
  const place = page.getByRole("progressbar", { name: "This lesson" });
  await expect(place).toHaveAttribute("aria-valuetext", /^1 of \d+$/);
  await expect(page.locator(".practice-move")).toHaveCount(1);
  // The first card is just there; after Continue what stands on the sheet and under it slides in, and
  // the sheet and its line stay.
  const card = page.locator(".practice-card .ex-card");
  const slides = () =>
    card.evaluate((el) => {
      const name = (part: Element) => getComputedStyle(part).animationName;
      const on = (side: string) => [
        ...new Set([...el.querySelectorAll(`:scope > ${side} > :not(.ex-wire)`)].map(name)),
      ];
      return {
        sheet: [name(el), name(el.querySelector(".ex-q")!)],
        q: on(".ex-q"),
        a: on(".ex-a"),
      };
    });
  expect(await slides()).toEqual({ sheet: ["none", "none"], q: ["none"], a: ["none"] });
  // The demo's first exercise is "de gracht": choose the meaning, and "canal" is right.
  const choice = page.getByRole("button", { name: "1 the canal" });
  await takesTaps(page, choice);
  await choice.click();
  const right = page.locator(".ex-strip--right");
  const cont = page.locator(".ex-continue");
  await expect(right).toBeVisible();
  await expect(cont).toBeVisible();
  // Continue stays still (G14).
  expect(await cont.evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
  const first = await page.evaluate(() => {
    for (const sheet of Array.from(document.styleSheets))
      for (const rule of Array.from(sheet.cssRules))
        if (rule instanceof CSSKeyframesRule && rule.name === "ex-tick-grow")
          return (rule.cssRules[0] as CSSKeyframeRule).style.transform;
    return null;
  });
  expect(first).toBe("scale(0.6)");
  // The panel takes no press in its first 400 ms.
  await page.waitForTimeout(450);
  await cont.click();
  await expect(place).toHaveAttribute("aria-valuetext", /^2 of \d+$/);
  await expect(card).toHaveCount(1);
  expect(await slides()).toEqual({
    sheet: ["none", "none"],
    q: ["practice-in"],
    a: ["practice-in"],
  });
});
