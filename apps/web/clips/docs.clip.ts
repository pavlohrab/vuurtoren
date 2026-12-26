/**
 * The clips of the docs, recorded from the app's demo: tap a word and learn it, a lesson, and
 * highlight a sentence. Each test records its page; ffmpeg then leaves out the loading before the
 * first step and writes docs/clips/<name>.webm, with its first frame as <name>.webp. A dot shows
 * where the finger goes, drawn by the script on the page.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Locator, type Page, expect, test } from "@playwright/test";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "docs", "clips");
const SIZE = { width: 412, height: 844 };

test.use({
  viewport: SIZE,
  video: { mode: "on", size: SIZE },
  hasTouch: true,
  isMobile: true,
  colorScheme: "light",
});

/** The recording starts with the page. */
let born = 0;
test.beforeEach(async ({ page }) => {
  born = Date.now();
  // A phone has a Dutch voice. This browser has none, and the lesson would say so.
  await page.addInitScript(() => {
    const voice = {
      lang: "nl-NL",
      name: "Dutch",
      localService: true,
      default: true,
      voiceURI: "nl",
    };
    speechSynthesis.getVoices = () => [voice as SpeechSynthesisVoice];
    speechSynthesis.speak = () => undefined;
  });
});

interface Spot {
  x: number;
  y: number;
}
const middle = async (target: Locator): Promise<Spot> => {
  const b = (await target.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

/** The finger: a soft dot that glides to a spot and presses. Returns the start of the clip in seconds. */
async function begin(page: Page, name: string): Promise<number> {
  await page.evaluate(() => document.fonts.ready);
  // What a learner wouldn't see: the demo banner.
  await page.addStyleTag({
    content: `.shell-notices{display:none!important}#clip-finger{position:fixed;z-index:99999;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;background:rgba(143,90,31,.28);border:2px solid rgba(143,90,31,.7);pointer-events:none;transition:left .5s cubic-bezier(.2,.8,.2,1),top .5s cubic-bezier(.2,.8,.2,1),transform .15s;left:50%;top:110%}#clip-finger.down{transform:scale(.75)}`,
  });
  await page.evaluate(() => {
    const d = document.createElement("div");
    d.id = "clip-finger";
    document.body.appendChild(d);
  });
  await page.waitForTimeout(700);
  mkdirSync(OUT, { recursive: true });
  const still = test.info().outputPath("still.png");
  await page.screenshot({ path: still });
  const as = "-c:v libwebp -quality 85".split(" ");
  execFileSync("ffmpeg", ["-v", "error", "-y", "-i", still, ...as, join(OUT, `${name}.webp`)]);
  const from = (Date.now() - born) / 1000;
  await page.waitForTimeout(400);
  return from;
}

const glide = (page: Page, to: Spot) =>
  page.evaluate(({ x, y }) => {
    const f = document.getElementById("clip-finger")!;
    f.style.left = `${x}px`;
    f.style.top = `${y}px`;
  }, to);
const press = (page: Page, down: boolean) =>
  page.evaluate((on) => document.getElementById("clip-finger")!.classList.toggle("down", on), down);

async function tapOn(page: Page, target: Locator, ms = 550): Promise<void> {
  await glide(page, await middle(target));
  await page.waitForTimeout(ms);
  await press(page, true);
  await target.click();
  await page.waitForTimeout(120);
  await press(page, false);
}

/** Close the page and write the clip from `from` on, small and without sound. */
async function save(page: Page, name: string, from: number): Promise<void> {
  const video = page.video()!;
  await page.close();
  const args = `-v error -y -ss ${from.toFixed(2)} -i`.split(" ");
  // The clip starts at 0, also when its first frame came a moment after the cut.
  const as = "-an -vf setpts=PTS-STARTPTS -c:v libvpx-vp9 -crf 34 -b:v 0 -row-mt 1".split(" ");
  execFileSync("ffmpeg", [...args, await video.path(), ...as, join(OUT, `${name}.webm`)]);
}

const word = (page: Page, text: string) =>
  page.locator(".k-reader .k-tok", { hasText: new RegExp(`^${text}$`) }).first();

async function openText(page: Page): Promise<void> {
  await page.goto("/library?demo&day=normal");
  await page.getByText("Een dag in Utrecht", { exact: true }).first().click();
  await word(page, "vertrekt").waitFor();
  await page.waitForTimeout(800);
}

test("tap a word", async ({ page }) => {
  await openText(page);
  const from = await begin(page, "tap-a-word");
  await tapOn(page, word(page, "vertrekt"));
  await page.waitForTimeout(1900);
  await tapOn(page, page.getByRole("button", { name: /^Learn “/ }));
  await page.waitForTimeout(1300);
  await tapOn(page, page.getByRole("button", { name: "Close", exact: true }));
  await expect(page.getByRole("button", { name: /^Learn “/ })).toBeHidden();
  await glide(page, { x: SIZE.width / 2, y: SIZE.height * 1.1 });
  await page.waitForTimeout(1500);
  await save(page, "tap-a-word", from);
});

test("practise", async ({ page }) => {
  // A lesson of two words: one to choose the meaning of, and one in a sentence to build.
  await page.goto("/practice?words=gracht,fiets&start=1&demo");
  await page.getByText("the canal").waitFor();
  const from = await begin(page, "practise");
  await tapOn(page, page.getByText("the canal"));
  await page.waitForTimeout(2300);
  await tapOn(page, page.getByRole("button", { name: /^Continue/ }));
  const words = page.getByRole("group", { name: "Words" });
  await words.waitFor();
  await page.waitForTimeout(700);
  for (const w of ["De", "fiets", "is", "rood"])
    await tapOn(page, words.getByRole("button", { name: w, exact: true }), 380);
  await page.waitForTimeout(150);
  await tapOn(page, page.getByRole("button", { name: /^Check/ }));
  await page.waitForTimeout(1500);
  await save(page, "practise", from);
});

test("highlight", async ({ page }) => {
  await openText(page);
  const from = await begin(page, "highlight");
  const [a, b] = [await middle(word(page, "Ze")), await middle(word(page, "grachten"))];
  await glide(page, a);
  await page.waitForTimeout(600);
  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", at?: Spot) =>
    cdp.send("Input.dispatchTouchEvent", {
      type,
      touchPoints: at ? [{ ...at, id: 1, radiusX: 4, radiusY: 4 }] : [],
    });
  await press(page, true);
  await touch("touchStart", a);
  await page.waitForTimeout(900);
  for (let k = 1; k <= 30; k++) {
    const at = { x: a.x + ((b.x - a.x) * k) / 30, y: a.y + ((b.y - a.y) * k) / 30 };
    await touch("touchMove", at);
    await glide(page, at);
    await page.waitForTimeout(40);
  }
  await page.waitForTimeout(400);
  await touch("touchEnd");
  await press(page, false);
  await page.waitForTimeout(1000);
  await tapOn(page, page.getByRole("button", { name: "Highlight in yellow" }));
  await glide(page, { x: SIZE.width / 2, y: SIZE.height * 1.1 });
  await page.waitForTimeout(1700);
  await save(page, "highlight", from);
});
