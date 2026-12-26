/**
 * A "Use it" sentence the AI can't check: the reason under the field, Continue, and the button to
 * the AI settings when the fix is there. The provider is a made-up address whose requests the test
 * answers itself; no key and no real provider. On a phone with a finger and on a computer, light
 * and dark.
 */
import { type Locator, type Page, type Route, expect, test } from "@playwright/test";
import { createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { fakeAnki } from "./fakeAnki.js";
import { fakeNlp } from "./fakeNlp.js";
import { finishOnboarding } from "./onboarding.js";
import { takesTaps } from "./motionStills.js";

const PROVIDER = "https://ai.example.test";
const LEAD =
  "The AI could not check your sentence. If you go on, it will not count as right or wrong.";
const SENTENCE = "Ik woon in een huis.";

/**
 * A device with a Dutch voice, which a test browser lacks. Without one Practice leaves Listening
 * out, and a lesson with a skill left out has no "Use it".
 */
async function dutchVoice(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const voice = { lang: "nl-NL", name: "Dutch", voiceURI: "nl", localService: true };
    speechSynthesis.getVoices = () => [voice as SpeechSynthesisVoice];
    speechSynthesis.speak = () => undefined;
    Object.assign(window, {
      SpeechSynthesisUtterance: class {
        constructor(readonly text: string) {}
      },
    });
  });
}

/**
 * A learner who has used "huis" in sentences before, so the next exercise for it is "Use it":
 * the history goes into a backup of their own data, which is then restored.
 */
async function withUseExercise(page: Page): Promise<void> {
  await dutchVoice(page);
  await fakeNlp(page);
  await fakeAnki(page);
  await page.goto("/");
  await finishOnboarding(page);
  await page.goto("/settings?section=data");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: /^Make a backup/ }).click();
  const file = await (await download).path();
  const repo = await createRepository(await createNodeDriver(file));
  // Enough right answers that "Use it" is the level that fits the word best (11 to 31 all do).
  for (let day = 17; day > 1; day--)
    await repo.append({
      type: "ExerciseAnswered",
      lang: "nl",
      key: "huis",
      skill: "recall",
      kind: "use",
      grade: "good",
      correct: true,
      ms: 1000,
      at: Date.now() - day * 86_400_000,
    });
  await repo.close();
  const reloaded = page.waitForEvent("load");
  await page.getByLabel("Backup file").setInputFiles(file);
  await page.getByRole("button", { name: "Replace", exact: true }).click();
  await page.getByText("Backup restored").first().waitFor({ timeout: 30_000 });
  // The app reloads itself with the restored data.
  await reloaded;
  await page.evaluate((baseUrl) => {
    localStorage.setItem(
      "vuurtoren.ai.config",
      JSON.stringify({ provider: "custom", baseUrl, model: "test-model" }),
    );
    // The provider is asked for the check only, not for sentences before the lesson.
    localStorage.setItem("vuurtoren.practice.options", JSON.stringify({ ai: false }));
  }, `${PROVIDER}/v1`);
}

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
const refused = (status: number, error: object) => (route: Route) =>
  route.fulfill({ status, headers: CORS, json: { error } });

const CASES = [
  {
    name: "a refused key (401)",
    answer: refused(401, { message: "bad key" }),
    said: "Your AI provider did not accept your API key. Open Settings → AI settings, enter the key again or enter a new one, and press Save key.",
    settings: true,
  },
  {
    name: "a used-up quota (429 insufficient_quota)",
    answer: refused(429, { code: "insufficient_quota", message: "No credit" }),
    said: "Your AI provider says that you have no credit left or have reached your limit. Check your account on their website.",
    settings: false,
  },
  {
    name: "an aborted connection",
    answer: (route: Route) => route.abort("connectionrefused"),
    said: "Vuurtoren can't reach your AI provider. Make sure that it is running and that its address is right in Settings → AI settings → Advanced. If you use Ollama or LM Studio, also follow the note under Provider.",
    settings: true,
  },
  {
    name: "no answer",
    // Never answered: the app stops by itself after 30 seconds.
    answer: () => undefined,
    said: "Your AI provider took too long to answer. Try again.",
    settings: false,
  },
] as const;

