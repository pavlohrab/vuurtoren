/**
 * Adding a text on a phone (412 px) with a slow server that prepares texts: Add text says the
 * text is being prepared, with its steps; Your texts on Read shows it until it is ready, also
 * after a reload; a failed text shows that it could not be added.
 */
import { type Page, expect, test } from "@playwright/test";
import { finishOnboarding } from "./onboarding.js";
import { fakeAnki } from "./fakeAnki.js";
import { SAMPLE_TEXT, fakeNlp } from "./fakeNlp.js";
import { shot } from "./reader.js";

const SHOTS = process.env["PHONE_SHOTS"];

/** A screenshot once the page has stopped crossfading from the one before. */
async function still(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  await page.waitForTimeout(800);
  await shot(page, SHOTS, name);
}

test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });

/** The analysis answers only once `open()` is called; until then it waits (or fails). */
async function slowAnalysis(page: Page, fail = false): Promise<{ open: () => void }> {
  let open!: () => void;
  const gate = new Promise<void>((r) => (open = r));
  await page.route("**/nlp/analyze/text", async (route) => {
    await gate;
    // A request from before a reload has no page left to answer.
    const answer = fail
      ? route.fulfill({ status: 500, body: "{}", contentType: "application/json" })
      : route.fallback();
    await answer.catch(() => {});
  });
  return { open };
}

async function addSample(page: Page): Promise<void> {
  await page.goto("/import");
  await page.getByLabel("Dutch text", { exact: true }).fill(SAMPLE_TEXT);
  await page.getByRole("button", { name: "Add text" }).click();
}

test("a text being prepared shows on Add text and in Your texts, also after a reload", async ({
  page,
}) => {
  await fakeNlp(page);
  await fakeAnki(page);
  await page.goto("/");
  await finishOnboarding(page);
  const analysis = await slowAnalysis(page);
  await addSample(page);
  const status = page.getByRole("status", { name: "Preparing your text" });
  await expect(status).toContainText("Analyzing the text…");
  await still(page, "import-preparing");

  await page.getByRole("link", { name: "Library", exact: true }).first().click();
  const adding = page.getByRole("list", { name: "Texts being added" });
  await expect(adding).toContainText("Analyzing the text…");
  await adding.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await still(page, "read-preparing");

  await page.reload();
  await expect(adding).toBeVisible();
  analysis.open();
  await expect(adding).toBeHidden();
  // Your texts plans the new text before it shows it.
  await expect(page.locator(`.lib-open[aria-label^="De buurvrouw koopt"]`)).toBeVisible({
    timeout: 30_000,
  });
});

test("a text that could not be prepared says so in Your texts", async ({ page }) => {
  await fakeNlp(page);
  await fakeAnki(page);
  await page.goto("/");
  await finishOnboarding(page);
  const analysis = await slowAnalysis(page, true);
  await addSample(page);
  await expect(page.getByRole("status", { name: "Preparing your text" })).toBeVisible();
  await page.getByRole("link", { name: "Library", exact: true }).first().click();
  analysis.open();
  const adding = page.getByRole("list", { name: "Texts being added" });
  await expect(adding).toContainText("This text could not be added.");
  await adding.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await still(page, "read-failed");
  await adding.getByRole("link").first().click();
  await expect(page.getByRole("alert")).toContainText("could not be added");
  await still(page, "import-failed");
  await page.getByRole("button", { name: "Remove" }).click();
  await page.goto("/library");
  await expect(adding).toBeHidden();
});
