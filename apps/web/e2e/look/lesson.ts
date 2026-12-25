import { type Page, expect } from "@playwright/test";
import { type Screen, nav } from "./shared.js";

/**
 * The demo's lesson of one of each kind: the name of each shot, its task and the way past it.
 * The lesson starts over for each shot.
 */
export const KINDS: [id: string, task: string, pass: (page: Page) => Promise<void>][] = [
  ["meet", "A new word", (p) => p.getByRole("button", { name: /^Got it/ }).click()],
  ["meaning", "Choose the meaning", (p) => answer(p, () => pick(p, /bridge/))],
  ["gender", "de or het?", (p) => answer(p, () => pick(p, /^(1 )?de$/))],
  [
    "pairs",
    "Match the pairs",
    async (p) => {
      for (const word of ["het huis", "house", "de tuin", "garden", "de trein", "train"])
        await p.getByRole("button", { name: word, exact: true }).click();
      await p.getByRole("button", { name: /^Continue/ }).click();
    },
  ],
  ["order", "Put the words in order", (p) => answer(p, () => tiles(p, "De fiets is rood"))],
  ["fill", "Type the missing word", (p) => answer(p, () => type(p, "brug"))],
  ["dictation", "Write what you hear", (p) => answer(p, () => type(p, "het huis"))],
  [
    "hear-order",
    "Put what you hear in order",
    (p) => answer(p, () => tiles(p, "De trein komt zo.")),
  ],
  ["own", "Write your own sentence", (p) => answer(p, () => type(p, "Mijn reis was lang."))],
  ["say", "Say this sentence", async () => {}],
];

const pick = (page: Page, name: RegExp) => page.getByRole("button", { name }).click();
const type = async (page: Page, text: string) => {
  const field = page.locator(".practice-card").getByRole("textbox");
  await field.fill(text);
  await field.press("Enter");
};
async function tiles(page: Page, sentence: string) {
  const words = page.getByRole("group", { name: "Words" });
  for (const w of sentence.split(" ")) await words.getByRole("button", { name: w }).click();
  await page.getByRole("button", { name: /^Check/ }).click();
}
/** Answers, then goes on. A question takes no tap in its first 300 ms, and its result none in 400. */
async function answer(page: Page, act: () => Promise<void>) {
  await act();
  await expect(page.locator(".ex-continue")).toBeVisible();
  await page.waitForTimeout(450);
  await page.locator(".ex-continue").click();
}

/** A voice that says nothing, so that the hearing exercises come. */
export async function quietVoice(page: Page) {
  await page.addInitScript(() => {
    const voice = { lang: "nl-NL", name: "Test", default: true, localService: true, voiceURI: "t" };
    window.SpeechSynthesisUtterance = class {} as unknown as typeof SpeechSynthesisUtterance;
    speechSynthesis.getVoices = () => [voice];
    speechSynthesis.speak = () => undefined;
  });
}

async function openKind(page: Page, at: number) {
  await quietVoice(page);
  await page.goto("/lesson?demo&day=kinds");
  for (const [i, [, task, pass]] of KINDS.entries()) {
    await expect(page.locator(".practice-card .ex-ask")).toHaveText(task);
    await page.waitForTimeout(350);
    if (i === at) return;
    await pass(page);
  }
}

export const SCREENS: Screen[] = [
  ...KINDS.map(([id], at): Screen => ({ id: `lesson-${id}`, open: (page) => openKind(page, at) })),
  {
    id: "lesson",
    open: async (page, phone) => {
      await nav(page, phone, "Practice");
      await page.getByRole("button", { name: /^Start/ }).click();
      await expect(page.getByRole("button", { name: /^(1 )?canal$/ })).toBeVisible();
    },
  },
];
