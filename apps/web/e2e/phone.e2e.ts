/**
 * Phone widths (360 and 412 px, touch): nothing sticks out on the right of Read, the reader bar
 * or the word sheet, and the safe areas the Android app reports keep the top bar under the
 * status bar and the tab bar above the gesture handle. `PHONE_SHOTS=<dir>` also saves a
 * screenshot of each screen there.
 */
import { type Locator, type Page, expect, test } from "@playwright/test";
import { finishOnboarding } from "./onboarding.js";
import { fakeAnki } from "./fakeAnki.js";
import { fakeNlp } from "./fakeNlp.js";
import { CARD, openDemoStory, shot, swipe } from "./reader.js";
import { SIZES, withControls, withInsets } from "./phoneSupport.js";
const SHOTS = process.env["PHONE_SHOTS"];

/** Elements (by selector) whose right edge is past the viewport, with their widths. */
async function overflowing(page: Page, selector: string): Promise<string[]> {
  return page.evaluate((sel) => {
    const out: string[] = [];
    const vw = document.documentElement.clientWidth;
    for (const el of document.querySelectorAll<HTMLElement>(sel)) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (getComputedStyle(el).visibility === "hidden") continue;
      if (r.right > vw + 0.5 || r.left < -0.5) {
        const name = el.getAttribute("aria-label") ?? el.textContent?.trim().slice(0, 30) ?? "";
        out.push(`${el.tagName.toLowerCase()}.${el.className} "${name}" ${r.left}–${r.right}`);
      }
    }
    return out;
  }, selector);
}

/**
 * Add text's row of sources, with text recognition on the language server (`ocr`, the Photo
 * tab) and a local AI set up (`ai`, the Write with AI tab).
 */
async function sourcesRow(page: Page, opts: { ocr?: boolean; ai?: boolean }): Promise<Locator> {
  if (opts.ai)
    await page.addInitScript(() => {
      localStorage.setItem(
        "vuurtoren.ai.config",
        JSON.stringify({ provider: "ollama", baseUrl: "http://localhost:11434/v1", model: "x" }),
      );
    });
  await fakeNlp(page);
  if (opts.ocr)
    await page.route("**/nlp/health", (route) =>
      route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({ status: "ok", version: "e2e", ocr: true }),
      }),
    );
  await fakeAnki(page);
  await page.goto("/");
  await finishOnboarding(page);
  await page.goto("/import");
  return page.getByRole("tablist", { name: "Add text from" });
}

/** Where the row's last tab ends, where the row's inside ends, and how far the row can scroll. */
async function rowEnds(row: Locator): Promise<{ last: number; inner: number; scroll: number }> {
  return row.evaluate((el) => {
    const tabs = el.querySelectorAll("[role=tab]");
    const last = tabs[tabs.length - 1]!.getBoundingClientRect().right;
    const inner =
      el.getBoundingClientRect().right - parseFloat(getComputedStyle(el).borderRightWidth);
    return {
      last: Math.round(last),
      inner: Math.round(inner),
      scroll: el.scrollWidth - el.clientWidth,
    };
  });
}

/** A touch drag on an element, as pointer events (vertical by `dy`, or sideways by `dx`). */
async function drag(page: Page, target: Locator, dy: number, dx = 0): Promise<void> {
  await target.evaluate(
    (el, [dy, dx]) => {
      const r = el.getBoundingClientRect();
      const x0 = r.left + r.width / 2;
      const y0 = r.top + r.height / 2;
      const at = (type: string, x: number, y: number) =>
        new PointerEvent(type, {
          pointerType: "touch",
          isPrimary: true,
          pointerId: 9,
          button: 0,
          buttons: type === "pointerup" ? 0 : 1,
          clientX: x,
          clientY: y,
          bubbles: true,
        } as PointerEventInit);
      el.dispatchEvent(at("pointerdown", x0, y0));
      for (let i = 1; i <= 5; i++) {
        el.dispatchEvent(at("pointermove", x0 + (dx * i) / 5, y0 + (dy * i) / 5));
      }
      el.dispatchEvent(at("pointerup", x0 + dx, y0 + dy));
    },
    [dy, dx] as const,
  );
}

