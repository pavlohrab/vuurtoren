/**
 * The reader as a book (BookPages.tsx): on a phone a page is cut into screens that turn
 * sideways; on a computer it is a two-page spread. The first story a new learner gets has
 * pages longer than one phone screen. `BOOK_SHOTS=<dir>` also saves screenshots there (phone
 * and computer, light and dark).
 */
import { type Locator, type Page, expect, test } from "@playwright/test";
import { fakeAnki } from "./fakeAnki.js";
import { analyze, fakeNlp } from "./fakeNlp.js";
import { finishOnboarding } from "./onboarding.js";
import { CARD, expectTextStill, openDemoStory, pullSheetUpAndDown } from "./reader.js";

const SHOTS = process.env["BOOK_SHOTS"];

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

/** A new learner, in the reader of the story onboarding suggests. */
async function openStory(page: Page): Promise<void> {
  await fakeNlp(page);
  await fakeAnki(page);
  await page.goto("/");
  await finishOnboarding(page);
  await expect(page.locator(".book .k-reader .k-tok").first()).toBeVisible();
  await page.waitForTimeout(600);
}

/** The lowest word on this screen. */
async function lowestWord(page: Page): Promise<Locator> {
  const i = await page.evaluate(() => {
    const vp = document.querySelector(".book-vp")!.getBoundingClientRect();
    let best: { i: string; y: number } | null = null;
    for (const el of document.querySelectorAll<HTMLElement>(".book .k-tok[data-i]")) {
      const r = el.getBoundingClientRect();
      if (r.left < vp.left || r.right > vp.right || r.bottom > vp.bottom) continue;
      if (!best || r.top > best.y) best = { i: el.dataset["i"]!, y: r.top };
    }
    return best?.i ?? null;
  });
  expect(i).not.toBeNull();
  return page.locator(`.book .k-tok[data-i="${i}"]`);
}

/** A point in the middle third of the page that is not on a word. */
async function emptyMiddle(page: Page): Promise<{ x: number; y: number }> {
  const spot = await page.evaluate(() => {
    const r = document.querySelector(".book-vp")!.getBoundingClientRect();
    for (let y = r.top + 4; y < r.bottom - 4; y += 3) {
      for (let x = r.left + r.width * 0.4; x < r.left + r.width * 0.6; x += 4) {
        const el = document.elementFromPoint(x, y);
        if (el && !el.closest(".k-tok, a, button, input, .k-gmark")) return { x, y };
      }
    }
    return null;
  });
  expect(spot).not.toBeNull();
  return spot!;
}

