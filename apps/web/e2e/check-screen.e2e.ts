/**
 * The check screen of a photo with a layout (fake server): the headings above the text, the blocks
 * left out of each page under its text, and a caption that can be struck. The checked text and
 * its headings are what gets added. With CHECK_SHOTS=<dir> it also takes screenshots, light and
 * dark, on a phone and a computer.
 */
import { type Page, expect, test } from "@playwright/test";
import type { OcrResult } from "@app/nlp-client";
import { finishOnboarding } from "./onboarding.js";
import { fakeAnki } from "./fakeAnki.js";
import { fakeNlp } from "./fakeNlp.js";
import { shot } from "./reader.js";

const SHOTS = process.env["CHECK_SHOTS"];

const TEXT =
  "Op de markt\n\nWij kochten vis en kaas bij de kraam. De verkoper gaf ons een stuk kaas om te proeven.\n\nThuis\n\nFoto: de kraam op zaterdag\n\nWe aten de vis met brood en een salade. Daarna dronken we koffie in de tuin.";
const at = (s: string) => TEXT.indexOf(s);

/** A synthetic page: grey bars for lines of print (no real scan). */
const PAGE = `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" width="500" height="700"><rect width="500" height="700" fill="#fbfaf7"/>${[
    ...Array(14).keys(),
  ]
    .map(
      (k) =>
        `<rect x="50" y="${90 + k * 36}" width="${k % 5 === 4 ? 240 : 400}" height="12" fill="#bbb"/>`,
    )
    .join(
      "",
    )}<rect x="50" y="40" width="180" height="20" fill="#888"/><rect x="235" y="650" width="30" height="10" fill="#ccc"/></svg>`,
)}`;

const OCR: OcrResult = {
  text: TEXT,
  confidence: 0.9,
  pages: 2,
  review: {
    pages: [1, 2].map((n) => ({ n, confidence: 0.9, image: PAGE, width: 500, height: 700 })),
    flags: [
      {
        start: at("verkoper"),
        end: at("verkoper") + "verkoper".length,
        word: "verkoper",
        reason: "low",
        conf: 0.4,
        suggestions: [],
        box: { page: 1, x: 0.1, y: 0.2, w: 0.2, h: 0.03 },
      },
    ],
  },
  outline: [
    { level: 1, text: "Op de markt", char: 0 },
    { level: 2, text: "Thuis", char: at("Thuis") },
  ],
  blocks: [
    { page: 1, kind: "title", text: "Op de markt", offset: 0 },
    { page: 1, kind: "para", text: TEXT.slice(at("Wij"), at("Thuis") - 2), offset: at("Wij") },
    { page: 2, kind: "heading", text: "Thuis", offset: at("Thuis") },
    {
      page: 2,
      kind: "para",
      text: "Foto: de kraam op zaterdag",
      offset: at("Foto"),
      mark: "caption",
    },
    { page: 2, kind: "para", text: TEXT.slice(at("We aten")), offset: at("We aten") },
  ],
  left_out: [
    {
      page: 1,
      reason: "head",
      text: "Markt en keuken",
      at: 0,
      box: { page: 1, x: 0.1, y: 0.05, w: 0.36, h: 0.03 },
    },
    { page: 1, reason: "number", text: "12", at: at("Thuis") },
    { page: 2, reason: "footer", text: "Uitgeverij De Kraam", at: TEXT.length },
  ],
};

/** A server that reads photos, and answers this photo with OCR. */
async function fakeOcr(page: Page): Promise<void> {
  await page.route(
    (url) => url.pathname === "/nlp/health",
    (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ status: "ok", version: "e2e", ocr: true }),
      }),
  );
  await page.route(
    (url) => url.pathname === "/nlp/ocr",
    (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(OCR) }),
  );
  // The photo's cover: none, as on a server without it (the fake reads only JSON bodies).
  await page.route(
    (url) => url.pathname === "/nlp/thumbnail",
    (route) => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }),
  );
}

async function toCheck(page: Page): Promise<void> {
  await fakeNlp(page);
  await fakeAnki(page);
  await fakeOcr(page);
  await page.goto("/");
  await finishOnboarding(page);
  await page.goto("/import");
  await page.getByRole("tab", { name: "Photo" }).click();
  const photo = { name: "page.png", mimeType: "image/png", buffer: Buffer.from("not a picture") };
  const drop = page.getByLabel("Choose a photo or drop it here");
  const choose = page.getByRole("button", { name: "Choose photo" });
  await drop.or(choose).first().waitFor({ state: "attached" });
  if (await drop.count()) await drop.setInputFiles(photo);
  else {
    // A phone has buttons for the gallery and the camera.
    const chooser = page.waitForEvent("filechooser");
    await choose.click();
    await (await chooser).setFiles(photo);
  }
  await page.getByRole("button", { name: "Add text" }).click();
  await expect(page.getByRole("heading", { name: "Check the text" })).toBeVisible();
}

/** Screenshots of the check screen, light and dark (only with CHECK_SHOTS). */
async function shots(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page
      .getByRole("heading", { name: "Check the text" })
      .evaluate((el) => el.scrollIntoView({ block: "start" }));
    await page.waitForTimeout(400);
    await shot(page, SHOTS, `${name}-${scheme}`);
    await page
      .getByRole("group", { name: "Left out of page 1" })
      .evaluate((el) => el.scrollIntoView({ block: "center" }));
    await page.waitForTimeout(200);
    await shot(page, SHOTS, `${name}-${scheme}-text`);
  }
  await page.emulateMedia({ colorScheme: "light" });
}

for (const device of ["computer", "phone"] as const) {
  test.describe(device, () => {
    if (device === "phone")
      test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });
    else test.use({ viewport: { width: 1280, height: 900 } });

    test("the check screen shows the outline and left-out blocks, and adds what was checked", async ({
      page,
    }) => {
      await toCheck(page);
      const outline = page.getByRole("region", { name: "Headings" });
      await expect(outline.getByRole("listitem")).toHaveText([/Op de markt/, /Thuis/]);
      const page1 = page.getByRole("group", { name: "Left out of page 1" });
      await expect(page1).toContainText("Page number");
      await expect(page.getByRole("group", { name: "Left out of page 2" })).toContainText(
        "Page footer",
      );
      await expect(page.getByText("Caption", { exact: true })).toBeVisible();
      await shots(page, `check-${device}`);

      // Every new control has at least 44px for a finger.
      if (device === "phone")
        for (const control of [
          outline.getByRole("button", { name: "Mark headings" }),
          page1.getByRole("button", { name: "Bring back “12”" }),
          page.getByRole("button", { name: "Leave out “Foto: de kraam op zaterdag”" }),
        ]) {
          const hit = await control.evaluate((el) => {
            const after = getComputedStyle(el, "::after");
            return [parseFloat(after.width), parseFloat(after.height)];
          });
          expect(Math.min(...hit)).toBeGreaterThanOrEqual(44);
        }

      await outline.getByRole("button", { name: "“Thuis” is not a heading" }).click();
      await page1.getByRole("button", { name: "Bring back “12”" }).click();
      // Back in the text, at its place: under page 1's text, before "Thuis".
      await expect(page1).not.toContainText("12");
      await expect(page.locator(".ocr-review__prose")).toContainText(
        /proeven\.\s*Page number\s*Leave out\s*12\s*Thuis/,
      );
      await page.getByRole("button", { name: "Leave out “Foto: de kraam op zaterdag”" }).click();
      await outline.getByRole("button", { name: "Mark headings" }).click();
      await expect(page.getByRole("button", { name: "Heading: Thuis" })).toHaveAttribute(
        "aria-pressed",
        "false",
      );
      await shots(page, `check-${device}-marking`);

      const checkActions = page.locator(".ocr-review__actions");
      await checkActions.getByRole("button", { name: "Add text" }).click();
      await expect(page).toHaveURL(/\/read\//, { timeout: 30_000 });
      await expect(page.getByText("Daarna dronken we koffie", { exact: false })).toBeVisible();
      await expect(page.getByText("Foto: de kraam")).toHaveCount(0);
    });
  });
}
