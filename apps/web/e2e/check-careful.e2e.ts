/**
 * Careful mode on the check screen, end to end: a photo read as a page by a fake server with the
 * layout detector, sent with its blocks to a fake OpenAI-style AI provider. The AI's changes show
 * in the text, already made; Add text waits until each is accepted or undone. A page the AI reads
 * again shows both readings, and a page it could not check says so. With
 * CAREFUL_SHOTS=<dir> it also takes screenshots, light and dark, on a phone and a computer.
 */
import { type Page, type Route, expect, test } from "@playwright/test";
import type { OcrResult } from "@app/nlp-client";
import { finishOnboarding } from "./onboarding.js";
import { fakeAnki } from "./fakeAnki.js";
import { fakeNlp } from "./fakeNlp.js";
import { shot } from "./reader.js";

const SHOTS = process.env["CAREFUL_SHOTS"];

const BLOCKS = [
  "Op de rnarkt",
  "Wij kochten vis en kaas bij de kraam. De verkoper gaf ons een stuk kaas om te proeven.",
  "Thuis",
  "Foto: de kraam op zaterdag",
  "We aten de vis met brood. Daarna dronken we koffie in de tuin.",
];
const TEXT = BLOCKS.join("\n\n");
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
    .join("")}<rect x="50" y="40" width="180" height="20" fill="#888"/></svg>`,
)}`;

const OCR: OcrResult = {
  text: TEXT,
  confidence: 0.9,
  pages: 1,
  review: {
    pages: [{ n: 1, confidence: 0.9, image: PAGE, width: 500, height: 700 }],
    flags: [
      {
        start: at("rnarkt"),
        end: at("rnarkt") + 6,
        word: "rnarkt",
        reason: "unknown",
        conf: 0.6,
        suggestions: ["markt"],
        box: { page: 1, x: 0.1, y: 0.06, w: 0.2, h: 0.03 },
      },
      {
        start: at("verkoper"),
        end: at("verkoper") + 8,
        word: "verkoper",
        reason: "low",
        conf: 0.4,
        suggestions: [],
        box: { page: 1, x: 0.1, y: 0.2, w: 0.2, h: 0.03 },
      },
    ],
  },
  outline: [
    { level: 1, text: BLOCKS[0] as string, char: 0 },
    { level: 2, text: "Thuis", char: at("Thuis") },
  ],
  blocks: BLOCKS.map((text, k) => ({
    page: 1,
    kind: k === 0 ? "title" : k === 2 ? "heading" : "para",
    text,
    offset: at(text),
    ...(k === 3 ? { mark: "caption" as const } : {}),
  })),
  left_out: [],
};

/** The AI's corrections of the page (CORRECT_PROMPT's reply). */
const CORRECTIONS = {
  corrections: [
    { op: "fix", b: "1", from: "rnarkt", to: "markt" },
    { op: "drop", b: "4" },
    {
      op: "rewrite",
      b: "5",
      text: "We aten de vis met brood en een frisse salade. Daarna dronken we koffie in de tuin.",
    },
    { op: "split", b: "2", before: "De verkoper" },
  ],
};

/** The AI's own reading of the page (READ_PROMPT's reply), for a page it reads again. */
const READING =
  "# Op de markt\n\nWij kochten vis en kaas bij de kraam. De verkoopster gaf ons een stukje kaas om te proeven.\n\n## Thuis\n\nWe aten de vis met brood. Daarna dronken we koffie in de tuin.";

type Reply = "corrections" | "reread" | "error";