/** The foot has two facts and nothing else: the place at the left end, the time left at the right. */
async function expectFoot(page: Page, place: RegExp): Promise<void> {
  const foot = page.locator(".book-left");
  const facts = foot.locator("> *");
  await expect(facts).toHaveText([place, /^\d+ min left$/]);
  const [line, first, last] = (await Promise.all([
    foot.boundingBox(),
    facts.first().boundingBox(),
    facts.last().boundingBox(),
  ])) as [Box, Box, Box];
  expect(Math.abs(first.x - line.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(last.x + last.width - line.x - line.width)).toBeLessThanOrEqual(1);
}
type Box = { x: number; width: number };

test.describe("phone 412px", () => {
  test.use({ viewport: { width: 412, height: 900 }, hasTouch: true, isMobile: true });

  test("on the Android phone a book fills the screen, and leaving gives the bars back", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const calls: boolean[] = [];
      (window as unknown as { __immersive: boolean[] }).__immersive = calls;
      (window as unknown as { VuurtorenScreen: object }).VuurtorenScreen = {
        setImmersive: (on: boolean) => calls.push(on),
      };
    });
    await openDemoStory(page);
    const calls = () =>
      page.evaluate(() => (window as unknown as { __immersive: boolean[] }).__immersive);
    await expect.poll(calls).toContain(true);
    expect((await calls()).at(-1)).toBe(true);
    await page.getByRole("button", { name: "Reading controls" }).click();
    await page.getByRole("link", { name: "Back to Library" }).click();
    await expect.poll(async () => (await calls()).at(-1)).toBe(false);
  });

  test("a word low on the screen stays above the word card", async ({ page }) => {
    await openDemoStory(page);
    const word = await lowestWord(page);
    await word.click();
    const sheet = page.locator(CARD);
    // The card has its word and stands still with its buttons on screen, and so does the text.
    await expect
      .poll(() =>
        sheet.evaluate((el) => {
          const buttons = el.querySelector(".k-card-acts button")?.getBoundingClientRect();
          const moving = [el, document.querySelector(".book-vp")!].some(
            (x) => x.getAnimations().length > 0,
          );
          return !moving && !!buttons && buttons.bottom <= window.innerHeight;
        }),
      )
      .toBe(true);
    const w = (await word.boundingBox())!;
    const s = (await sheet.boundingBox())!;
    expect(w.y + w.height).toBeLessThanOrEqual(s.y);
    await shot(page, "book-phone-word-low");
  });

  test("pulling a low word's card up to full and back down leaves the text where it is", async ({
    page,
  }) => {
    await openDemoStory(page);
    await (await lowestWord(page)).click();
    expectTextStill(await pullSheetUpAndDown(page));
  });

  test("a word low on the screen lifts with the word card, not after it", async ({ page }) => {
    await openStory(page);
    const word = await lowestWord(page);
    // The database answers nothing until the test lets it, so the card opens without its word.
    await page.evaluate(() => {
      const held: (() => void)[] = [];
      const post = Worker.prototype.postMessage;
      Worker.prototype.postMessage = function (this: Worker, ...args: never[]) {
        held.push(() => Reflect.apply(post, this, args));
      };
      (window as unknown as { __answer: () => void }).__answer = () => {
        Worker.prototype.postMessage = post;
        for (const send of held) send();
      };
    });
    await word.click();
    const sheet = page.locator(CARD);
    await expect(sheet).toBeVisible();
    // The reader measures again for 450 ms after the tap. The word comes later than that.
    await page.waitForTimeout(700);
    await expect(sheet.locator(".k-wc-sentence")).toHaveCount(0);
    const card = await sheet.boundingBox();
    await page.evaluate(() => (window as unknown as { __answer: () => void }).__answer());
    await expect(sheet.locator(".k-wc-sentence")).toBeVisible();
    /** How far the word ends above the place where the card comes to rest. */
    const clear = async () => {
      const w = (await word.boundingBox())!;
      const rest = await sheet.evaluate(
        (el) =>
          window.innerHeight - parseFloat(getComputedStyle(el).getPropertyValue("--sheet-peek")),
      );
      return rest - (w.y + w.height);
    };
    await expect.poll(clear).toBeGreaterThanOrEqual(0);
    // The peek is one height, so the word that comes moves nothing.
    expect(await sheet.boundingBox()).toEqual(card);
  });

  test("a tap on the right side turns to the next screen of the text", async ({ page }) => {
    await openDemoStory(page);
    // One flow: one quiet line says where the reader is ("2 of 11") and the time left, each at its
    // own end, and there are no other counters.
    await expectFoot(page, /^(Page )?\d+ of \d+$/);
    await expect(page.locator(".reader-pager-count")).toHaveCount(0);
    // The page part alone: the minutes left can change while the page stays the same.
    const where = page.locator(".book-left > span").first();
    await expect(where).toHaveText(/^(Page )?\d+ of \d+/);
    const first = await where.textContent();
    // The text area is one screen wide: nothing sticks out.
    const vp = (await page.locator(".book-vp").boundingBox())!;
    expect(vp.x + vp.width).toBeLessThanOrEqual(412);
    await shot(page, "book-phone-light");

    // The right margin is not a word: a tap there turns the screen.
    await page.mouse.click(404, vp.y + vp.height / 2);
    await expect(where).not.toHaveText(first ?? "");
    await shot(page, "book-phone-screen2");

    // A tap on the left side goes back.
    await page.mouse.click(8, vp.y + vp.height / 2);
    await expect(where).toHaveText(first ?? "");
  });

  test("a finger swipe near the screen's edge turns both ways (34px gesture line)", async ({
    page,
  }) => {
    // The Android app's system bars: 32px on top, the 34px gesture line at the bottom.
    await page.addInitScript(() => {
      (window as { VuurtorenInsets?: { get(): string } }).VuurtorenInsets = {
        get: () => '{"top":32,"right":0,"bottom":34,"left":0}',
      };
    });
    await openDemoStory(page);
    const where = page.locator(".book-left > span").first();
    await expect(where).toHaveText(/^(Page )?1 of \d+/);
    const first = await where.textContent();
    const vp = (await page.locator(".book-vp").boundingBox())!;
    const y = vp.y + vp.height / 2;
    const swipe = async (from: number, to: number) => {
      const cdp = await page.context().newCDPSession(page);
      const at = (x: number, k: number) => [{ x, y: y + k, id: 1, radiusX: 4, radiusY: 4 }];
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(from, 0) });
      for (let k = 1; k <= 6; k++)
        await cdp.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: at(from + ((to - from) * k) / 6, k),
        });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await cdp.detach();
    };
    // The first two swipes start 24px from a side, just past the 20px Android keeps for its back
    // gesture.
    await swipe(412 - 24, 412 * 0.3);
    await expect(where).not.toHaveText(first ?? "");
    await page.waitForTimeout(800);
    await swipe(24, 412 * 0.7);
    await expect(where).toHaveText(first ?? "");
    // A swipe from the very edge is Android's back gesture: the page stays.
    await page.waitForTimeout(800);
    await swipe(412 - 8, 412 * 0.3);
    await page.waitForTimeout(800);
    await expect(where).toHaveText(first ?? "");
  });

  test("two quick taps turn two screens: a tap during a turn is not lost", async ({ page }) => {
    // Two turns stay within its first page.
    await openDemoStory(page);
    // Where the text stands: the first word fully on screen.
    const firstShown = () =>
      page.evaluate(() => {
        const vp = document.querySelector(".book-vp")!.getBoundingClientRect();
        const el = [...document.querySelectorAll<HTMLElement>(".book .k-tok[data-i]")].find((t) => {
          const r = t.getBoundingClientRect();
          return r.left >= vp.left && r.right <= vp.right;
        });
        return el?.dataset["i"] ?? "";
      });
    const tap = async (x: number) => {
      const vp = (await page.locator(".book-vp").first().boundingBox())!;
      await page.mouse.click(x, vp.y + vp.height / 2);
    };
    const tapRight = () => tap(404);
    const start = await firstShown();
    // Two slow taps on: where they get to. Then two slow taps back to the start.
    await tapRight();
    await page.waitForTimeout(1200);
    await tapRight();
    await page.waitForTimeout(1200);
    const slow = await firstShown();
    expect(slow).not.toBe(start);
    await tap(8);
    await page.waitForTimeout(1200);
    await tap(8);
    await expect.poll(firstShown).toBe(start);
    await page.waitForTimeout(600);
    // The same two taps on, the second while the first page is still turning.
    await tapRight();
    await page.waitForTimeout(80);
    await tapRight();
    await expect.poll(firstShown).toBe(slow);
  });

  test("opens with the controls hidden; Reading controls or a middle tap shows them, a turn hides them", async ({
    page,
  }) => {
    await openDemoStory(page);
    const html = page.locator("html");
    await expect(html).toHaveAttribute("data-book-bare", "");
    await expect(page.locator(".rbar")).toHaveCSS("opacity", "0");
    await expectFoot(page, /^(Page )?1 of \d+$/);
    await shot(page, "book-phone-bare");
    // Showing the controls never changes what is on the page.
    const onScreen = () =>
      page.evaluate(() => {
        const vp = document.querySelector(".book-vp")!.getBoundingClientRect();
        return [...document.querySelectorAll(".book .k-tok")].filter((el) => {
          const r = el.getBoundingClientRect();
          return r.left >= vp.left && r.right <= vp.right && r.bottom <= vp.bottom;
        }).length;
      });
    const before = await onScreen();
    await page.getByRole("button", { name: "Reading controls" }).click();
    await expect(html).not.toHaveAttribute("data-book-bare", "");
    await page.waitForTimeout(400);
    expect(await onScreen()).toBe(before);
    await expect(page.getByRole("link", { name: "Back to Library" })).toBeVisible();
    // A tap in the middle, off a word, hides them again, and brings them back.
    const spot = await emptyMiddle(page);
    await page.mouse.click(spot.x, spot.y);
    await expect(html).toHaveAttribute("data-book-bare", "");
    await page.mouse.click(spot.x, spot.y);
    await expect(html).not.toHaveAttribute("data-book-bare", "");
    // A page turn puts them away.
    const box = (await page.locator(".book").boundingBox())!;
    await page.mouse.click(box.x + box.width - 20, box.y + box.height / 2);
    await expect(html).toHaveAttribute("data-book-bare", "");
  });

  test("words tapped on one page, then later pages: the reader keeps going (no black screen)", async ({
    page,
  }) => {
    // From feedback: the app went black near the end of a sentence. In one flow the strip "Practice
    // these words" counted the taps of the whole text but drew the chips from the
    // page in view, which had none: undefined.slice.
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error" && /reading 'slice'|undefined is not an object/.test(m.text()))
        errors.push(m.text());
    });
    // Turning moves to later pages.
    await openDemoStory(page);
    const words = page.locator(".book .k-tok[data-i]");
    const vp = (await page.locator(".book-vp").boundingBox())!;
    const onScreen = await words.evaluateAll((els) => {
      const r = document.querySelector(".book-vp")!.getBoundingClientRect();
      return els
        .map((el, i) => ({ i, b: el.getBoundingClientRect(), t: el.textContent ?? "" }))
        .filter((x) => x.b.left >= r.left && x.b.right <= r.right && x.b.bottom <= r.bottom)
        .filter((x, k, a) => /\w{4,}/.test(x.t) && a.findIndex((y) => y.t === x.t) === k)
        .slice(0, 3)
        .map((x) => x.i);
    });
    for (const i of onScreen) {
      await words.nth(i).click();
      await page.waitForTimeout(300);
      await page.keyboard.press("Escape");
      await page.waitForTimeout(200);
    }
    for (let k = 0; k < 6; k++) {
      await page.mouse.click(404, vp.y + vp.height / 2);
      await page.waitForTimeout(300);
    }
    expect(errors).toEqual([]);
    await expect(page.getByText("Something went wrong")).toHaveCount(0);
    // Still the book, or its end screen when the turns reached the end: never nothing.
    await expect(page.locator(".book .k-tok, .text-done").first()).toBeAttached();
  });

  test("dark, and a word's card", async ({ page }) => {
    test.skip(!SHOTS, "screenshots only");
    await page.emulateMedia({ colorScheme: "dark" });
    await openStory(page);
    await shot(page, "book-phone-dark");
    // A word low on the screen: the text lifts so it stays above the card.
    const words = page.locator(".book .k-tok[data-i]");
    const low = await words.evaluateAll((els) => {
      const r = document.querySelector(".book-vp")!.getBoundingClientRect();
      const i = els.findIndex((el) => {
        const b = el.getBoundingClientRect();
        return b.left >= r.left && b.right <= r.right && b.bottom > r.bottom - 60;
      });
      return i;
    });
    await words.nth(Math.max(0, low)).click();
    await page.waitForTimeout(600);
    await shot(page, "book-phone-word-dark");
  });
});

