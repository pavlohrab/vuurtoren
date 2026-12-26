/** The reader on a computer: what you click is drawn as selected, at once. */
import { expect, test } from "@playwright/test";
import { fakeAnki } from "./fakeAnki.js";
import { fakeNlp } from "./fakeNlp.js";
import { finishOnboarding } from "./onboarding.js";
import { CARD } from "./reader.js";

test("the clicked word has its outline while its sheet is open", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await fakeNlp(page);
  await fakeAnki(page);
  await page.goto("/");
  await finishOnboarding(page);
  await page.goto("/library");
  await page
    .getByRole("region", { name: /^A1/ })
    .getByRole("button", { name: "De koe op de toren" })
    .click();
  const word = page.locator(".k-reader .k-tok[data-i]").nth(5);
  await word.click();
  await expect(word).toHaveAttribute("data-selected", "true");
  // The click also gives it the focus; the outline must not disappear because of that.
  await expect(word).toBeFocused();
  expect(await word.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe("solid");
});

test("a grammar topic opened from the reader goes back to the text, the word still selected", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await fakeNlp(page);
  await fakeAnki(page);
  await page.goto("/");
  await finishOnboarding(page);
  await page.goto("/library");
  await page
    .getByRole("region", { name: /^A1/ })
    .getByRole("button", { name: "De koe op de toren" })
    .click();
  const word = page.locator(".k-reader .k-tok[data-i]").nth(3);
  await word.click();
  const index = await word.getAttribute("data-i");
  const url = page.url();
  // In book mode the mark may sit on another screen: focus brings that screen, as Tab would.
  const mark = page.getByRole("button", { name: "Grammar: Separable verbs" }).first();
  await mark.focus();
  await mark.click();
  await page.getByRole("link", { name: "Open the topic", exact: true }).click();
  await expect(page).toHaveURL(/\/grammar\/separable-verbs/);
  await page.getByRole("link", { name: "Back to the text" }).click();
  await expect(page).toHaveURL(url);
  await expect(page.locator(`.k-reader .k-tok[data-i="${index}"]`)).toHaveAttribute(
    "data-selected",
    "true",
  );
});

test("the word panel and the sidebar can be made wider or narrower", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await fakeNlp(page);
  await fakeAnki(page);
  await page.goto("/");
  await finishOnboarding(page);
  await page.goto("/library");
  await page
    .getByRole("region", { name: /^A1/ })
    .getByRole("button", { name: "De koe op de toren" })
    .click();
  await page.locator(".k-reader .k-tok[data-i]").nth(3).click();
  const panel = page.locator(".inspector-panel");
  await expect(panel).toHaveCSS("width", "340px");
  const handle = page.getByRole("separator", { name: "Word panel width" });
  // A thin strip on the edge, never over the card's content.
  expect((await handle.boundingBox())!.width).toBeLessThan(10);
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + 3, box.y + 200);
  await page.mouse.down();
  await page.mouse.move(box.x - 117, box.y + 200, { steps: 5 });
  await page.mouse.up();
  await expect(panel).toHaveCSS("width", "460px");
  // The keyboard works too, and the sidebar has its own handle.
  const side = page.getByRole("separator", { name: "Sidebar width" });
  await side.focus();
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".sidebar")).toHaveCSS("width", "248px");
  // Kept for the next visit.
  await page.reload();
  await page.locator(".k-reader .k-tok[data-i]").nth(3).click();
  await expect(panel).toHaveCSS("width", "460px");
});

test("a word opened from the card replaces it, and Back goes back one word", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await fakeNlp(page);
  await fakeAnki(page);
  await page.goto("/");
  await finishOnboarding(page);
  await page.goto("/library");
  await page
    .getByRole("region", { name: /^A1/ })
    .getByRole("button", { name: "De koe op de toren" })
    .click();
  const word = page.locator(".k-reader .k-tok", { hasText: /^staat$/ }).first();
  await word.click();
  const panel = page.locator(".inspector-panel");
  const head = panel.locator(".k-wc-pane:not([inert]) h2");
  // The dictionary word on top, the page's form and what it is under it.
  await expect(head).toHaveText("staan");
  await expect(panel.locator(".wc-form").first()).toHaveText(/^staat \(present, .+\), verb$/);
  await panel.getByRole("button", { name: "opstaan" }).click();
  await expect(head).toHaveText("opstaan");
  // Never a second panel: the same one, with the way back on top; the text's word stays outlined.
  await expect(page.locator(".inspector-panel")).toHaveCount(1);
  await expect(word).toHaveAttribute("data-selected", "true");
  await panel.locator(".k-wc-pane:not([inert])").getByRole("button", { name: "← staan" }).click();
  await expect(head).toHaveText("staan");
  // Esc goes back one word first, then closes the card.
  await panel.getByRole("button", { name: "toestaan" }).click();
  await expect(head).toHaveText("toestaan");
  await page.keyboard.press("Escape");
  await expect(head).toHaveText("staan");
});