/** A server with the layout detector that reads this photo as one page; an AI provider set up. */
async function fakeServers(page: Page, reply: Reply): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem(
      "vuurtoren.ai.config",
      JSON.stringify({
        provider: "openai",
        baseUrl: "https://ai.example.test/v1",
        model: "gpt-4o",
      }),
    );
    localStorage.setItem("vuurtoren.ai.key.openai", JSON.stringify({ v: 1, key: "test-key" }));
  });
  await page.route(
    (url) => url.pathname === "/nlp/health",
    (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ status: "ok", version: "e2e", ocr: true, layoutDetector: true }),
      }),
  );
  await page.route(
    (url) => url.pathname === "/nlp/ocr/page",
    (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ n: 1, width: 500, height: 700, words: [], image: PAGE }),
      }),
  );
  await page.route(
    (url) => url.pathname === "/nlp/ocr/pages",
    (route) => route.fulfill({ contentType: "application/json", body: JSON.stringify(OCR) }),
  );
  await page.route(
    (url) => url.pathname === "/nlp/thumbnail",
    (route) => route.fulfill({ status: 503, contentType: "application/json", body: "{}" }),
  );
  let calls = 0;
  await page.route("https://ai.example.test/v1/chat/completions", (route: Route) => {
    calls++;
    if (reply === "error")
      return route.fulfill({ status: 500, contentType: "application/json", body: "{}" });
    const content =
      reply === "corrections"
        ? JSON.stringify(CORRECTIONS)
        : calls === 1
          ? JSON.stringify({ corrections: [{ op: "reread", markdown: READING }] })
          : READING;
    return route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        choices: [{ message: { content }, finish_reason: "stop" }],
        usage: { prompt_tokens: 10, completion_tokens: 10 },
      }),
    });
  });
}

async function toCheck(page: Page, reply: Reply): Promise<void> {
  await fakeNlp(page);
  await fakeAnki(page);
  await fakeServers(page, reply);
  await page.goto("/");
  await finishOnboarding(page);
  await page.goto("/import");
  // A computer has one sheet for everything, and the tick is by the chosen photo.
  await expect(page.getByRole("heading", { name: "Add text" })).toBeVisible();
  const phone = (await page.locator(".shell[data-frame='phone']").count()) > 0;
  const tick = async () => {
    await page.getByRole("checkbox", { name: /Make the sentences better with AI/ }).check();
    if (reply === "corrections")
      await shots(page, `careful-${phone ? "phone" : "computer"}-tick`, "h1");
  };
  if (phone) {
    await page.getByRole("tab", { name: "Photo" }).click();
    await tick();
  }
  const photo = { name: "page.png", mimeType: "image/png", buffer: Buffer.from("not a picture") };
  const drop = page.getByLabel("Choose a file");
  const choose = page.getByRole("button", { name: "Choose photo" });
  await drop.or(choose).first().waitFor({ state: "attached" });
  if (await drop.count()) await drop.setInputFiles(photo);
  else {
    const chooser = page.waitForEvent("filechooser");
    await choose.click();
    await (await chooser).setFiles(photo);
  }
  if (!phone) await tick();
  await page.getByRole("button", { name: "Add text" }).click();
  await expect(page.getByRole("heading", { name: "Check the text" })).toBeVisible();
}

/** Screenshots of the check screen, light and dark, scrolled to `to` (only with CAREFUL_SHOTS). */
async function shots(page: Page, name: string, to = ".ocr-review"): Promise<void> {
  if (!SHOTS) return;
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page
      .locator(to)
      .first()
      .evaluate((el) => el.scrollIntoView({ block: "start" }));
    await page.waitForTimeout(300);
    await shot(page, SHOTS, `${name}-${scheme}`);
  }
  await page.emulateMedia({ colorScheme: "light" });
}

/** The smaller side of a control's finger target: its box, or its ::after on a touch screen. */
const target = (page: Page, name: string) =>
  page
    .getByRole("button", { name, exact: true })
    .first()
    .evaluate((el) => {
      const r = el.getBoundingClientRect();
      const after = getComputedStyle(el, "::after");
      const w = Math.max(r.width, parseFloat(after.width) || 0);
      const h = Math.max(r.height, parseFloat(after.height) || 0);
      return Math.min(w, h);
    });