test.describe("computer 1440px", () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test("the way back is at the left and does not fade; the reading tools do", async ({ page }) => {
    await openDemoStory(page);
    const tools = page.locator(".rbar .rbar-tools");
    const home = page.getByRole("link", { name: "Back to Library" });
    await expect(home).toBeVisible();
    const title = (await page.locator(".rbar-title").boundingBox())!;
    expect((await home.boundingBox())!.x).toBeLessThan(title.x);
    await page.mouse.move(700, 600);
    await expect(page.locator("html")).toHaveAttribute("data-reader-calm", "", { timeout: 10_000 });
    await expect(tools).toHaveCSS("opacity", "0.15");
    await expect(home).toHaveCSS("opacity", "1");
    // A page-turn key is reading: the tools stay quiet (← on the first screen, so the screen
    // stays). The mouse at the top brings them back.
    await page.keyboard.press("ArrowLeft");
    await expect(tools).toHaveCSS("opacity", "0.15");
    await page.mouse.move(700, 40);
    await expect(tools).toHaveCSS("opacity", "1");
  });

  test("a tap in the middle hides and shows the bars, and the text and the two buttons stay", async ({
    page,
  }) => {
    await openDemoStory(page);
    const html = page.locator("html");
    const box = async (sel: string) => (await page.locator(sel).boundingBox())!;
    const words = () =>
      page
        .locator(".book .k-tok")
        .evaluateAll((els) => els.slice(0, 200).map((el) => el.getBoundingClientRect().toJSON()));
    const before = await words();
    const more = await box('.rbar [aria-label="More reading options"]');
    const ribbon = await box(".rbar .ribbon");
    const spot = await emptyMiddle(page);
    await page.mouse.click(spot.x, spot.y);
    await expect(html).toHaveAttribute("data-book-bare", "");
    await expect(page.locator(".rbar")).toHaveCSS("opacity", "0");
    expect(await words()).toEqual(before);
    expect(await box(".book-margin-more")).toEqual(more);
    expect(await box(".book-margin-ribbon")).toEqual(ribbon);
    // The title stands in the bar's row, also under a notice.
    const title = await box(".book-margin-title");
    expect(Math.abs(title.y + title.height / 2 - (more.y + more.height / 2))).toBeLessThanOrEqual(
      1,
    );
    // A word still opens its card, with the bars down.
    await page.locator(".book .k-tok[data-i]").nth(8).click();
    await expect(page.locator(".shell")).toHaveAttribute("data-inspector", "open");
    await expect(html).toHaveAttribute("data-book-bare", "");
    await page.keyboard.press("Escape");
    // The keyboard's way back.
    await page.locator(".book-margin-more").focus();
    await page.keyboard.press("Enter");
    await expect(html).not.toHaveAttribute("data-book-bare", "");
    await expect(page.locator('.rbar [aria-label="More reading options"]')).toBeFocused();
  });

  test("focus mode: the whole screen, its two buttons clear of the page, and Enter leaves it", async ({
    page,
  }) => {
    await openDemoStory(page);
    await page.locator(".rbar-focus").focus();
    await page.keyboard.press("Enter");
    const leave = page.getByRole("button", { name: "Leave focus mode" });
    await expect(leave).toBeFocused();
    await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
    const row = (await page.locator(".reader-focus-exits").boundingBox())!;
    expect(row.y + row.height).toBeLessThanOrEqual((await page.locator(".book").boundingBox())!.y);
    await page.keyboard.press("Enter");
    await expect(page.locator("html")).not.toHaveAttribute("data-reading-focus", "");
    await expect(page.locator(".rbar-focus")).toBeFocused();
    await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(false);
  });

  test("focus mode keeps the scrub line, after a click in the middle and after Esc", async ({
    page,
  }) => {
    await openDemoStory(page);
    const html = page.locator("html");
    const scrub = page.locator(".book-chrome .book-scrub");
    await page.locator(".rbar-focus").click();
    await expect(html).toHaveAttribute("data-reading-focus", "");
    // The page takes the whole screen first, then its middle is where it stays.
    await page.waitForTimeout(600);
    const spot = await emptyMiddle(page);
    await page.mouse.click(spot.x, spot.y);
    await page.waitForTimeout(600);
    await expect(scrub).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(html).not.toHaveAttribute("data-reading-focus", "");
    await expect(html).not.toHaveAttribute("data-book-bare", "");
    await expect(scrub).toBeVisible();
    // Entered with the bars down: the line shows there too.
    await page.waitForTimeout(600);
    const again = await emptyMiddle(page);
    await page.mouse.click(again.x, again.y);
    await expect(html).toHaveAttribute("data-book-bare", "");
    await page.keyboard.press("f");
    await expect(html).toHaveAttribute("data-reading-focus", "");
    await expect(scrub).toBeVisible();
  });

  test("a page is a two-page spread, turned as one", async ({ page }) => {
    await openDemoStory(page);
    await expect(page.locator(".book")).toHaveAttribute("data-spread", "");
    await shot(page, "book-desk-light");
    await page.emulateMedia({ colorScheme: "dark" });
    await shot(page, "book-desk-dark");
  });
});