for (const size of SIZES) {
  test.describe(`phone ${size.width}px`, () => {
    test.use({ viewport: size, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });

    test("Your devices: the pairing code comes first and open; Next waits for a choice", async ({
      page,
    }) => {
      await page.goto("/settings?section=devices&demo");
      const code = page.locator("details", { hasText: "Connect with a pairing code" }).first();
      await expect(code).toHaveAttribute("open", "");
      const next = page.getByRole("button", { name: "Next" });
      await expect(next).toBeDisabled();
      const tops = await page.evaluate(() => [
        document.querySelector("details.k-disclosure")!.getBoundingClientRect().top,
        document.querySelector("#sync-h")!.getBoundingClientRect().top,
      ]);
      expect(tops[0]).toBeLessThan(tops[1]!);
      await page.getByRole("radio", { name: /Start syncing from this device/ }).check();
      await expect(next).toBeEnabled();
    });

    test("Add text: the row of sources ends at its last source, with no empty cell after it", async ({
      page,
    }) => {
      // No text recognition and no AI here: Paste, Web link and PDF, a row shorter than the screen.
      await fakeNlp(page);
      await fakeAnki(page);
      await page.goto("/");
      await finishOnboarding(page);
      await page.goto("/import");
      const row = page.getByRole("tablist", { name: "Add text from" });
      await expect(row.getByRole("tab")).toHaveCount(3);
      const ends = await row.evaluate((el) => {
        const tabs = el.querySelectorAll("[role=tab]");
        const last = tabs[tabs.length - 1]!.getBoundingClientRect().right;
        const style = getComputedStyle(el);
        const inner = el.getBoundingClientRect().right - parseFloat(style.borderRightWidth);
        return [Math.round(last), Math.round(inner)];
      });
      expect(ends[1]! - ends[0]!).toBeLessThanOrEqual(1);
    });

    test("Add text: with Photo the row of four sources still ends at its last source", async ({
      page,
    }) => {
      const row = await sourcesRow(page, { ocr: true });
      await expect(row.getByRole("tab")).toHaveCount(4);
      const { last, inner, scroll } = await rowEnds(row);
      expect(scroll).toBe(0);
      expect(inner - last).toBeLessThanOrEqual(1);
    });

    test("Add text: with Photo and AI the row of five sources scrolls on a narrow phone, and stays on the screen", async ({
      page,
    }) => {
      const row = await sourcesRow(page, { ocr: true, ai: true });
      await expect(row.getByRole("tab")).toHaveCount(5);
      expect(await overflowing(page, '[role="tablist"]')).toEqual([]);
      const before = await rowEnds(row);
      // 360 px is too narrow for five; 412 px fits them.
      if (size.width === 360) expect(before.scroll).toBeGreaterThan(0);
      // Scrolled to its end, the last source ends at the row's edge: nothing cut, no empty cell.
      await row.evaluate((el) => el.scrollTo({ left: el.scrollWidth }));
      await row.getByRole("tab", { name: "Write with AI" }).click();
      await expect(row.getByRole("tab", { name: "Write with AI" })).toHaveAttribute(
        "aria-selected",
        "true",
      );
      const after = await rowEnds(row);
      expect(Math.abs(after.inner - after.last)).toBeLessThanOrEqual(1);
    });

    test("Your devices: choosing Username and password does not move the choices", async ({
      page,
    }) => {
      await page.goto("/settings?section=devices&demo");
      const choices = page.getByRole("radiogroup", { name: "Connect with" }).getByRole("radio");
      await expect(choices).toHaveCount(2);
      const places = () =>
        choices.evaluateAll((els) =>
          els.map((el) => [(el as HTMLElement).offsetLeft, (el as HTMLElement).offsetTop]),
        );
      // The chosen label is bold, so wider: on one line it would push the other to a second one.
      for (const width of [360, 375, 390, 412, 430, 440]) {
        await page.setViewportSize({ width, height: size.height });
        await choices.first().click();
        const before = await places();
        await choices.last().click();
        expect(await places(), `at ${width}px`).toEqual(before);
      }
    });

    test("Your devices: no empty band between the intro and the first sync block", async ({
      page,
    }) => {
      await page.goto("/settings?section=devices&demo");
      await expect(page.locator("#sync-h")).toBeVisible();
      const m = await page.evaluate(() => {
        const head = document.querySelector(".settings-panel-head")!.getBoundingClientRect();
        const stack = document.querySelector(".settings-panel-head + *")!;
        const first = stack.querySelector("details, #sync-h")!.getBoundingClientRect();
        return {
          section: stack.getBoundingClientRect().top - head.bottom,
          first: first.top - head.bottom,
        };
      });
      expect(
        m.first,
        `first block ${m.first}px under the intro, section gap ${m.section}px`,
      ).toBeLessThanOrEqual(m.section + 1);
    });

    test("Exam: the voice line under Listening fits the screen", async ({ page }) => {
      await page.goto("/exam?demo");
      const line = page.getByText(
        "No Dutch voice in this browser. Try Chrome or Edge, or the desktop app.",
      );
      await expect(line).toBeVisible({ timeout: 20_000 });
      expect(await overflowing(page, ".exam-part, .exam-part *")).toEqual([]);
    });

    test("Library, the reader bar and the word sheet fit the screen", async ({ page }) => {
      // The scroll reader; book mode is tested in book.e2e.ts.
      await page.addInitScript(() =>
        localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" })),
      );
      // The top bar on a page that has one: Library has none.
      await page.goto("/words?demo");
      await expect(page.locator(".topbar")).toBeVisible();
      expect(await overflowing(page, ".topbar *, .page-header *")).toEqual([]);
      await page.goto("/library?demo");
      await expect(page.getByText("Demo data")).toBeVisible();
      await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
      // The away line and Connect Anki leave 20px under them, against the shared notice's margin
      // (look050.css). Neither shows in the demo, so one is put there.
      expect(
        await page.evaluate(() => {
          const line = document.createElement("div");
          line.className = "k-notice k-noteline";
          document.querySelector(".library")!.append(line);
          const room = getComputedStyle(line).marginBottom;
          line.remove();
          return room;
        }),
      ).toBe("20px");
      // The level and its count stand in the head of Stories for you, inside the screen.
      await expect(page.locator(".stories-level").first()).toBeVisible();
      expect(await overflowing(page, ".k-pagehead *, .stories-head *, .lib-card *")).toEqual([]);
      await shot(page, SHOTS, `read-${size.width}`);

      await page.getByRole("link", { name: "Een dag in Utrecht" }).first().click();
      await expect(page).toHaveURL(/\/read\//);
      await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
      expect(await overflowing(page, ".rbar button, .rbar [role=tab], .rbar span")).toEqual([]);
      await shot(page, SHOTS, `reader-${size.width}`);

      await page.locator(".k-reader .k-tok", { hasText: /^bel$/ }).first().click();
      const sheet = page.locator(CARD);
      await expect(sheet).toContainText("bel");
      await page.waitForTimeout(400);
      expect(
        await overflowing(
          page,
          ".k-sheet, .k-sheet .k-wc-head *, .k-sheet .k-card-cell:not(.k-card-held) button",
        ),
      ).toEqual([]);
      await shot(page, SHOTS, `word-${size.width}`);
    });

    test("a new learner: the welcome, the story in the reader, the word sheet", async ({
      page,
    }) => {
      test.setTimeout(120_000);
      await fakeNlp(page);
      await fakeAnki(page);
      await page.goto("/");
      // The first start sets up the database in the browser first: allow for it.
      await expect(page.getByRole("heading", { name: "Do you use Anki?" })).toBeVisible({
        timeout: 40_000,
      });
      await page.getByRole("button", { name: "No" }).click();
      await expect(
        page.getByRole("heading", { name: "You start with the 500 most common words" }),
      ).toBeVisible();
      expect(await overflowing(page, ".ob-card *")).toEqual([]);
      await shot(page, SHOTS, `welcome-words-${size.width}`);
      await page.getByRole("button", { name: "Next" }).click();
      // The first story comes first; a lesson and Check your level from there.
      await expect(page.getByRole("heading", { name: "Your first story is ready" })).toBeVisible({
        timeout: 60_000,
      });
      expect(await overflowing(page, ".ob-card *")).toEqual([]);
      await shot(page, SHOTS, `welcome-first-${size.width}`);
      await page.getByRole("button", { name: "Try a lesson" }).click();
      await expect(page.getByRole("heading", { name: "Try a lesson" })).toBeVisible();
      await expect(page.locator(".ex-choices")).toBeVisible();
      // The exercise slides in: measure once it has arrived.
      await page
        .locator(".ob-card")
        .evaluate((el) =>
          Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished.catch(() => {}))),
        );
      expect(await overflowing(page, ".ob-card *")).toEqual([]);
      await shot(page, SHOTS, `welcome-practice-${size.width}`);
      await page.getByRole("button", { name: "Back to your story" }).click();
      await expect(page.getByRole("heading", { name: "Your first story is ready" })).toBeVisible();
      await page.getByRole("button", { name: "Check your level" }).click();
      await expect(page.getByRole("heading", { name: "Check your level" })).toBeVisible();
      expect(await overflowing(page, ".ob-card *")).toEqual([]);
      await shot(page, SHOTS, `welcome-level-${size.width}`);
      for (let i = 0; i < 20; i++)
        await page.getByRole("button", { name: i % 3 === 0 ? "Not yet" : "I know it" }).click();
      await expect(page.getByRole("heading", { name: /^You know about/ })).toBeVisible();
      expect(await overflowing(page, ".ob-card *")).toEqual([]);
      await shot(page, SHOTS, `welcome-ready-${size.width}`);
      await page.getByRole("button", { name: "Start reading" }).click();
      // The words go in first (about 5,000, a few seconds on a slow phone), then the story
      // opens and the walkthrough starts in it: its first word, the help, then Read.
      await expect(page.getByRole("dialog", { name: /^Tap (a word|“kerk”)$/ })).toBeVisible({
        timeout: 60_000,
      });
      await shot(page, SHOTS, `tour-${size.width}`);
      // Taps outside the bubble stay with the walkthrough: the reader's Reading controls (book
      // mode has no tab bar) don't take the story away.
      const back = page.getByRole("button", { name: "Reading controls" });
      const tab = await back.boundingBox();
      await page.touchscreen.tap(tab!.x + tab!.width / 2, tab!.y + tab!.height / 2);
      await expect(page.getByRole("dialog", { name: /^Tap (a word|“kerk”)$/ })).toBeVisible();
      await expect(page).toHaveURL(/[/]read[/]/);
      await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
      await shot(page, SHOTS, `tour-word-${size.width}`);
      await page.getByRole("button", { name: "Skip the tour" }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      expect(await overflowing(page, ".rbar button, .rbar [role=tab], .rbar span")).toEqual([]);
      await shot(page, SHOTS, `reader-native-${size.width}`);

      // The mode is one button on a phone, with the four modes in a menu.
      // The story opens in Read. A pass that is done again after the controls hid may find Gloss.
      let first = true;
      await withControls(page, async () => {
        const mode = page.getByRole("button", {
          name: first ? /^Reading mode: Read/ : /^Reading mode:/,
        });
        first = false;
        await mode.click({ timeout: 2000 });
        await page.getByRole("radio", { name: /^Gloss/ }).click({ timeout: 2000 });
        await expect(page.getByRole("button", { name: /^Reading mode: Gloss/ })).toBeVisible({
          timeout: 2000,
        });
      });

      // The word sheet opens at a peek, the handle shows everything, a tap outside closes it.
      await page.locator(".k-reader .k-tok").nth(1).click();
      const sheet = page.locator(CARD);
      await expect(sheet).toHaveAttribute("data-size", "peek");
      await page.waitForTimeout(400);
      expect(
        await overflowing(
          page,
          ".k-sheet, .k-sheet .k-wc-head *, .k-sheet .k-card-cell:not(.k-card-held) button",
        ),
      ).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        size.width,
      );
      await shot(page, SHOTS, `sheet-peek-${size.width}`);
      // A quiet "Word details" under the example opens the whole entry; the close button stays in
      // the same corner.
      await sheet.getByRole("button", { name: "Word details" }).click();
      await expect(sheet).toHaveAttribute("data-size", "full");
      await expect(sheet.getByRole("button", { name: "Close" })).toBeVisible();
      await expect(sheet.getByRole("button", { name: "Word details" })).toBeHidden();
      await page.waitForTimeout(400);
      await shot(page, SHOTS, `sheet-full-${size.width}`);
      await page.getByRole("button", { name: "Show less" }).click();
      // A tap on plain text above the peek closes the sheet.
      await page.locator(".book-vp").click({ position: { x: 3, y: 3 } });
      await expect(sheet).toHaveCount(0);
    });

    test("a long word on the card: the speaker and the close button stay off the forms", async ({
      page,
    }) => {
      // From feedback: "burgemeester" pushed its speaker onto "plural", and the close button sat on
      // "burgemeesters".
      await fakeNlp(page);
      await fakeAnki(page);
      await page.goto("/");
      await finishOnboarding(page);
      await page.goto("/library");
      await page
        .getByRole("region", { name: /^A1/ })
        .getByRole("button", { name: "De koe op de toren" })
        .click();
      const word = page.locator(".k-reader .k-tok", { hasText: /^burgemeester$/ }).first();
      // In book mode the word may sit on another screen: focus brings that screen.
      await word.focus();
      await word.click();
      const sheet = page.locator(CARD);
      await sheet.getByRole("button", { name: "Word details" }).click();
      const forms = sheet.locator(".card-forms");
      await expect(forms).toBeVisible();
      await page.waitForTimeout(400);
      const clashes = await sheet.evaluate((el) => {
        const formsBox = el.querySelector(".card-forms")!.getBoundingClientRect();
        const others = [
          ...el.querySelectorAll<HTMLElement>(".k-wc-pane:not([inert]) .k-wc-head button"),
          el.querySelector<HTMLElement>('[aria-label="Close"]')!,
        ];
        return others
          .map((o) => [o.getAttribute("aria-label") ?? "", o.getBoundingClientRect()] as const)
          .filter(
            ([, r]) =>
              r.width > 0 &&
              r.left < formsBox.right &&
              formsBox.left < r.right &&
              r.top < formsBox.bottom &&
              formsBox.top < r.bottom,
          )
          .map(([name]) => name);
      });
      expect(clashes).toEqual([]);
    });

    test("a word with many meanings never makes Words wider than the phone", async ({ page }) => {
      // From feedback: in Learning, a long list of translations widened the whole screen.
      await page.goto("/?demo");
      await expect(page.getByText("Demo data")).toBeVisible();
      await page.goto("/words/all?state=learning&layout=list");
      const gloss = page
        .locator(".words-table td.words-gloss, .words-table td:nth-child(3)")
        .first();
      await expect(gloss).toBeVisible();
      await gloss.evaluate((td) => {
        td.textContent =
          "to look up; to be surprised, to be taken aback; to look up to someone; " +
          "verwonderingsuitdrukkingsmogelijkheden";
      });
      await page.waitForTimeout(200);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        size.width,
      );
      // The phone shows the word and its meaning; the other columns are hidden.
      const lastCell = page.locator(".words-table tbody tr").first().locator("td:visible").last();
      const box = (await lastCell.boundingBox())!;
      expect(box.x + box.width).toBeLessThanOrEqual(size.width + 1);
    });

    test("Words and Practice are tabs: the day's cards and your level; today's lesson", async ({
      page,
    }) => {
      await page.goto("/?demo");
      await expect(page.getByText("Demo data")).toBeVisible();
      const nav = page.getByRole("navigation", { name: "Main" });
      await nav.getByRole("link", { name: /^Words/ }).click();
      // The day's cards and the level ring only; the lists stay on the computer.
      await expect(page.locator(".due-today")).toBeVisible();
      const ring = page.getByRole("link", { name: /^Your level/ });
      await expect(ring).toBeVisible();
      await expect(ring).toContainText(/\d+ met while reading/);
      await expect(page.getByRole("heading", { name: "Your words" })).toHaveCount(0);
      await expect(page.getByRole("radio", { name: /^(Learning|Known)/ })).toHaveCount(0);
      await expect(page.getByRole("link", { name: "All words →" })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        size.width,
      );
      await shot(page, SHOTS, `words-home-${size.width}`);
      await nav.getByRole("link", { name: /^Practice/ }).click();
      await expect(page.getByRole("heading", { level: 1, name: "Practice" })).toBeVisible();
      // Today's lesson has its card here with Vuurtoren's own cards, as `?day=` has them.
      await page.goto("/practice?demo&day=normal");
      await expect(page.getByRole("link", { name: /to practice today.*Open Today/ })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        size.width,
      );
      await shot(page, SHOTS, `practice-home-${size.width}`);
    });

    test("insets that change after the start move the page and More with the bar", async ({
      page,
    }) => {
      await page.addInitScript(() => {
        (window as { VuurtorenInsets?: { get(): string } }).VuurtorenInsets = {
          get: () => '{"top":32,"right":0,"bottom":0,"left":0}',
        };
      });
      await page.goto("/library?demo");
      const bar = page.getByRole("navigation", { name: "Main" });
      await expect(bar).toBeVisible();
      await page.evaluate(() =>
        (window as unknown as { __vuurtorenInsets(i: object): void }).__vuurtorenInsets({
          bottom: 48,
        }),
      );
      await page.getByRole("button", { name: "More" }).click();
      const sheet = page.getByRole("dialog", { name: "More" });
      // How far More reaches into the bar, in px.
      await expect
        .poll(async () => {
          const [s, b] = [await sheet.boundingBox(), await bar.boundingBox()];
          return Math.max(0, Math.round(s!.y + s!.height - b!.y));
        })
        .toBe(0);
      const room = await page.locator(".main").evaluate((el) => getComputedStyle(el).paddingBottom);
      expect(parseFloat(room)).toBeCloseTo((await bar.boundingBox())!.height, 0);
    });

    test("with More open only More is lit", async ({ page }) => {
      await page.goto("/library?demo");
      const bar = page.getByRole("navigation", { name: "Main" });
      await bar.getByRole("button", { name: "More" }).click();
      await expect(page.getByRole("dialog", { name: "More" })).toBeVisible();
      const look = (name: string) =>
        bar.locator(".nav-link", { hasText: name }).evaluate((el) => {
          const own = getComputedStyle(el);
          const pill = getComputedStyle(el.querySelector(".nav-icon")!, "::before");
          return { color: own.color, weight: own.fontWeight, pill: pill.opacity };
        });
      await expect.poll(async () => (await look("More")).pill).toBe("1");
      // Library, the page under the sheet, looks like any other tab.
      await expect.poll(() => look("Library")).toEqual(await look("Words"));
      await bar.getByRole("link", { name: "Library" }).click();
      await expect(page.getByRole("dialog", { name: "More" })).toHaveCount(0);
      await expect.poll(async () => (await look("Library")).pill).toBe("1");
    });

    test("safe areas from the app keep the bars clear of the system bars", async ({ page }) => {
      await page.addInitScript(() => {
        (window as { VuurtorenInsets?: { get(): string } }).VuurtorenInsets = {
          get: () => '{"top":32,"right":0,"bottom":34,"left":0}',
        };
      });
      await page.goto("/?demo");
      await expect(page.getByText("Demo data")).toBeVisible();
      const notices = await page.locator(".main").evaluate((el) => {
        const first = el.firstElementChild as HTMLElement;
        return first.getBoundingClientRect().top;
      });
      expect(notices).toBeGreaterThanOrEqual(32);
      // Five thumb-sized tabs, all of them 8px or more above the gesture handle (34px here).
      const nav = page.getByRole("navigation", { name: "Main" });
      const tabs = nav.locator(".nav-link:visible");
      await expect(tabs).toHaveCount(5);
      for (const box of await tabs.evaluateAll((els) =>
        els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect),
      )) {
        expect(box.height).toBeGreaterThanOrEqual(56);
        expect(box.bottom).toBeLessThanOrEqual(size.height - 34 - 8);
      }
      await shot(page, SHOTS, `insets-${size.width}`);
    });

    test("side by side on a bundled story: English under each sentence, pairs, structure", async ({
      page,
    }) => {
      test.setTimeout(120_000);
      await withInsets(page);
      // No language server at all: the story's English and pairs ship with the app.
      const asked: string[] = [];
      await page.route("**/nlp/**", (route) => {
        if (route.request().url().includes("/translate/pairs")) asked.push(route.request().url());
        return route.abort();
      });
      await page.addInitScript(() =>
        localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ english: "always" })),
      );
      await page.goto("/");
      await finishOnboarding(page);
      await page.goto("/library");
      await page
        .getByRole("button", { name: /De koe op de toren/ })
        .first()
        .click();
      await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
      await withControls(page, async () => {
        await page.getByRole("button", { name: /^Reading mode:/ }).click({ timeout: 2000 });
        await page.getByRole("radio", { name: /^Side by side/ }).click({ timeout: 2000 });
      });
      // A phone has no mouse: a parked one would hover whatever word scrolls under it.
      await page.mouse.move(0, 0);

      const row = page.locator(".k-sbs-row").first();
      const nl = row.locator(".k-sbs-nl");
      const en = row.locator(".k-sbs-en");
      await expect(en).toBeVisible();
      await expect(en.locator('[data-side="en"]').first()).toBeVisible();
      // Narrow: the English sits under its Dutch sentence, and nothing sticks out.
      const [a, b] = [(await nl.boundingBox())!, (await en.boundingBox())!];
      expect(b.y).toBeGreaterThanOrEqual(a.y + a.height - 1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        size.width,
      );
      await shot(page, SHOTS, `sbs-${size.width}`);

      // A tap on a Dutch word lights its English partner.
      const word = row.locator('[data-side="nl"][data-pair]').first();
      const pair = await word.getAttribute("data-pair");
      await word.tap();
      await expect(row.locator(`[data-side="en"][data-pair="${pair}"]`).first()).toHaveAttribute(
        "data-active",
        "",
      );
      await page.keyboard.press("Escape");

      // The structure view: colours on every pair and the word-order note, then off again.
      const structure = row.getByRole("button", { name: "Structure" });
      await structure.tap();
      await expect(row.locator("[data-pc]").first()).toBeVisible();
      await shot(page, SHOTS, `sbs-structure-${size.width}`);
      await structure.tap();
      await expect(row.locator("[data-pc]")).toHaveCount(0);
      expect(asked).toEqual([]);
    });

    test("a card in Check your level opens its word again after the sheet is closed", async ({
      page,
    }) => {
      // From feedback: the second tap opened the sheet, and the same tap's click closed it.
      await page.goto("/?demo");
      await expect(page.getByText("Demo data")).toBeVisible();
      await page.goto("/words/all?layout=cards");
      const card = page.getByRole("group", { name: /Swipe right/ });
      const shell = page.locator(".shell");
      for (let i = 0; i < 2; i++) {
        await card.tap();
        await expect(shell, `tap ${i + 1}`).toHaveAttribute("data-inspector", "open");
        await page.waitForTimeout(300);
        await expect(shell, `tap ${i + 1}, a moment later`).toHaveAttribute(
          "data-inspector",
          "open",
        );
        await page.getByRole("button", { name: "Close the word panel (Esc)" }).tap();
        await expect(shell).toHaveAttribute("data-inspector", "closed");
      }
    });

    test("a card in Check your level opens its word when a finger moves 16 to 24 px", async ({
      page,
    }) => {
      // Past the finger's 16 px the card is taken, so no click of its own comes; within 24 px
      // of the start it is still a tap, and the sheet stays open after it.
      await page.goto("/?demo");
      await expect(page.getByText("Demo data")).toBeVisible();
      await page.goto("/words/all?layout=cards");
      const card = page.getByRole("group", { name: /Swipe right/ });
      await expect(card.locator(".word-stack-meaning")).not.toBeEmpty();
      const word = await card.locator("h2").textContent();
      const shell = page.locator(".shell");
      const box = (await card.boundingBox())!;
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      await swipe(page, [x, y], [x + 20, y], { steps: 4 });
      await expect(shell).toHaveAttribute("data-inspector", "open");
      await page.waitForTimeout(300);
      await expect(shell, "a moment later").toHaveAttribute("data-inspector", "open");
      // Nothing was answered.
      await expect(page.getByRole("status").filter({ hasText: /Marked|Kept/ })).toHaveCount(0);
      await expect(card.locator("h2")).toHaveText(word!);
    });

    test("a row of the word list opens its word again after the sheet is closed", async ({
      page,
    }) => {
      await page.goto("/?demo");
      await expect(page.getByText("Demo data")).toBeVisible();
      await page.goto("/words/all?layout=search");
      const row = page
        .locator(".words-table tbody tr:not(.words-group)")
        .first()
        .locator("td:visible")
        .last();
      const shell = page.locator(".shell");
      for (let i = 0; i < 2; i++) {
        await row.tap();
        await expect(shell, `tap ${i + 1}`).toHaveAttribute("data-inspector", "open");
        await page.waitForTimeout(300);
        await expect(shell, `tap ${i + 1}, a moment later`).toHaveAttribute(
          "data-inspector",
          "open",
        );
        await page.getByRole("button", { name: "Close the word panel (Esc)" }).tap();
        await expect(shell).toHaveAttribute("data-inspector", "closed");
      }
    });

    test("Check your level as cards: swipe right for I know it, Undo, swipe left to keep learning", async ({
      page,
    }) => {
      await withInsets(page);
      await page.goto("/?demo");
      await expect(page.getByText("Demo data")).toBeVisible();
      await page
        .getByRole("navigation", { name: "Main" })
        .getByRole("link", { name: /^Words/ })
        .click();
      await page.getByRole("link", { name: /Your level/ }).click();
      const card = page.getByRole("group", { name: /Swipe right/ });
      await expect(card).toBeVisible();
      await expect(card.locator(".word-stack-meaning")).not.toBeEmpty();
      // The chips scroll sideways in their row; nothing else sticks out.
      expect(
        await overflowing(page, ".word-stack-card, .word-stack-actions *, .word-stack-chips"),
      ).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        size.width,
      );
      await shot(page, SHOTS, `words-stack-${size.width}`);
      // The two buttons sit above the tab bar without scrolling.
      const knownBox = (await page.getByRole("button", { name: "I know it" }).boundingBox())!;
      expect(knownBox.y + knownBox.height).toBeLessThanOrEqual(size.height - 34 - 64);
      const word = () => card.locator("h2").textContent();
      const first = await word();
      // Let the page transition end: during it the page itself takes every touch.
      await page.waitForTimeout(600);
      const box = (await card.boundingBox())!;
      // Under the word, clear of the play button, which takes no swipe.
      const y = box.y + box.height * 0.8;
      const [left, right] = [box.x + box.width * 0.25, box.x + box.width * 0.85];

      await swipe(page, [left, y], [right, y + 6]);
      await expect(page.getByRole("status").filter({ hasText: "Marked as known" })).toBeVisible();
      await expect.poll(word).not.toBe(first);
      // The Undo toast sits above the tab bar, and Undo brings the word back.
      const undo = page.getByRole("button", { name: "Undo" });
      expect((await undo.boundingBox())!.y).toBeLessThan(size.height - 34 - 64);
      await undo.click();
      await expect.poll(word).toBe(first);

      await swipe(page, [right, y], [left, y]);
      await expect(page.getByRole("status").filter({ hasText: "Kept for learning" })).toBeVisible();
      await expect.poll(word).not.toBe(first);
      // A short slow drag springs back: still the same card. Without the pause each step comes
      // a few ms after the last, which is a flick (FLICK_SPEED) and an answer.
      const second = await word();
      await swipe(page, [box.x + box.width / 2, y], [box.x + box.width / 2 + 40, y], {
        pause: 40,
      });
      // Sprung back: the card is in place and its transition has ended.
      await expect
        .poll(() =>
          card.evaluate((el) => el.style.transform === "" && el.getAnimations().length === 0),
        )
        .toBe(true);
      expect(await word()).toBe(second);
    });

    test("the level ring opens Check your level on its level, its chip in view", async ({
      page,
    }) => {
      await page.goto("/?demo");
      await expect(page.getByText("Demo data")).toBeVisible();
      await page
        .getByRole("navigation", { name: "Main" })
        .getByRole("link", { name: /^Words/ })
        .click();
      await page.getByRole("link", { name: /^Your level/ }).click();
      const chips = page.getByRole("radiogroup", { name: "Which words" });
      const level = chips.locator('[aria-checked="true"]');
      await expect(level).toHaveText(/^(A1|A2|B1|B2) [\d,]+ to [\d,]+$/);
      // Met while reading has words, and the other sets stay as chips.
      for (const other of ["Met while reading", "Learning", "New"])
        await expect(chips.getByRole("radio", { name: other })).toHaveAttribute(
          "aria-checked",
          "false",
        );
      await expect(
        chips.getByRole("radio", { name: /^(A1|A2|B1|B2) [\d,]+ to /, checked: false }),
      ).not.toHaveCount(0);
      // Read once, from the line's screen-reader text; the rolling digits never match it.
      await expect(page.getByText(/^[\d,]+ words? to go$/)).toHaveCount(1);
      // The chosen chip is inside its row, not cut off at the right edge.
      await expect
        .poll(async () => {
          const row = (await chips.boundingBox())!;
          const chip = (await level.boundingBox())!;
          return chip.x >= row.x - 1 && chip.x + chip.width <= row.x + row.width + 1;
        })
        .toBe(true);
      // Cards only on the phone: no Cards/List switch.
      await expect(page.getByRole("group", { name: "Show your words as" })).toHaveCount(0);
      await page.goto("/words/all?layout=list");
      await expect(page.getByRole("group", { name: /Swipe right/ })).toBeVisible();
      await expect(page.locator(".words-table")).toHaveCount(0);
      // Find a word still opens the list with its search.
      await page.getByRole("button", { name: "Find a word" }).click();
      await expect(page.getByLabel("Search")).toBeFocused();
    });

    test("with Vuurtoren's own cards, Words is Today's cards and the ring", async ({ page }) => {
      await fakeNlp(page);
      await fakeAnki(page);
      await page.goto("/");
      await finishOnboarding(page);
      // Onboarding ends in the reader, which has no tab bar.
      await page.goto("/words");
      await expect(page.locator(".due-today").getByRole("link", { name: "Start" })).toBeVisible();
      await expect(page.getByRole("link", { name: /^Your level/ })).toBeVisible();
      await expect(page.getByRole("link", { name: "All words →" })).toHaveCount(0);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        size.width,
      );
      await shot(page, SHOTS, `words-home-native-${size.width}`);
      await page.getByRole("link", { name: /^Your level/ }).click();
      await expect(page.getByText(/^\d+ words? left in A1 · 1–500$/)).toBeVisible();
      await expect(page.getByRole("radio", { name: "A1 · 1–500", checked: true })).toBeInViewport({
        ratio: 1,
      });
      await shot(page, SHOTS, `words-level-native-${size.width}`);
    });

    test("the word sheet opens as a peek with the sentence, above the gesture line", async ({
      page,
    }) => {
      await withInsets(page);
      await page.goto("/library?demo");
      await page.getByRole("link", { name: "Een dag in Utrecht" }).first().click();
      await page.locator(".k-reader .k-tok", { hasText: /^bel$/ }).first().click();
      const sheet = page.locator(CARD);
      await expect(sheet).toHaveAttribute("data-size", "peek");
      await page.waitForTimeout(500);
      const seen = await sheet.evaluate((el) => el.getBoundingClientRect().top);
      // Under half the screen: the word, its meaning, the sentence with its translation, buttons.
      expect(size.height - seen).toBeLessThanOrEqual(size.height * 0.5);
      expect(size.height - seen).toBeGreaterThanOrEqual(size.height * 0.2);
      // The two main buttons, fully above the 34px gesture line; the details wait below.
      const known = sheet.getByRole("button", { name: "I know it" });
      const box = await known.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.y + box!.height).toBeLessThanOrEqual(size.height - 34);
      expect(box!.y).toBeGreaterThan(seen);
      // The sentence shows at once; the Word and Sentence tabs come when the sheet is pulled up.
      await expect(sheet.locator(".k-wc-sentence")).toBeInViewport();
      await expect(sheet.locator(".k-wc-tabs")).toBeHidden();
      await shot(page, SHOTS, `sheet-small-peek-${size.width}`);

      // A drag up shows the details; a drag down goes back, and once more closes it.
      const grip = sheet.locator(".k-sheet-strip");
      await drag(page, grip, -160);
      await expect(sheet).toHaveAttribute("data-size", "full");
      await expect(sheet.getByRole("tab", { name: "Sentence" })).toBeInViewport();
      await drag(page, grip, 160);
      await expect(sheet).toHaveAttribute("data-size", "peek");
      await drag(page, grip, 160);
      await expect(sheet).toHaveCount(0);
    });

    test("text fields are 16px or more, so Safari on an iPhone doesn't zoom in", async ({
      page,
    }) => {
      const small = () =>
        page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>("input, textarea, select")]
            .filter((el) => {
              const type = (el as HTMLInputElement).type;
              if (["checkbox", "radio", "range", "hidden", "file"].includes(type)) return false;
              const r = el.getBoundingClientRect();
              return r.width > 0 && r.height > 0;
            })
            .map((el) => ({
              name: el.getAttribute("aria-label") ?? el.getAttribute("placeholder") ?? el.id,
              px: parseFloat(getComputedStyle(el).fontSize),
            }))
            .filter((f) => f.px < 16),
        );
      await page.goto("/import?demo");
      await expect(page.getByLabel("Dutch text", { exact: true })).toBeVisible();
      expect(await small()).toEqual([]);
      await page.goto("/settings?demo");
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(await small()).toEqual([]);
    });

    test("controls used often have finger-sized targets (44px, menu rows 48px)", async ({
      page,
    }) => {
      /** Visible matches smaller than `min` in either direction, with their sizes. */
      const small = (selector: string, min: number, which: "both" | "height" = "both") =>
        page.evaluate(
          ([sel, min, which]) => {
            const out: string[] = [];
            for (const el of document.querySelectorAll<HTMLElement>(sel)) {
              const b = el.getBoundingClientRect();
              if (b.width === 0 || b.height === 0) continue;
              // A small control can take taps around it: an absolute ::before centered on it,
              // larger than it is (the cover's "…"). Count that area, as a finger does.
              const pre = getComputedStyle(el, "::before");
              // One that is off its center counts for nothing: its far side would be out of reach.
              const mid = (at: string, size: string, full: number, shift: number) =>
                Math.abs(parseFloat(at) + shift + parseFloat(size) / 2 - full / 2) <= 1.5;
              const t = new DOMMatrix(pre.transform === "none" ? "" : pre.transform);
              const hit =
                pre.content !== "none" &&
                pre.position === "absolute" &&
                mid(pre.left, pre.width, el.clientWidth, t.e) &&
                mid(pre.top, pre.height, el.clientHeight, t.f);
              const r = {
                width: Math.max(b.width, hit ? parseFloat(pre.width) || 0 : 0),
                height: Math.max(b.height, hit ? parseFloat(pre.height) || 0 : 0),
              };
              if (r.height < min - 0.5 || (which === "both" && r.width < min - 0.5)) {
                const name = el.getAttribute("aria-label") ?? el.textContent?.trim() ?? "";
                out.push(`${name.slice(0, 30)} ${Math.round(r.width)}×${Math.round(r.height)}`);
              }
            }
            return out;
          },
          [selector, min, which] as const,
        );
      await page.goto("/library?demo");
      // Your texts: the "…" of each cover.
      await expect(page.locator(".lib-menu-btn").first()).toBeVisible();
      expect(await small(".lib-menu-btn", 44)).toEqual([]);
      await page.getByRole("link", { name: "Een dag in Utrecht" }).first().click();
      await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
      // The reader bar's buttons.
      await withControls(page, async () => {
        expect(await small(".rbar button", 44, "height")).toEqual([]);
        expect(await small(".rbar .rbar-btn", 44)).toEqual([]);
        // The reader's menu rows.
        await page.getByRole("button", { name: "More reading options" }).click({ timeout: 2000 });
      });
      // The menu scales in: measure once it has.
      await page.waitForTimeout(400);
      expect(await small(".rmenu-item", 48, "height")).toEqual([]);
      await page.keyboard.press("Escape");
      // The word sheet's close button.
      await page.locator(".k-reader .k-tok", { hasText: /^bel$/ }).first().click();
      await expect(page.locator(CARD)).toBeVisible();
      await page.waitForTimeout(500);
      // The handle and Close.
      await expect(page.locator(".k-sheet .k-sheet-strip button").first()).toBeVisible();
      expect(await small(".k-sheet .k-sheet-strip button", 44)).toEqual([]);
    });

    test("phone type: 16px text, 14px supporting lines, nothing wider than the screen", async ({
      page,
    }) => {
      await page.goto("/library?demo");
      await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible();
      const fontOf = (sel: string) =>
        page
          .locator(sel)
          .first()
          .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      expect(await fontOf("body")).toBe(16);
      // The one exception: the line under a cover is 13px, as in the mock.
      expect(await fontOf(".lib-item-meta")).toBe(13);
      for (const path of [
        "/",
        "/settings?section=reading",
        "/words",
        "/exam",
        "/grammar",
        "/progress",
      ]) {
        await page.goto(path);
        await page.waitForTimeout(300);
        if (path.startsWith("/settings")) expect(await fontOf(".k-hint")).toBe(14);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
          size.width,
        );
        // The main panel too: Progress panned inside it while the page itself fit.
        expect(
          await page.evaluate(() => {
            const m = document.querySelector("main");
            return m ? m.scrollWidth - m.clientWidth : 0;
          }),
        ).toBeLessThanOrEqual(0);
        // Shelves scroll sideways on purpose; headings, hints and fields must not.
        expect(await overflowing(page, ".content h1, .content .k-hint, .content label")).toEqual(
          [],
        );
      }
    });

    test("book mode keeps a way back and the title in one quiet row", async ({ page }) => {
      await openDemoStory(page);
      await expect(page.locator(".book .k-reader .k-tok").first()).toBeVisible();
      await expect(page.locator("html")).toHaveAttribute("data-book-bare", "");
      const row = page.locator(".book-margin");
      const back = row.getByRole("link", { name: /Library/ });
      const title = row.locator(".book-margin-title");
      await expect(back).toBeVisible();
      await expect(back).toHaveText(/Library/);
      await expect(title).toBeVisible();
      // The page count's small grey type.
      const type = (loc: Locator) =>
        loc.evaluate((el) => {
          const c = getComputedStyle(el);
          return [c.fontSize, c.color];
        });
      expect(await type(back)).toEqual(await type(page.locator(".book-left")));
      expect(await type(title)).toEqual(await type(page.locator(".book-left")));
      // The mode switch and Aa stay behind the dots.
      await expect(page.locator(".rbar-modes")).toBeHidden();
      await expect(page.getByRole("button", { name: "Reading settings" })).toBeHidden();
      // A long title stays on one line and inside the screen.
      await title.evaluate((el) => {
        el.textContent =
          "Een heel lange titel van een verhaal dat nooit op een telefoon past ".repeat(3);
      });
      expect(await overflowing(page, ".book-margin, .book-margin *")).toEqual([]);
      const lines = await title.evaluate((el) => el.getBoundingClientRect().height);
      const line = await title.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight));
      expect(line).toBe(32);
      expect(lines, "one line").toBeLessThan(line * 1.5);
      await shot(page, SHOTS, `book-row-${size.width}`);
      // A phone has no focus mode: F leaves the row as it is.
      await page.keyboard.press("f");
      await expect(page.locator(".reader-page")).not.toHaveAttribute("data-focus", "");
      await expect(back).toBeVisible();
      await expect(title).toBeVisible();
    });
  });
}

