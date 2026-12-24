/**
 * What a page turn costs in Book on a phone. A turn puts a copy of the page in and takes it out.
 * That may give a style to the copy, never again to the words of the text: on a phone that is a
 * late start of the turn (a `:has()` over the words did it on 24 December 2026).
 */
import { expect, test } from "@playwright/test";
import { flowX, openDemoStory } from "./reader.js";

test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });
test.describe.configure({ timeout: 120_000 });

test("a page turn does not style the whole text again", async ({ page }) => {
  await openDemoStory(page);
  // The place is saved and the words ahead are asked for: not a part of the turn.
  await page.waitForTimeout(3000);
  const before = await flowX(page);
  const words = await page.locator(".book > .book-inner .book-flow .k-tok").count();
  expect(words).toBeGreaterThan(500);

  const cdp = await page.context().newCDPSession(page);
  let styled = 0;
  cdp.on("Tracing.dataCollected", ({ value }) => {
    for (const e of value as { name?: string; args?: { elementCount?: number } }[])
      if (e.name === "UpdateLayoutTree") styled += e.args?.elementCount ?? 0;
  });
  await cdp.send("Tracing.start", {
    transferMode: "ReportEvents",
    traceConfig: { includedCategories: ["devtools.timeline"] },
  });
  const copied = await page.evaluate(async () => {
    const leaves = document.querySelector(".book-leaves")!;
    let most = 0;
    const seen = new MutationObserver(() => {
      most = Math.max(most, leaves.querySelectorAll("*").length);
    });
    seen.observe(leaves, { childList: true });
    const stage = document.querySelector(".book")!.getBoundingClientRect();
    const at = { clientX: stage.right - 4, clientY: stage.top + stage.height / 2, bubbles: true };
    document.querySelector(".book")!.dispatchEvent(new MouseEvent("click", at));
    // The turn, and the two frames its copy waits for.
    await new Promise((r) => setTimeout(r, 1500));
    seen.disconnect();
    return most;
  });
  const done = new Promise((r) => cdp.once("Tracing.tracingComplete", r));
  await cdp.send("Tracing.end");
  await done;

  expect(await flowX(page)).toBeLessThan(before);
  expect(copied).toBeGreaterThan(0);
  expect(styled).toBeGreaterThan(0);
  expect(styled, "elements styled in one turn").toBeLessThan(copied + words / 2);
});