/** Give every sentence a grammar mark, with a fake server that finds a hit at its first word. */
async function markEverySentence(page: Page): Promise<void> {
  await page.route("**/nlp/grammar", async (route) => {
    const { texts } = route.request().postDataJSON() as { texts: string[] };
    const hits = texts.map((text) => {
      const first = new Map<number, { i: number; sent: number; start: number; end: number }>();
      for (const t of analyze(text).tokens)
        if (t.is_word && !first.has(t.sent)) first.set(t.sent, t);
      return [...first.values()].map((t) => ({
        topic: "separable-verbs",
        tokens: [t.i],
        sent: t.sent,
        start: t.start,
        end: t.end,
        note: "",
      }));
    });
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(hits),
    });
  });
}

for (const size of [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  for (const pages of ["turn", "scroll"] as const) {
    test.describe(`${size.width}px, ${pages === "turn" ? "Book" : "Scroll"}`, () => {
      test.use({ viewport: size });

      test("a grammar mark sits beside the first line of its sentence", async ({ page }) => {
        await page.addInitScript(
          (p) => localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: p })),
          pages,
        );
        await fakeNlp(page);
        await fakeAnki(page);
        await page.goto("/");
        await finishOnboarding(page);
        await expect(page.locator(".k-reader .k-tok").first()).toBeVisible();
        await markEverySentence(page);
        // Sentences of different lengths, so some start a line in the middle of a paragraph.
        const sentences = [
          "De buurvrouw koopt verse kaas op de markt.",
          "Vandaag is het mooi weer in de stad.",
          "Ik bel mijn zus op.",
          "Ze woont in Utrecht, een mooie stad met veel grachten.",
          "Zij neemt een boek mee, want de reis met de trein naar het noorden duurt lang.",
          "Het regent.",
          "Morgen gaan we samen naar de bakker.",
          "De kat slaapt de hele dag op de bank bij het raam.",
          "Wij eten om zes uur.",
        ];
        const text = Array.from({ length: 8 }, (_, q) =>
          Array.from({ length: 7 }, (_, k) => sentences[(q * 2 + k) % 9]).join(" "),
        ).join("\n\n");
        await page.goto("/import");
        await page.getByLabel(/^Dutch text/).fill(text);
        await page.getByRole("button", { name: "Add text" }).click();
        await page.waitForURL(/\/read\//);
        await expect(page.locator(".k-gmark").first()).toBeAttached();
        await page.evaluate(() => document.fonts.ready);
        // Each mark against the first word of its sentence: the line that word is on, and
        // whether the sentence starts that line after an earlier line of its paragraph.
        const marks = await page.evaluate(() =>
          [...document.querySelectorAll<HTMLElement>(".k-gmark")].map((m) => {
            const words = [...m.closest("p")!.querySelectorAll<HTMLElement>(".k-tok")];
            const word = words.find(
              (w) => m.compareDocumentPosition(w) & Node.DOCUMENT_POSITION_FOLLOWING,
            )!;
            const before = words[words.indexOf(word) - 1];
            const line = word.getClientRects()[0]!;
            const mark = m.getBoundingClientRect();
            return {
              sent: m.dataset["sent"],
              middle: (mark.top + mark.bottom) / 2,
              top: line.top,
              bottom: line.bottom,
              startsLine: !!before && before.getClientRects()[0]!.bottom <= line.top,
            };
          }),
        );
        expect(marks.length).toBeGreaterThan(4);
        expect(
          marks.some((m) => m.startsLine),
          "a sentence starts a line",
        ).toBe(true);
        for (const m of marks) {
          expect(m.middle, `the mark of sentence ${m.sent}`).toBeGreaterThan(m.top);
          expect(m.middle, `the mark of sentence ${m.sent}`).toBeLessThan(m.bottom);
        }
      });
    });
  }
}