for (const device of ["computer", "phone"] as const) {
  test.describe(device, () => {
    if (device === "phone")
      test.use({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true });
    else test.use({ viewport: { width: 1280, height: 900 } });

    test("the AI's changes show in the text, each can be undone, and Add text waits", async ({
      page,
    }) => {
      await toCheck(page, "corrections");
      const prose = page.locator(".ocr-review__prose");
      const actions = page.locator(".ocr-review__actions");
      await expect(page.getByRole("status")).toContainText("4 AI changes to check");
      await expect(actions.getByRole("button", { name: "Add text" })).toBeDisabled();
      // Already made: the fix, the block left out (struck), the rewrite with its new words marked.
      await expect(prose).toContainText("Op de markt");
      await expect(prose.locator("s.ocr-change")).toHaveText("Foto: de kraam op zaterdag");
      // "en" and "een" are on the page once each; the rewrite brings in a second copy of both.
      // Words side by side are one mark.
      await expect(prose.locator(".ocr-brought")).toHaveText([/en een frisse salade$/]);
      // The flag on the word the AI fixed is hidden; the other one stays.
      await expect(page.getByRole("button", { name: "verkoper" })).toBeVisible();
      await expect(page.getByRole("button", { name: "rnarkt" })).toHaveCount(0);
      const card = page.getByRole("group", { name: "Chosen AI change" });
      await expect(card).toContainText("The AI fixed this word.");
      await shots(page, `careful-${device}-applied`);
      await shots(page, `careful-${device}-applied-top`, "h1");

      if (device === "phone")
        for (const name of ["Accept", "Undo", "Next AI change", "Accept all AI changes"])
          expect(await target(page, name)).toBeGreaterThanOrEqual(44);

      // Undo the fix: the old word and its flag come back.
      await card.getByRole("button", { name: "Undo" }).click();
      await expect(prose).toContainText("Op de rnarkt");
      await expect(page.getByRole("status")).toContainText("3 AI changes to check");
      // On to the next: the block left out comes back with Bring back.
      await expect(card).toContainText("The AI left this out.");
      await card.getByRole("button", { name: "Bring back" }).click();
      await expect(prose.locator("s.ocr-change")).toHaveCount(0);
      await expect(card).toContainText("The AI rewrote this part.");
      await expect(card).toContainText("The AI added these words");
      await shots(page, `careful-${device}-undone`);

      await actions.getByRole("button", { name: "Accept all AI changes" }).click();
      await expect(actions.getByRole("button", { name: "Add text" })).toBeEnabled();
      await actions.getByRole("button", { name: "Add text" }).click();
      await expect(page).toHaveURL(/\/read\//, { timeout: 30_000 });
      await expect(page.getByText("een frisse salade", { exact: false })).toBeVisible();
      await expect(page.getByText("Foto: de kraam", { exact: false })).toBeVisible();
    });

    test("a page the AI read again shows both readings, and the one picked", async ({ page }) => {
      await toCheck(page, "reread");
      const both = page.getByRole("group", { name: "Two readings of the page" });
      await expect(both).toContainText("Our reading");
      await expect(both).toContainText("The AI's reading");
      // Each stands for a word of ours at the same place: changed, not added.
      await expect(both.locator(".ocr-changed")).toHaveText([/markt/, /verkoopster/, /stukje/]);
      await expect(both.locator(".ocr-brought")).toHaveCount(0);
      // Add text waits for the pick, and Accept all does not make it.
      const actions = page.locator(".ocr-review__actions");
      await expect(page.getByRole("status")).toContainText("Pick a reading for the page.");
      await expect(actions.getByRole("button", { name: "Add text" })).toBeDisabled();
      await expect(actions.getByRole("button", { name: "Accept all AI changes" })).toHaveCount(0);
      // Until then the headings are the ones we read.
      await expect(page.getByRole("region", { name: "Headings" })).toContainText("Op de rnarkt");
      await shots(page, `careful-${device}-reread`);
      await both.getByRole("button", { name: "Use the AI's reading" }).click();
      await expect(page.locator(".ocr-review__prose")).toContainText(/verkoopster gaf ons/);
      await expect(page.getByRole("button", { name: "Use our reading" })).toBeFocused();
      await shots(page, `careful-${device}-reread-picked`);
      await shots(page, `careful-${device}-reread-picked-top`, "h1");
      await expect(
        page.locator(".ocr-review__actions").getByRole("button", { name: "Add text" }),
      ).toBeEnabled();
    });

    test("a page the AI could not check says so, and that it stays as read", async ({ page }) => {
      await toCheck(page, "error");
      await expect(
        page.getByText("The AI could not check the text. It stays as we read it."),
      ).toBeVisible();
      await expect(page.getByRole("status")).not.toContainText("AI change");
      await shots(page, `careful-${device}-as-read`);
    });
  });
}
