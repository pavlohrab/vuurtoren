/** The field in a sentence's blank is wide enough for the letters typed in it, also wide ones. */
import { type Locator, type Page, expect, test } from "@playwright/test";
import { KINDS, quietVoice } from "./look/lesson.js";

test.use({ contextOptions: { reducedMotion: "reduce" } });

const WORDS = ["maandag", "mmmmmmm", "woensdag", "ik", "verantwoordelijkheid"];

/** Every size of letters twice as large, as a phone's large text. */
/** The width a line of the field's block has. */
const ROOM = `window.room = (el) => {
  const block = el.parentElement.closest("p, li, div");
  const css = getComputedStyle(block);
  return block.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
};`;
declare const room: (el: Element) => number;

const doubleText = (page: Page) =>
  page.evaluate(() => {
    const all = [...document.querySelectorAll<HTMLElement>("body, body *")];
    const sizes = all.map((el) => parseFloat(getComputedStyle(el).fontSize));
    all.forEach((el, i) => el.style.setProperty("font-size", `${sizes[i]! * 2}px`, "important"));
  });

async function fits(field: Locator, where: string, words = WORDS) {
  for (const word of words) {
    await field.fill(word);
    const m = await field.evaluate((el: HTMLInputElement) => ({
      over: el.scrollWidth - el.clientWidth,
      wide: el.getBoundingClientRect().width,
      line: room(el),
    }));
    // A word longer than its line cannot fit it, and the field then stays as wide as the line.
    if (m.wide < m.line - 1) expect(m.over, `${where}: ${word}`).toBeLessThanOrEqual(0);
    expect(m.wide, `${where}: ${word} within its line`).toBeLessThanOrEqual(m.line + 12);
  }
}

async function lesson(page: Page) {
  await quietVoice(page);
  await page.goto("/?demo");
  await page.goto("/lesson?demo&day=kinds");
  for (const [id, task, pass] of KINDS) {
    await expect(page.locator(".practice-card .ex-ask")).toHaveText(task);
    await page.waitForTimeout(450);
    if (id === "fill") return page.locator(".ex-blank-field");
    await pass(page);
  }
  throw new Error("no missing word");
}

async function course(page: Page) {
  await page.goto("/?demo");
  await page.goto("/courses/mock-course-1/1?demo");
  await page.getByRole("tab", { name: /Exercises/ }).click();
  return page.locator(".cs-ex .ex-blank-field").first();
}

for (const [width, height] of [
  [360, 800],
  [1280, 640],
] as const)
  for (const large of [false, true])
    for (const [name, open] of [
      ["a lesson", lesson],
      ["a course", course],
    ] as const)
      test(`${name} at ${width} px${large ? ", text at 200%" : ""}: the word fits its blank`, async ({
        page,
      }) => {
        await page.addInitScript(ROOM);
        await page.setViewportSize({ width, height });
        const field = await open(page);
        await expect(field).toBeVisible();
        if (large) await doubleText(page);
        await fits(field, "typed");
        await field.fill("maandag");
        const S = process.env["SHOTS"];
        if (S)
          await page.screenshot({ path: `${S}/${name}-${width}${large ? "-200" : ""}.png` });
        // After the check the same field shows what was typed.
        if (name === "a lesson") {
          await fits(field, "a longer wrong answer", ["maandagmorgen"]);
          await field.press("Enter");
          await expect(page.locator(".ex-continue")).toBeVisible();
          const m = await field.evaluate((el) => ({
            over: el.scrollWidth - el.clientWidth,
            wide: el.getBoundingClientRect().width,
            line: room(el),
          }));
          if (m.wide < m.line - 1) expect(m.over, "after the check").toBeLessThanOrEqual(0);
        }
      });