/** The panel with the reason takes no press in its first 400 ms. */
const panelTakesTaps = (page: Page) => page.waitForTimeout(450);

const box = async (l: Locator) => (await l.boundingBox())!;

/** True when the middle of `l` is what a finger would hit there (nothing covers it). */
const onTop = (l: Locator) =>
  l.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return !!hit && (el === hit || el.contains(hit));
  });

for (const [device, use] of [
  // The height a phone leaves with its keyboard open.
  ["phone", { viewport: { width: 412, height: 520 }, hasTouch: true, isMobile: true }],
  ["computer", { viewport: { width: 1440, height: 900 } }],
] as const)
  for (const scheme of ["light", "dark"] as const)
    test.describe(`${device}, ${scheme}`, () => {
      test.use({ ...use, colorScheme: scheme });

      for (const c of CASES)
        test(`${c.name}: the reason, and the lesson goes on`, async ({ page }, info) => {
          test.setTimeout(150_000);
          await withUseExercise(page);
          await page.route(`${PROVIDER}/**`, c.answer);
          await page.goto("/practice?words=huis&start=1");
          const field = page.getByRole("textbox", { name: "Your answer" });
          await field.fill(SENTENCE);
          await field.press("Enter");
          const alert = page.getByRole("alert");
          await expect(alert).toHaveText(`${LEAD} ${c.said}`, { timeout: 45_000 });
          await expect(field).toHaveValue(SENTENCE);
          await expect(field).toBeFocused();

          const on = page.getByRole("button", { name: "Finish" });
          const settings = page.getByRole("link", { name: "AI settings →" });
          await expect(settings).toHaveCount(c.settings ? 1 : 0);
          // Under the field, never over it, and nothing over the buttons.
          const under = (await box(field)).y + (await box(field)).height;
          expect((await box(alert)).y).toBeGreaterThanOrEqual(under);
          await expect.poll(() => onTop(on)).toBe(true);
          if (device === "phone") {
            expect((await box(on)).height).toBeGreaterThanOrEqual(44);
            if (c.settings) expect((await box(settings)).height).toBeGreaterThanOrEqual(44);
          }
          // Tab goes through the buttons in the order they are drawn. On a computer the word stands
          // under the field, so its speaker comes first; on a phone it stands above the field.
          await page.keyboard.press("Tab");
          if (device === "computer") {
            await expect(page.getByRole("button", { name: "Play het huis" })).toBeFocused();
            await page.keyboard.press("Tab");
          }
          await expect(on).toBeFocused();
          if (c.settings) {
            await page.keyboard.press("Tab");
            await expect(settings).toBeFocused();
          }
          await page.screenshot({ path: info.outputPath("error.png") });

          await panelTakesTaps(page);
          await on.click();
          await expect(page.getByRole("heading", { name: "Lesson done" })).toBeFocused();
          await expect(
            page.getByText("You made no mistakes, but the AI could not check 1 sentence."),
          ).toBeVisible();
          await expect(page.locator(".done-ring")).toHaveCount(0);
          await page.screenshot({ path: info.outputPath("end.png") });
        });

      test("the AI settings and back: the same exercise", async ({ page }) => {
        test.setTimeout(150_000);
        await withUseExercise(page);
        await page.route(`${PROVIDER}/**`, refused(401, { message: "bad key" }));
        await page.goto("/practice?words=huis&start=1");
        const field = page.getByRole("textbox", { name: "Your answer" });
        await takesTaps(page, field);
        await field.fill(SENTENCE);
        await field.press("Enter");
        const settings = page.getByRole("link", { name: "AI settings →" });
        await expect(settings).toBeVisible();
        await panelTakesTaps(page);
        await settings.click();
        await expect(page.getByRole("button", { name: "Test connection" })).toBeVisible();
        await page.goBack();
        await expect(page.getByRole("progressbar", { name: "This lesson" })).toHaveAttribute(
          "aria-valuetext",
          "1 of 1",
        );
        await expect(field).toBeVisible();
      });
    });
