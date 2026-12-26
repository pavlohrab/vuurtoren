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
async function fakeOcr(page: Page, ocr: OcrResult): Promise<void> {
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
    (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(ocr) }),
  );
  // The photo's cover: none, as on a server without it (the fake reads only JSON bodies).
  await page.route(
    (url) => url.pathname === "/nlp/thumbnail",
    (route) => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }),
  );
}

async function toCheck(page: Page, ocr = OCR): Promise<void> {
  await fakeNlp(page);
  await fakeAnki(page);
  await fakeOcr(page, ocr);
  await page.goto("/");
  await finishOnboarding(page);
  await page.goto("/import");
  // A computer has one sheet for everything. A phone has tabs, on its side too.
  await expect(page.getByRole("heading", { name: "Add text" })).toBeVisible();
  if (await page.locator(".shell[data-frame='phone']").count())
    await page.getByRole("tab", { name: "Photo" }).click();
  const photo = { name: "page.png", mimeType: "image/png", buffer: Buffer.from("not a picture") };
  const drop = page.getByLabel("Choose a file");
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

/** One long page with a word to check in each paragraph. */
const PARAS = [...Array(12).keys()].map(
  (k) =>
    `Alinea ${k + 1}. De verkoper${k} gaf ons een stuk kaas om te proeven. Daarna liepen we langs de andere kramen op het plein.`,
);
const LONG_TEXT = PARAS.join("\n\n");
const LONG: OcrResult = {
  text: LONG_TEXT,
  confidence: 0.9,
  pages: 1,
  review: {
    pages: [{ n: 1, confidence: 0.9, image: PAGE, width: 500, height: 700 }],
    flags: PARAS.map((_, k) => {
      const start = LONG_TEXT.indexOf(`verkoper${k} `);
      const word = `verkoper${k}`;
      return {
        start,
        end: start + word.length,
        word,
        reason: "low" as const,
        conf: 0.4,
        suggestions: ["verkoper", "verkoopster", "verkopen"],
        box: { page: 1, x: 0.1, y: 0.05 + k * 0.07, w: 0.2, h: 0.03 },
      };
    }),
  },
};

/** Text at 200%, as a phone's large text: every size of letters, and nothing else. */
const doubleText = (page: Page) =>
  page.evaluate(() => {
    const all = [...document.querySelectorAll<HTMLElement>(".check-page, .check-page *")];
    const sizes = all.map((el) => parseFloat(getComputedStyle(el).fontSize));
    all.forEach((el, i) => el.style.setProperty("font-size", `${sizes[i]! * 2}px`, "important"));
  });

/** The chosen word, whole, in sight: under the photo and clear of the panel. */
async function inSight(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const word = document.querySelector(".ocr-flag[data-active]")?.getBoundingClientRect();
        const panel = document.querySelector(".ocr-panel")?.getBoundingClientRect();
        if (!word || !panel || !panel.height) return "nothing";
        const clear = word.bottom <= panel.top || word.top >= panel.bottom;
        const inside = (r: DOMRect) => r.top >= 0 && r.bottom <= window.innerHeight + 1;
        return `${clear ? "clear" : "covered"} ${inside(word) ? "word" : "-"} ${inside(panel) ? "panel" : "-"}`;
      }),
    )
    .toBe("clear word panel");
}

for (const width of [412, 360])
  test.describe(`a phone of ${width} px${width === 360 ? ", text at 200%" : ""}`, () => {
    test.use({ viewport: { width, height: 915 }, hasTouch: true, isMobile: true });

    test("the panel never covers the chosen word, also with the keyboard open", async ({
      page,
    }) => {
      await toCheck(page, LONG);
      if (width === 360) await doubleText(page);
      const panel = page.locator(".ocr-panel");
      // The panel stands at the foot from the start, under the photo.
      await expect(panel).toBeInViewport();
      for (let k = 0; k < 12; k++) {
        await panel.getByRole("button", { name: "Next word to check" }).tap();
        await inSight(page);
      }
      await panel.getByRole("button", { name: "Previous word to check" }).tap();
      await inSight(page);
      for (const b of await panel.getByRole("button").all()) {
        const box = await b.boundingBox();
        expect(Math.min(box?.width ?? 0, box?.height ?? 0)).toBeGreaterThanOrEqual(44);
      }
      // A word tapped low on the page, where the panel stands.
      await page
        .locator(".ocr-flag")
        .nth(5)
        .evaluate((el) => el.scrollIntoView({ block: "end" }));
      await page.locator(".ocr-flag").nth(5).dispatchEvent("click");
      await inSight(page);
      await panel.getByRole("button", { name: "Edit" }).tap();
      await expect(page.getByLabel("Correct word")).toBeFocused();
      await page.setViewportSize({ width, height: 520 });
      await inSight(page);
      await expect(page.getByLabel("Correct word")).toBeInViewport();
      await page.getByLabel("Correct word").fill("verkoopster");
      await panel.getByRole("button", { name: "Use" }).tap();
      await inSight(page);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      ).toBeLessThanOrEqual(0);
    });
  });

test.describe("a phone on its side", () => {
  test.use({ viewport: { width: 800, height: 360 }, hasTouch: true, isMobile: true });

  test("the chosen word and every button of the panel are in sight", async ({ page }) => {
    await toCheck(page, LONG);
    const panel = page.locator(".ocr-panel");
    await panel.getByRole("button", { name: "Next word to check" }).tap();
    await inSight(page);
    for (const b of await panel.getByRole("button").all())
      await expect(b).toBeInViewport({ ratio: 1 });
  });
});

test.describe("a computer", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("the photo and the text stand side by side, each with its own scrolling", async ({
    page,
  }) => {
    await toCheck(page, LONG);
    const photo = page.getByRole("region", { name: "Photo of page 1" });
    const text = page.locator(".ocr-review__text");
    const [a, b] = [await photo.boundingBox(), await text.boundingBox()];
    if (!a || !b) throw new Error("no columns");
    expect(b.x).toBeGreaterThan(a.x + a.width);
    expect(b.y + b.height).toBeLessThanOrEqual(900);
    expect(a.y + a.height).toBeLessThanOrEqual(900);
    // The last word: the text scrolls to it, the photo keeps its place, and the panel stays.
    await page.keyboard.press("ArrowLeft");
    await inSight(page);
    expect(await text.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    expect((await photo.boundingBox())?.y).toBe(a.y);
    // The menu is a popover at its button.
    await page.getByRole("button", { name: "Menu of this text" }).click();
    await expect(page.getByRole("menu").getByRole("menuitem")).toHaveText([
      "Edit the whole text",
      "Mark headings",
      "Accept all suggestions",
      "Skip review",
    ]);
  });
});