test.describe("phone landscape 844x390", () => {
  test.use({
    viewport: { width: 844, height: 390 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
  });

  test("book mode keeps the way back and the title in the row", async ({ page }) => {
    await openDemoStory(page);
    await expect(page.locator(".book .k-reader .k-tok").first()).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("data-book-bare", "");
    const row = page.locator(".book-margin");
    await expect(row.getByRole("link", { name: /Library/ })).toBeVisible();
    await expect(row.locator(".book-margin-title")).toBeVisible();
    expect(await overflowing(page, ".book-margin, .book-margin *")).toEqual([]);
  });
});

test.describe("computer width", () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test("Your devices: Set up sync keeps its hairline above the heading", async ({ page }) => {
    await page.goto("/settings?section=devices&demo");
    const h = page.locator("#sync-h");
    await expect(h).toBeVisible();
    expect(await h.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe("1px");
  });
});

test.describe("a new word in a lesson at 412px", () => {
  test.use({ viewport: SIZES[1], hasTouch: true, isMobile: true });

  /** Nothing lies on top of the button: its corners and middle are its own. */
  const uncovered = (button: Locator) =>
    button.evaluate((el) => {
      const r = el.getBoundingClientRect();
      return [
        [r.left + 3, r.top + 3],
        [r.right - 3, r.top + 3],
        [r.left + r.width / 2, r.top + r.height / 2],
        [r.left + 3, r.bottom - 3],
        [r.right - 3, r.bottom - 3],
      ].every(([x, y]) => el.contains(document.elementFromPoint(x!, y!)));
    });

  test("I know it, Undo, I know it, Continue, twice in a row", async ({ page }) => {
    test.setTimeout(120_000);
    await fakeNlp(page);
    await fakeAnki(page);
    await page.goto("/");
    await finishOnboarding(page);
    // Three words studied in the story: two to mark, and one that keeps the lesson going.
    const panel = page.locator('.k-sheet[data-live="page"]');
    for (const studied of [/^straat$/, /^kat$/, /^deur$/]) {
      await page.locator(".k-reader .k-tok", { hasText: studied }).first().click();
      await panel.getByRole("button", { name: /^Learn( “|$)/ }).click();
      await panel.getByRole("button", { name: "Close", exact: true }).click();
      await expect(panel).toHaveCount(0);
    }
    // The three words are in the day's lesson.
    await page.goto("/");
    await page.getByRole("link", { name: "Start lesson" }).click();
    const know = page.getByRole("button", { name: "I know it" });
    const got = page.getByRole("button", { name: /^Got it/ });
    const undo = page.getByRole("button", { name: "Undo" });
    const next = page.getByRole("button", { name: /^Continue/ });
    const word = page.locator(".ex-meet-word");
    const marked = page.getByRole("status").filter({ hasText: "marked just now" });
    const bar = page.getByRole("progressbar", { name: "This lesson" });
    /** "1 of 5": the count and what the bar says. */
    const place = () => bar.getAttribute("aria-valuetext");
    for (const card of ["first", "second"]) {
      await expect(know).toBeVisible();
      // The card slides in, and a new route takes no tap while it fades.
      await expect.poll(() => uncovered(know)).toBe(true);
      expect(await uncovered(got)).toBe(true);
      for (const button of [know, got]) {
        const box = (await button.boundingBox())!;
        expect([Math.round(box.width), Math.round(box.height)]).toEqual([185, 48]);
      }
      const shown = (await word.textContent())!;
      const before = (await place())!;
      await shot(page, SHOTS, `meet-${card}`);
      // The next question takes no tap in the first 300 ms after it came.
      await page.waitForTimeout(300);
      await know.tap();
      await expect(marked).toHaveText("Known, marked just now");
      await expect(next).toBeFocused();
      expect(await uncovered(next)).toBe(true);
      expect(await uncovered(undo)).toBe(true);
      await shot(page, SHOTS, `meet-${card}-known`);
      await undo.tap();
      await expect(got).toBeVisible();
      await expect(know).toBeFocused();
      await know.tap();
      await expect(marked).toBeVisible();
      await expect(word).toHaveText(shown);
      // The marked word is out of the counts at once, and its card stays until Continue.
      const [at, of] = before.split(" of ").map(Number) as [number, number];
      expect(await place()).toBe(`${at} of ${of - 1}`);
      // Continue takes no press in the first 300 ms after the mark.
      await page.waitForTimeout(300);
      await next.tap();
      await expect(word.filter({ hasText: shown })).toHaveCount(0);
      await expect.poll(place).not.toBe(before);
    }
  });
});

test.describe("phone 412px: the reader's bar", () => {
  test.use({ viewport: SIZES[1], hasTouch: true, isMobile: true, deviceScaleFactor: 2 });

  test("after a menu closed by touch the bars go again", async ({ page }) => {
    await openDemoStory(page);
    await withControls(page, async () => {
      await page.getByRole("button", { name: /^Reading mode:/ }).tap({ timeout: 2000 });
      await page.getByRole("radio", { name: /^Gloss/ }).tap({ timeout: 2000 });
    });
    await expect(page.locator(".mode-pop")).toHaveCount(0);
    // 4 s without a touch, and some room for a busy machine.
    await expect(page.locator("html")).toHaveAttribute("data-book-bare", "", { timeout: 8000 });
  });

  test("a tap on the title while a menu is open only closes the menu", async ({ page }) => {
    await openDemoStory(page);
    for (const [button, menu] of [
      [/^Reading settings/, "[role=dialog]"],
      [/^Reading mode:/, ".mode-pop"],
    ] as const) {
      await withControls(page, async () => {
        await page.getByRole("button", { name: button }).tap({ timeout: 2000 });
        await expect(page.locator(menu)).toBeVisible({ timeout: 2000 });
      });
      // Left of where the menus reach.
      const title = (await page.locator(".rbar-title").boundingBox())!;
      await page.touchscreen.tap(title.x + 8, title.y + title.height / 2);
      await expect(page.locator(menu)).toHaveCount(0);
      // A way to Library would have left by now.
      await page.waitForTimeout(600);
      await expect(page).toHaveURL(/\/read\//);
    }
  });
});

test.describe("phone 320px with large text: the reader's bar", () => {
  test.use({ viewport: { width: 320, height: 720 }, hasTouch: true, isMobile: true });

  test("the title has room for a few letters", async ({ page }) => {
    await openDemoStory(page);
    await withControls(page, async () => {
      const width = await page.evaluate(() => {
        // Text at 200%, as a phone's font setting draws it.
        const all = [...document.querySelectorAll<HTMLElement>(".rbar, .rbar *")];
        const px = all.map((el) => parseFloat(getComputedStyle(el).fontSize));
        all.forEach((el, k) => (el.style.fontSize = `${px[k]! * 2}px`));
        return document.querySelector(".rbar-title")!.getBoundingClientRect().width;
      });
      // Three letters of 26 px and the "…".
      expect(width).toBeGreaterThanOrEqual(50);
      expect(await overflowing(page, ".rbar, .rbar button, .rbar a")).toEqual([]);
    });
  });
});

test.describe("a phone on its side, 915 x 412", () => {
  test.use({
    viewport: { width: 915, height: 412 },
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 2,
  });

  const turn = (page: Page, side: boolean) =>
    page.setViewportSize(side ? { width: 915, height: 412 } : { width: 412, height: 915 });
  const sideways = (page: Page) =>
    page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

  test("keeps the tabs and the phone's layout", async ({ page }) => {
    await page.goto("/?demo");
    const bar = page.getByRole("navigation", { name: "Main" });
    for (const [url, tab] of [
      ["/", "Today"],
      ["/library", "Library"],
      ["/words", "Words"],
      ["/practice", "Practice"],
    ] as const) {
      await page.goto(url);
      await expect(page.locator("#content h1").first()).toBeVisible();
      await expect(bar.locator(".nav-link")).toHaveCount(5);
      await expect(bar.getByRole("link", { name: tab })).toHaveAttribute("aria-current", "page");
      const b = (await bar.boundingBox())!;
      expect(b).toMatchObject({ x: 0, width: 915 });
      expect(b.y + b.height).toBeCloseTo(412, 0);
      for (const link of await bar.locator(".nav-link").all())
        expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(56);
      expect(await sideways(page)).toBe(0);
      // The page's own edge and title, as on the upright phone.
      expect((await page.locator("#content h1").first().boundingBox())!.x).toBeCloseTo(16, 0);
      await expect(page.locator("#content h1").first()).toHaveCSS("font-size", "34px");
    }
  });

  test("the reader keeps its own layout: one page and no tabs", async ({ page }) => {
    await page.goto("/?demo");
    await page.goto("/read/t-regen");
    await expect(page.locator(".reader-page[data-book]")).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".sidebar")).toBeHidden();
    await expect(page.locator(".book[data-spread]")).toHaveCount(0);
  });

  test("a phone that turns keeps More open", async ({ page }) => {
    await turn(page, false);
    await page.goto("/library?demo");
    await page.getByRole("button", { name: "More" }).click();
    const more = page.getByRole("dialog", { name: "More" });
    await expect(more).toBeVisible();
    for (const side of [true, false]) {
      await turn(page, side);
      await expect(page.getByRole("button", { name: "More" })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      await expect(more).toBeVisible();
      await expect(more.getByRole("link", { name: "Settings" })).toBeInViewport();
    }
  });

  test("a phone that turns keeps the place on the page", async ({ page }) => {
    await turn(page, false);
    await page.goto("/library?demo");
    const title = page.locator("#lib-own-h");
    await expect(title).toBeVisible();
    await title.evaluate((el) => el.scrollIntoView({ block: "start" }));
    await page.waitForTimeout(300);
    for (const side of [true, false]) {
      await turn(page, side);
      await expect(title).toBeInViewport();
    }
  });

  test("a lesson is 640 px wide in the middle, and turning keeps the answer", async ({ page }) => {
    await turn(page, false);
    await page.goto("/practice?words=brug&start=1&demo");
    const field = page.getByRole("textbox", { name: "The missing word" });
    await expect(field).toBeVisible({ timeout: 20_000 });
    await field.fill("bru");
    await turn(page, true);
    await expect(field).toHaveValue("bru");
    await expect(field).toBeFocused();
    const column = (await page.locator(".k-lesson-column").boundingBox())!;
    expect(column.width).toBe(640);
    expect(column.x).toBeCloseTo((915 - 640) / 2, 0);
    await expect(page.locator(".sidebar")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /^Check/ })).toBeInViewport({ ratio: 1 });
  });

  test("a lesson's answers stand two by two, all four in view", async ({ page }) => {
    await page.goto("/practice?words=gracht&start=1&demo");
    const answers = page.locator(".practice-card .ex-choice");
    await expect(answers).toHaveCount(4, { timeout: 20_000 });
    const [a, b, c] = await answers.evaluateAll((els) =>
      els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect),
    );
    expect(b!.y).toBe(a!.y);
    expect(c!.x).toBe(a!.x);
    expect(b!.x - (a!.x + a!.width)).toBeGreaterThanOrEqual(8);
    for (const answer of await answers.all()) await expect(answer).toBeInViewport({ ratio: 1 });
  });

  test("with the keyboard open the sentence, the field and Check are in view", async ({ page }) => {
    await page.goto("/practice?words=brug&start=1&demo");
    const field = page.getByRole("textbox", { name: "The missing word" });
    await expect(field).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(400);
    await field.tap();
    await field.fill("bru");
    // The keyboard of the mock's CP-08b is 196 px high.
    await page.setViewportSize({ width: 915, height: 216 });
    for (const part of [
      page.locator(".ex-prompt").first(),
      field,
      page.getByRole("button", { name: /^Check/ }),
    ]) {
      await expect(part).toBeInViewport({ ratio: 1 });
      await expect
        .poll(() =>
          part.evaluate((el) => {
            const r = el.getBoundingClientRect();
            return [r.top + 2, r.bottom - 2].every((y) =>
              el.contains(document.elementFromPoint(r.x + r.width / 2, y)),
            );
          }),
        )
        .toBe(true);
    }
    await expect(field).toHaveValue("bru");
    await expect(field).toBeFocused();
  });

  // The keyboard of the mock's CP-08b is 196 px high; the lower window is a smaller phone's.
  for (const [width, high, low] of [
    [915, 412, 216],
    [740, 360, 175],
  ] as const) {
    for (const [word, task] of [
      ["brug", ".ex-prompt"],
      ["huis", ".ex-ask"],
    ] as const) {
      test(`keyboard at ${width} x ${low}, ${word}: × is in sight and covers no text`, async ({
        page,
      }) => {
        // Headless Chromium has no voice, and dictation is left out without a Dutch one.
        await page.addInitScript(() => {
          const nl = { lang: "nl-NL", name: "Dutch", default: false, localService: true };
          window.speechSynthesis.getVoices = () => [nl as SpeechSynthesisVoice];
        });
        await page.setViewportSize({ width, height: high });
        await page.goto(`/practice?words=${word}&start=1&demo`);
        const field = page.locator(".practice-card").getByRole("textbox");
        await expect(field).toBeVisible({ timeout: 20_000 });
        await page.waitForTimeout(400);
        await field.tap();
        await page.setViewportSize({ width, height: low });
        const close = page.getByRole("button", { name: "Close the lesson" });
        // The smaller phone has no room for dictation's instruction above what there is to hear.
        const shown = word === "huis" && low < 200 ? ".ex-hear button" : task;
        const check = page.getByRole("button", { name: /^Check/ });
        const parts = [close, page.locator(shown).first(), field, check];
        for (const part of parts) {
          await expect(part).toBeInViewport({ ratio: 1 });
          await expect
            .poll(() =>
              part.evaluate((el) => {
                const r = el.getBoundingClientRect();
                return [r.top + 2, r.bottom - 2].every((y) =>
                  el.contains(document.elementFromPoint(r.x + r.width / 2, y)),
                );
              }),
            )
            .toBe(true);
        }
        // No line of text of the lesson is under ×.
        const covered = await close.evaluate((x) => {
          const b = x.getBoundingClientRect();
          const walk = document.createTreeWalker(x.closest(".k-lesson")!, NodeFilter.SHOW_TEXT);
          const under: string[] = [];
          for (let n = walk.nextNode(); n; n = walk.nextNode()) {
            if (!n.textContent!.trim() || n.parentElement!.closest(".k-sr")) continue;
            const range = document.createRange();
            range.selectNodeContents(n);
            for (const r of range.getClientRects())
              if (r.left < b.right && r.right > b.left && r.top < b.bottom && r.bottom > b.top)
                under.push(n.textContent!);
          }
          return under;
        });
        expect(covered).toEqual([]);
        await close.tap();
        await expect(close).toBeHidden();
      });
    }
  }

  // Every kind of exercise: the whole question is over the bar or scrolls clear of it, and with the
  // keyboard ×, what is asked, the field and Check are in sight. The answers are given to go on.
  for (const [width, high, low] of [
    [915, 412, 216],
    [740, 360, 175],
  ] as const) {
    test(`every kind of exercise at ${width} x ${high}, and with the keyboard`, async ({
      page,
    }) => {
      await page.addInitScript(() => {
        const nl = { lang: "nl-NL", name: "Dutch", default: false, localService: true };
        window.speechSynthesis.getVoices = () => [nl as SpeechSynthesisVoice];
      });
      await page.setViewportSize({ width, height: high });
      await page.goto("/lesson?demo&day=kinds");
      const card = page.locator(".practice-card");
      const foot = page.getByTestId("lesson-foot");
      const field = card.getByRole("textbox");
      const press = (name: string) => card.getByRole("button", { name, exact: true }).click();
      const tiles = async (...words: string[]) => {
        for (const w of words)
          await card.getByRole("group", { name: "Words" }).getByRole("button", { name: w }).click();
        await foot.getByRole("button", { name: /^Check/ }).click();
      };
      const pairs = async () => {
        for (const name of ["het huis", "house", "de tuin", "garden", "de trein", "train"])
          await press(name);
        await foot.getByRole("button", { name: /^Continue/ }).click();
      };
      const typed = (asked: string, text: string) => async () => {
        await expect(field).toBeFocused();
        await field.fill(text);
        await page.setViewportSize({ width, height: low });
        await expect(page.locator("html")).toHaveAttribute("data-screen-keyboard", "");
        for (const part of [
          page.getByRole("button", { name: "Close the lesson" }),
          card.locator(asked).first(),
          field,
          foot.getByRole("button", { name: /^Check/ }),
        ])
          await expect(part).toBeInViewport({ ratio: 1 });
        // Upright and back, with the keyboard up: the answer, the focus and the sight stay.
        await page.setViewportSize({ width: high, height: 520 });
        await page.setViewportSize({ width, height: low });
        await expect(field).toHaveValue(text);
        await expect(field).toBeFocused();
        await expect(field).toBeInViewport({ ratio: 1 });
        await foot.getByRole("button", { name: /^Check/ }).click();
        await page.setViewportSize({ width, height: high });
      };
      const steps: [task: string, answer: (() => Promise<unknown>) | null, goesOn?: true][] = [
        ["A new word", () => foot.getByRole("button", { name: /Got it/ }).click(), true],
        ["Choose the meaning", () => card.getByRole("button", { name: /bridge/ }).click()],
        ["de or het?", () => card.getByRole("button", { name: /^(1 )?de$/ }).click()],
        ["Tap the pairs", pairs, true],
        ["Put the words in order", () => tiles("De", "fiets", "is", "rood")],
        ["Type the missing word", typed(".ex-prompt", "brug")],
        ["Write what you hear", typed(".ex-hear button", "het huis")],
        ["Put what you hear in order", () => tiles("De", "trein", "komt", "zo.")],
        ["Write your own sentence", typed(".ex-prompt", "Mijn reis was lang.")],
        ["Say this sentence", null],
      ];
      for (const [task, answer, goesOn] of steps) {
        await expect(card.locator(".ex-ask")).toHaveText(task);
        await page.waitForTimeout(400);
        await expect(card.locator(".ex-ask")).toBeInViewport({ ratio: 1 });
        const main = foot.locator(".k-btn--primary");
        if ((await main.count()) > 0) await expect(main).toBeInViewport({ ratio: 1 });
        const last = card.locator(".ex-card > :not(form:empty)").last();
        if (width === 740) await last.evaluate((el) => el.scrollIntoView({ block: "nearest" }));
        await expect(last, task).toBeInViewport({ ratio: 0.98 });
        if (!answer) break;
        await answer();
        if (goesOn) continue;
        await expect(page.locator(".k-lesson > .ex-strip")).toBeVisible();
        // The panel takes no press in its first 400 ms.
        await page.waitForTimeout(450);
        await page.locator(".ex-continue").click();
      }
    });
  }

  test("on a low phone on its side the field is not under Check", async ({ page }) => {
    await page.setViewportSize({ width: 740, height: 360 });
    await page.goto("/practice?words=brug&start=1&demo");
    const field = page.getByRole("textbox", { name: "The missing word" });
    await expect(field).toBeVisible({ timeout: 20_000 });
    await expect
      .poll(async () => {
        const f = (await field.boundingBox())!;
        return (await page.getByTestId("lesson-foot").boundingBox())!.y - (f.y + f.height);
      })
      .toBeGreaterThanOrEqual(0);
  });

  test("turning goes to the place as it is, also after the page grew above it", async ({
    page,
  }) => {
    await turn(page, false);
    await page.goto("/library?demo");
    const title = page.locator("#lib-own-h");
    await expect(title).toBeVisible();
    await title.evaluate((el) => el.scrollIntoView({ block: "start" }));
    await page.waitForTimeout(300);
    // Something comes in above and no scroll says so, as in Safari, which has no scroll anchoring.
    await title.evaluate((el) => {
      const content = document.getElementById("content")!;
      content.style.overflowAnchor = "none";
      const more = document.createElement("div");
      more.style.height = "300px";
      el.closest("#content > *")!.prepend(more);
    });
    await page.waitForTimeout(300);
    await turn(page, true);
    await page.waitForTimeout(300);
    const below = await title.evaluate(
      (el) => el.getBoundingClientRect().top - el.closest("#content")!.getBoundingClientRect().top,
    );
    expect(below).toBeGreaterThan(100);
  });
});