test("Words on a computer: Review, the words, and the card of the chosen one", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await fakeNlp(page);
  await fakeAnki(page);
  await page.goto("/");
  await finishOnboarding(page);
  await page.getByRole("link", { name: "Words" }).first().click();
  await expect(page).toHaveURL(/\/words$/);
  await expect(page.getByRole("heading", { level: 1, name: "Words" })).toBeVisible();
  await expect(page.locator("#content").getByRole("link", { name: /^Review / })).toBeVisible();
  await expect(page.getByRole("list", { name: "All words" })).toBeVisible();
  await page.locator(".wl-row .wl-open").first().click();
  await expect(page.locator(".wp-card").getByRole("tab", { name: "Your card" })).toBeVisible();
  // The list and its card fit: nothing wider than the window.
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(1440);
});

test("one entry: every meaning on the card, words open inside it, Esc steps back, grammar comes back to it", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await fakeNlp(page);
  await fakeAnki(page);
  await page.goto("/");
  await finishOnboarding(page);
  await page.goto("/library");
  await page
    .getByRole("region", { name: /^A1/ })
    .getByRole("button", { name: "De koe op de toren" })
    .click();
  await page
    .locator(".k-reader .k-tok", { hasText: /^staat$/ })
    .first()
    .click();
  const panel = page.locator(".inspector-panel");
  await expect(panel).toHaveCSS("width", "340px");
  // No second, fuller view: the card has every meaning, and the panel keeps its width.
  await expect(panel.getByRole("button", { name: /Full entry/ })).toHaveCount(0);
  await expect(panel.locator(".card-senses")).toContainText("to stand");
  // A word clicked in the card opens in the card.
  await panel.getByRole("button", { name: "opstaan" }).click();
  await expect(panel.locator(".k-wc-pane:not([inert]) h2")).toHaveText("opstaan");
  // Esc: back one word; the card stays.
  await page.keyboard.press("Escape");
  await expect(panel.locator(".k-wc-pane:not([inert]) h2")).toHaveText("staan");
  await expect(panel).toHaveCSS("width", "340px");
  // A grammar topic from the card, and back: the same word again.
  await panel.getByRole("link", { name: "The present tense" }).first().click();
  await page.getByRole("link", { name: "Back to the text" }).click();
  await expect(panel.locator(".k-wc-pane:not([inert]) h2")).toHaveText("staan");
});

test("on a phone, a word tapped in the card opens its card in the same sheet", async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await fakeNlp(page);
  await fakeAnki(page);
  await page.goto("/");
  await finishOnboarding(page);
  await page.goto("/library");
  await page
    .getByRole("region", { name: /^A1/ })
    .getByRole("button", { name: "De koe op de toren" })
    .click();
  await page
    .locator(".k-reader .k-tok", { hasText: /^staat$/ })
    .first()
    .click();
  const panel = page.locator(CARD);
  await page.getByRole("button", { name: "Word details" }).click();
  await panel.getByRole("button", { name: "opstaan" }).click();
  // The sheet stays open with the new word; it used to close (the tap counted as outside).
  await expect(panel.locator(".k-wc-pane:not([inert]) h2")).toHaveText("opstaan");
  await expect(panel).toHaveAttribute("data-size", /peek|full/);
  await panel.locator(".k-wc-pane:not([inert])").getByRole("button", { name: "← staan" }).click();
  await expect(panel.locator(".k-wc-pane:not([inert]) h2")).toHaveText("staan");
});

test("only new words are underlined in Read mode; Gloss words keep their dotted line in Gloss mode", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  await fakeNlp(page);
  await fakeAnki(page);
  await page.goto("/");
  await finishOnboarding(page);
  await page.goto("/library");
  await page
    .getByRole("region", { name: /^A1/ })
    .getByRole("button", { name: "De koe op de toren" })
    .click();
  const word = page.locator(".k-reader .k-tok[data-i]").nth(5);
  await expect(word).toBeVisible();
  const line = (label: string) =>
    word.evaluate((el, l) => {
      el.setAttribute("data-label", l);
      el.removeAttribute("data-probable");
      return getComputedStyle(el).textDecorationLine;
    }, label);
  await page.getByRole("tab", { name: "Read" }).click();
  expect(await line("gloss")).toBe("none");
  expect(await line("new")).toBe("underline");
  await page.getByRole("tab", { name: "Gloss" }).click();
  expect(await line("gloss")).toBe("underline");
  expect(await line("new")).toBe("underline");
});