for (const [width, height] of [
  [1440, 900],
  [1280, 800],
  [1024, 768],
] as const)
  test.describe(`computer ${width}x${height}, focus mode`, () => {
    test.use({ viewport: { width, height }, hasTouch: false, isMobile: false });

    test("the two buttons stand beside the open word card, and × and Sentence take a click", async ({
      page,
    }) => {
      await openDemoStory(page);
      await page.locator(".rbar-focus").click();
      await page.waitForTimeout(600);
      await page.locator(".book > .book-inner .k-tok[data-i]").nth(5).click();
      const panel = page.locator(".inspector-panel");
      await expect(page.locator(".shell")).toHaveAttribute("data-inspector", "open");
      await page.waitForTimeout(500);
      const exits = (await page.locator(".reader-focus-exits").boundingBox())!;
      expect(exits.x + exits.width).toBeLessThanOrEqual((await panel.boundingBox())!.x);
      expect(exits.y + exits.height).toBeLessThanOrEqual(
        (await page.locator(".book").boundingBox())!.y,
      );
      // A click in the middle of each reaches it: nothing lies over the card.
      const middle = async (target: Locator) => {
        const box = (await target.boundingBox())!;
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      };
      const sentence = panel.getByRole("tab", { name: "Sentence" });
      await middle(sentence);
      await expect(sentence).toHaveAttribute("aria-selected", "true");
      await middle(panel.getByRole("button", { name: "Close" }));
      await expect(page.locator(".shell")).not.toHaveAttribute("data-inspector", "open");
      await expect(page.locator("html")).toHaveAttribute("data-reading-focus", "");
    });
  });
