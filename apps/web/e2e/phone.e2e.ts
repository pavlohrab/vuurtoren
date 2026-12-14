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

const SIZES = [
  { width: 360, height: 800 },
  { width: 412, height: 915 },
] as const;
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

/** The insets the Android app reports: a 32px status bar and a 34px gesture line. */
async function withInsets(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as { VuurtorenInsets?: { get(): string } }).VuurtorenInsets = {
      get: () => '{"top":32,"right":0,"bottom":34,"left":0}',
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

/**
 * A real finger swipe (Chromium's touch input over CDP): the browser turns it into touch
 * pointer events, and decides itself whether the page may pan instead (touch-action).
 */
async function swipe(page: Page, from: [number, number], to: [number, number]): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const point = (x: number, y: number) => [{ x, y, id: 1, radiusX: 4, radiusY: 4, force: 1 }];
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: point(...from) });
  for (let i = 1; i <= 6; i++) {
    const x = from[0] + ((to[0] - from[0]) * i) / 6;
    const y = from[1] + ((to[1] - from[1]) * i) / 6;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: point(x, y) });
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

/** Book mode on a phone opens with the reading controls hidden: show them. */
async function showControls(page: Page): Promise<void> {
  const more = page.getByRole("button", { name: "Reading controls" });
  if (await more.isVisible()) await more.click();
  await expect(page.locator("html")).not.toHaveAttribute("data-book-bare", "");
}

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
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

    test("Read: the Continue reading card does not push the page down as it comes", async ({
      page,
    }) => {
      // Where the row under the card stands, from its first frame (a placeholder) on.
      await page.addInitScript(() => {
        const tops: number[] = [];
        (window as { rowTops?: number[] }).rowTops = tops;
        const look = () => {
          const row = document.querySelector(".today-line");
          if (!row) return;
          const top = Math.round(row.getBoundingClientRect().top + window.scrollY);
          if (tops.at(-1) !== top) tops.push(top);
        };
        new MutationObserver(look).observe(document, {
          subtree: true,
          childList: true,
          attributes: true,
        });
      });
      await page.goto("/?demo");
      await expect(page.getByText("Continue reading")).toBeVisible();
      await expect(page.getByRole("group", { name: "Today" })).toBeVisible();
      const tops = await page.evaluate(() => (window as { rowTops?: number[] }).rowTops ?? []);
      expect(tops.length).toBeGreaterThan(0);
      expect(new Set(tops).size, `the row moved: ${tops.join(" → ")}`).toBe(1);
    });

    test("Exam: the voice line under Listening fits the screen", async ({ page }) => {
      await page.goto("/exam?demo");
      const line = page.getByText(
        "No Dutch voice in this browser. Try Chrome or Edge, or the desktop app.",
      );
      await expect(line).toBeVisible({ timeout: 20_000 });
      expect(await overflowing(page, ".exam-part, .exam-part *")).toEqual([]);
    });

    test("Read, the reader bar and the word sheet fit the screen", async ({ page }) => {
      // Page by page (the scroll reader): book mode is one flow, tested in book.e2e.ts.
      await page.addInitScript(() =>
        localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" })),
      );
      await page.goto("/?demo");
      await expect(page.getByText("Demo data")).toBeVisible();
      await expect(page.getByRole("heading", { level: 1, name: "Read" })).toBeVisible();
      // The level's separator has room on both sides ("A1 · Start here").
      await expect(page.locator(".lib-story-sep").first()).toBeVisible();
      expect(await overflowing(page, ".topbar *, .page-header *")).toEqual([]);
      await shot(page, `read-${size.width}`);

      await page.getByRole("link", { name: "Een dag in Utrecht" }).first().click();
      await expect(page).toHaveURL(/\/read\//);
      await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
      expect(await overflowing(page, ".topbar button, .topbar [role=tab], .topbar span")).toEqual(
        [],
      );
      await shot(page, `reader-${size.width}`);

      await page.locator(".k-reader .k-tok", { hasText: /^bel$/ }).first().click();
      const sheet = page.locator(".inspector-panel");
      await expect(sheet).toContainText("bel");
      await page.waitForTimeout(400);
      expect(await overflowing(page, ".inspector-panel, .inspector-panel button")).toEqual([]);
      await shot(page, `word-${size.width}`);

      // A swipe to the left turns on (in book mode the screen, then the page; this demo page is
      // one screen, so the page). A finger moves on the way, so the swipe moves too.
      await page.keyboard.press("Escape");
      const count = page.locator(".reader-pager-count [aria-hidden]");
      const before = await count.textContent();
      await page
        .locator(".book, .reader-turn")
        .first()
        .evaluate((el) => {
          const at = (type: string, x: number, t: number) =>
            new PointerEvent(type, {
              pointerType: "touch",
              isPrimary: true,
              pointerId: 7,
              clientX: x,
              clientY: 300,
              bubbles: true,
              timeStamp: t,
            } as PointerEventInit);
          el.dispatchEvent(at("pointerdown", 300, 0));
          el.dispatchEvent(at("pointermove", 220, 40));
          el.dispatchEvent(at("pointermove", 120, 80));
          el.dispatchEvent(at("pointerup", 80, 100));
        });
      await expect(count).not.toHaveText(before ?? "");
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
      await shot(page, `welcome-words-${size.width}`);
      await page.getByRole("button", { name: "Next" }).click();
      // The first story comes first; a lesson and Check your level from there.
      await expect(page.getByRole("heading", { name: "Your first story is ready" })).toBeVisible({
        timeout: 60_000,
      });
      expect(await overflowing(page, ".ob-card *")).toEqual([]);
      await shot(page, `welcome-first-${size.width}`);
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
      await shot(page, `welcome-practice-${size.width}`);
      await page.getByRole("button", { name: "Back to your story" }).click();
      await expect(page.getByRole("heading", { name: "Your first story is ready" })).toBeVisible();
      await page.getByRole("button", { name: "Check your level" }).click();
      await expect(page.getByRole("heading", { name: "Check your level" })).toBeVisible();
      expect(await overflowing(page, ".ob-card *")).toEqual([]);
      await shot(page, `welcome-level-${size.width}`);
      for (let i = 0; i < 20; i++)
        await page.getByRole("button", { name: i % 3 === 0 ? "Not yet" : "I know it" }).click();
      await expect(page.getByRole("heading", { name: /^You know about/ })).toBeVisible();
      expect(await overflowing(page, ".ob-card *")).toEqual([]);
      await shot(page, `welcome-ready-${size.width}`);
      await page.getByRole("button", { name: "Start reading" }).click();
      // The words go in first (about 5,000, a few seconds on a slow phone), then the story
      // opens and the walkthrough starts in it: its first word, the help, then Read.
      await expect(page.getByRole("dialog", { name: /^Tap (a word|“kerk”)$/ })).toBeVisible({
        timeout: 60_000,
      });
      await shot(page, `tour-${size.width}`);
      // Taps outside the bubble stay with the walkthrough: the reader's Reading controls (book
      // mode has no tab bar) don't take the story away.
      const back = page.getByRole("button", { name: "Reading controls" });
      const tab = await back.boundingBox();
      await page.touchscreen.tap(tab!.x + tab!.width / 2, tab!.y + tab!.height / 2);
      await expect(page.getByRole("dialog", { name: /^Tap (a word|“kerk”)$/ })).toBeVisible();
      await expect(page).toHaveURL(/[/]read[/]/);
      await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
      await shot(page, `tour-word-${size.width}`);
      await page.getByRole("button", { name: "Skip the tour" }).click();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      expect(await overflowing(page, ".topbar button, .topbar [role=tab], .topbar span")).toEqual(
        [],
      );
      await shot(page, `reader-native-${size.width}`);

      // The mode is one button on a phone, with the four modes in a menu.
      await showControls(page);
      await page.getByRole("button", { name: /^Reading mode: Read/ }).click();
      await page.getByRole("radio", { name: /^Gloss/ }).click();
      await expect(page.getByRole("button", { name: /^Reading mode: Gloss/ })).toBeVisible();

      // The word sheet opens at a peek, the handle shows everything, a tap outside closes it.
      await page.locator(".k-reader .k-tok").nth(1).click();
      const sheet = page.locator(".inspector-panel");
      await expect(sheet).toHaveAttribute("data-sheet", "peek");
      await page.waitForTimeout(400);
      expect(await overflowing(page, ".inspector-panel, .inspector-panel button")).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        size.width,
      );
      await shot(page, `sheet-peek-${size.width}`);
      // A quiet "Word details" under the example opens the whole entry; the close button stays in
      // the same corner.
      await sheet.getByRole("button", { name: "Word details" }).click();
      await expect(sheet).toHaveAttribute("data-sheet", "full");
      await expect(sheet.getByRole("button", { name: /Close the word panel/ })).toBeVisible();
      await expect(sheet.getByRole("button", { name: "Word details" })).toBeHidden();
      await page.waitForTimeout(400);
      await shot(page, `sheet-full-${size.width}`);
      await page.getByRole("button", { name: "Show less of the word panel" }).click();
      // A tap on the bar's title closes the sheet.
      await showControls(page);
      await page.locator(".topbar .rbar-title").click();
      await expect(page.locator(".shell")).toHaveAttribute("data-inspector", "closed");
    });

    test("scroll mode: scrolling down puts the bars away, scrolling up brings them back", async ({
      page,
    }) => {
      await page.addInitScript(() =>
        localStorage.setItem(
          "vuurtoren-reader-prefs",
          JSON.stringify({ pages: "scroll", size: 4 }),
        ),
      );
      await page.goto("/?demo");
      await expect(page.getByText("Demo data")).toBeVisible();
      await page
        .getByRole("button", { name: /Klaas Vaak/ })
        .first()
        .click();
      await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
      // A short window, so the first page (one sentence here) has something to scroll.
      await page.setViewportSize({ width: size.width, height: 360 });
      const html = page.locator("html");
      const scrollBy = (dy: number) =>
        page.evaluate((d) => {
          const el = document.querySelector<HTMLElement>("main.content")!;
          el.scrollTop += d;
          el.dispatchEvent(new Event("scroll"));
        }, dy);
      await scrollBy(200);
      await expect(html).toHaveAttribute("data-reader-scrolled", "");
      await expect(page.locator(".sidebar")).not.toBeInViewport();
      await scrollBy(-40);
      await expect(html).not.toHaveAttribute("data-reader-scrolled", "");
      await expect(page.locator(".sidebar")).toBeInViewport();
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
      await page.goto("/");
      await page
        .getByRole("region", { name: /^A1/ })
        .getByRole("button", { name: "De koe op de toren" })
        .click();
      const word = page.locator(".k-reader .k-tok", { hasText: /^burgemeester$/ }).first();
      // In book mode the word may sit on another screen: focus brings that screen.
      await word.focus();
      await word.click();
      const sheet = page.locator(".inspector-panel");
      const forms = sheet.locator(".card-forms");
      await expect(forms).toBeVisible();
      await page.waitForTimeout(400);
      const clashes = await sheet.evaluate((el) => {
        const formsBox = el.querySelector(".card-forms")!.getBoundingClientRect();
        const others = [
          ...el.querySelectorAll<HTMLElement>(".k-card-top header button"),
          el.querySelector<HTMLElement>('[aria-label="Close the word panel (Esc)"]')!,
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
      await shot(page, `words-home-${size.width}`);
      await nav.getByRole("link", { name: /^Practice/ }).click();
      await expect(page.locator(".lesson-hero, .k-empty").first()).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        size.width,
      );
      await shot(page, `practice-home-${size.width}`);
    });

    test("a lesson's End session and count are not under the top bar", async ({ page }) => {
      test.setTimeout(120_000);
      await fakeNlp(page);
      await fakeAnki(page);
      await page.goto("/");
      await finishOnboarding(page);
      // A word studied while reading gives the first lesson something to ask.
      await page
        .locator(".k-reader .k-tok", { hasText: /^kerk$/ })
        .first()
        .click();
      await page
        .locator(".inspector-panel")
        .getByRole("button", { name: /^Learn “/ })
        .last()
        .click();
      await page.getByRole("button", { name: /Close the word panel/ }).click();
      await page.goto("/practice");
      await page.getByRole("button", { name: "Start" }).first().click();
      const end = page.getByRole("button", { name: "End session" });
      await expect(end).toBeVisible();
      await expect(page.locator(".practice-count")).toBeVisible();
      for (const loc of [end, page.locator(".practice-count")]) {
        const hit = await loc.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return top !== null && el.contains(top);
        });
        expect(hit).toBe(true);
      }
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
      // Four thumb-sized tabs, all of them 8px or more above the gesture handle (34px here).
      const nav = page.getByRole("navigation", { name: "Main" });
      const tabs = nav.locator(".nav-link:visible, .nav-more");
      await expect(tabs).toHaveCount(4);
      for (const box of await tabs.evaluateAll((els) =>
        els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect),
      )) {
        expect(box.height).toBeGreaterThanOrEqual(56);
        expect(box.bottom).toBeLessThanOrEqual(size.height - 34 - 8);
      }
      await shot(page, `insets-${size.width}`);
    });

    test("a finger swipe turns the page both ways (34px gesture line)", async ({ page }) => {
      // Page by page (the scroll reader): book mode is one flow, tested in book.e2e.ts.
      await page.addInitScript(() =>
        localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" })),
      );
      await withInsets(page);
      await page.goto("/?demo");
      // A DOM click, not a tap: a tap's follow-up click could land on the reader and turn the page.
      await page
        .getByRole("link", { name: "Een dag in Utrecht" })
        .first()
        .evaluate((el) => (el as HTMLElement).click());
      await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
      const count = page.locator(".reader-pager-count [aria-hidden]");
      await expect(count).toHaveText(/^1 \/ \d+$/);
      // Let the cover-to-reader transition end: during it the page itself takes every touch.
      await page.waitForTimeout(600);
      const box = (await page.locator(".reader-turn").boundingBox())!;
      const y = box.y + Math.min(box.height / 2, 120);
      const [left, right] = [size.width * 0.2, size.width * 0.8];
      await swipe(page, [right, y], [left, y + 8]);
      await expect(count).toHaveText(/^2 \/ \d+$/);
      // The last page can be short: swipe back on its own text, after its slide.
      await page.waitForTimeout(600);
      const back = (await page.locator(".reader-turn .k-tok").first().boundingBox())!;
      const y2 = back.y + back.height / 2;
      await swipe(page, [left, y2], [right, y2]);
      await expect(count).toHaveText(/^1 \/ \d+$/);
      // A mostly vertical drag is a scroll, not a page turn.
      await swipe(page, [size.width / 2, y + 100], [size.width / 2 + 30, y - 60]);
      await page.waitForTimeout(300);
      await expect(count).toHaveText(/^1 \/ \d+$/);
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
      await page.goto("/");
      await page
        .getByRole("button", { name: /De koe op de toren/ })
        .first()
        .click();
      await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
      await showControls(page);
      await page.getByRole("button", { name: /^Reading mode:/ }).click();
      await page.getByRole("radio", { name: /^Side by side/ }).click();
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
      await shot(page, `sbs-${size.width}`);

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
      await shot(page, `sbs-structure-${size.width}`);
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
      await shot(page, `words-stack-${size.width}`);
      // The two buttons sit above the tab bar without scrolling.
      const knownBox = (await page.getByRole("button", { name: "I know it" }).boundingBox())!;
      expect(knownBox.y + knownBox.height).toBeLessThanOrEqual(size.height - 34 - 64);
      const word = () => card.locator("h2").textContent();
      const first = await word();
      // Let the page transition end: during it the page itself takes every touch.
      await page.waitForTimeout(600);
      const box = (await card.boundingBox())!;
      const y = box.y + box.height / 2;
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
      // A short drag springs back: still the same card.
      const second = await word();
      await swipe(page, [box.x + box.width / 2, y], [box.x + box.width / 2 + 40, y]);
      await page.waitForTimeout(400);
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
      await expect(level).toHaveText(/^(A1|A2|B1|B2) · \d+–\d+$/);
      const name = (await level.textContent())!;
      // Met while reading has words, and the other sets stay as chips.
      for (const other of ["Met while reading", "Learning", "New"])
        await expect(chips.getByRole("radio", { name: other })).toHaveAttribute(
          "aria-checked",
          "false",
        );
      await expect(
        chips.getByRole("radio", { name: /^(A1|A2|B1|B2) · /, checked: false }),
      ).not.toHaveCount(0);
      await expect(page.getByText(`left in ${name}`)).toHaveText(
        new RegExp(`^\\d+ words? left in ${name}$`),
      );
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
      await shot(page, `words-home-native-${size.width}`);
      await page.getByRole("link", { name: /^Your level/ }).click();
      await expect(page.getByText(/^\d+ words? left in A1 · 1–500$/)).toBeVisible();
      await expect(page.getByRole("radio", { name: "A1 · 1–500", checked: true })).toBeInViewport({
        ratio: 1,
      });
      await shot(page, `words-level-native-${size.width}`);
    });

    test("the word sheet opens as a peek with the sentence, above the gesture line", async ({
      page,
    }) => {
      await withInsets(page);
      await page.goto("/?demo");
      await page.getByRole("link", { name: "Een dag in Utrecht" }).first().click();
      await page.locator(".k-reader .k-tok", { hasText: /^bel$/ }).first().click();
      const sheet = page.locator(".inspector-panel");
      await expect(sheet).toHaveAttribute("data-sheet", "peek");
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
      await expect(sheet.locator(".k-inspector-context")).toBeInViewport();
      await expect(sheet.locator(".k-inspector-tabs")).toBeHidden();
      await shot(page, `sheet-small-peek-${size.width}`);

      // A drag up shows the details; a drag down goes back, and once more closes it.
      const grip = sheet.locator(".sheet-grip");
      await drag(page, grip, -160);
      await expect(sheet).toHaveAttribute("data-sheet", "full");
      await expect(sheet.getByRole("tab", { name: "Sentence" })).toBeInViewport();
      await drag(page, grip, 160);
      await expect(sheet).toHaveAttribute("data-sheet", "peek");
      await drag(page, grip, 160);
      await expect(page.locator(".shell")).toHaveAttribute("data-inspector", "closed");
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
              // A small control can take taps around it: an absolute ::before set outside its
              // edges (the cover's "…"). Count that area, as a finger does.
              const pre = getComputedStyle(el, "::before");
              const out_ = (v: string) => Math.max(0, -(parseFloat(v) || 0));
              const hit = pre.content !== "none" && pre.position === "absolute";
              const r = {
                width: b.width + (hit ? out_(pre.left) + out_(pre.right) : 0),
                height: b.height + (hit ? out_(pre.top) + out_(pre.bottom) : 0),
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
      await page.goto("/?demo");
      // Your texts: the "…" of each cover.
      await expect(page.locator(".lib-menu-btn").first()).toBeVisible();
      expect(await small(".lib-menu-btn", 44)).toEqual([]);
      await page.getByRole("link", { name: "Een dag in Utrecht" }).first().click();
      await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
      // The reader bar's buttons.
      await showControls(page);
      expect(await small(".topbar-page button", 44, "height")).toEqual([]);
      expect(await small(".topbar-page .rbar-btn", 44)).toEqual([]);
      // The reader's menu rows.
      await page.getByRole("button", { name: "More reading options" }).click();
      // The menu scales in: measure once it has.
      await page.waitForTimeout(400);
      expect(await small(".rmenu-item", 48, "height")).toEqual([]);
      await page.keyboard.press("Escape");
      // The word sheet's close button.
      await page.locator(".k-reader .k-tok", { hasText: /^bel$/ }).first().click();
      await expect(page.locator(".shell")).toHaveAttribute("data-inspector", "open");
      expect(await small(".inspector-head button", 44)).toEqual([]);
    });

    test("keyboard hints wait for a hardware keyboard; touch hints show instead", async ({
      page,
    }) => {
      await page.goto("/?demo");
      await page.goto("/read/t-regen");
      await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
      await showControls(page);
      await page.getByRole("button", { name: "More reading options" }).click();
      await expect(page.getByRole("menuitem", { name: /Focus mode/ })).toBeVisible();
      await expect(page.locator(".rmenu-kbd").first()).toBeHidden();
      await expect(page.getByRole("menuitem", { name: /Keyboard shortcuts/ })).toBeHidden();
      // A key from a hardware keyboard: the caps and the shortcuts come back.
      await page.keyboard.press("Shift");
      await expect(page.locator(".rmenu-kbd").first()).toBeVisible();
      await expect(page.getByRole("menuitem", { name: /Keyboard shortcuts/ })).toBeVisible();
    });

    test("phone type: 16px text, 14px supporting lines, nothing wider than the screen", async ({
      page,
    }) => {
      await page.goto("/?demo");
      await expect(page.getByRole("heading", { level: 1, name: "Read" })).toBeVisible();
      const fontOf = (sel: string) =>
        page
          .locator(sel)
          .first()
          .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      expect(await fontOf("body")).toBe(16);
      expect(await fontOf(".lib-item-meta")).toBe(14);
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
      await fakeNlp(page);
      await fakeAnki(page);
      await page.goto("/");
      await finishOnboarding(page);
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
      expect(lines).toBeLessThan(24);
      await shot(page, `book-row-${size.width}`);
      // Focus mode hides the row.
      await page.keyboard.press("f");
      await expect(page.locator(".reader-page")).toHaveAttribute("data-focus", "");
      await expect(back).toBeHidden();
      await expect(title).toBeHidden();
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
    await fakeNlp(page);
    await fakeAnki(page);
    await page.goto("/");
    await finishOnboarding(page);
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
