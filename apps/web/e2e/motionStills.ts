/**
 * Helpers for the motion pass: stills at the two widths we check, frozen mid-animation, and
 * the view transitions the app starts.
 */
import { type Locator, type Page, type TestInfo, expect } from "@playwright/test";

/** A phone and a computer. */
export const WIDTHS = [412, 1440] as const;

/** Pauses every running animation, view transitions included, `ms` after its start. */
export async function freezeAt(page: Page, ms: number): Promise<void> {
  await page.evaluate((t) => {
    for (const a of document.getAnimations()) {
      a.pause();
      a.currentTime = t;
    }
  }, ms);
}

/** Ends every running animation that has an end (spinners and skeletons loop on). */
export async function finishAll(page: Page): Promise<void> {
  await page.evaluate(() => {
    for (const a of document.getAnimations())
      if (Number.isFinite(a.effect?.getComputedTiming().endTime)) a.finish();
  });
}

/** A screenshot attached to the report as `<name>.png`. */
export async function still(page: Page, info: TestInfo, name: string): Promise<void> {
  const path = info.outputPath(`${name}.png`);
  await page.screenshot({ path });
  await info.attach(`${name}.png`, { path, contentType: "image/png" });
}

declare global {
  interface Window {
    __vt?: (string[] | null)[];
  }
}

/** Records the `types` of each view transition in `window.__vt` (`null` for one without). */
export async function recordViewTransitions(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.__vt = [];
    const start = document.startViewTransition?.bind(document);
    if (!start) return;
    document.startViewTransition = ((arg?: unknown) => {
      const types =
        arg && typeof arg === "object" && "types" in arg
          ? [...((arg as { types?: Iterable<string> }).types ?? [])]
          : null;
      window.__vt!.push(types);
      return start(arg as never);
    }) as typeof document.startViewTransition;
  });
}

/** The element's computed `transform`, read every `everyMs` for `forMs`. */
export async function sampleTransform(
  page: Page,
  selector: string,
  everyMs: number,
  forMs: number,
): Promise<string[]> {
  return page.evaluate(
    ([sel, every, total]) =>
      new Promise<string[]>((done) => {
        const out: string[] = [];
        const t0 = performance.now();
        const read = () => {
          const el = document.querySelector(sel);
          out.push(el ? getComputedStyle(el).transform : "missing");
          if (performance.now() - t0 + every > total) done(out);
          else setTimeout(read, every);
        };
        read();
      }),
    [selector, everyMs, forMs] as const,
  );
}

/**
 * Does `act`, then holds the first animation it starts on an element inside `selector` (CSS
 * transitions included) `ms` in, with every other running animation. The watch starts before
 * `act`, so a short animation is never missed.
 */
export async function holdNext(
  page: Page,
  selector: string,
  ms: number,
  act: () => Promise<void>,
): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __seen?: WeakSet<Animation> };
    w.__seen = new WeakSet(document.getAnimations());
  });
  const held = page.evaluate(
    ([sel, t]) =>
      new Promise<void>((done) => {
        const seen = (window as unknown as { __seen: WeakSet<Animation> }).__seen;
        const look = () => {
          const all = document.getAnimations();
          const hit = all.find((a) => {
            const target = (a.effect as KeyframeEffect | null)?.target;
            return !seen.has(a) && !!target?.closest(sel);
          });
          if (!hit) return void requestAnimationFrame(look);
          for (const a of all) {
            if (!Number.isFinite(a.effect?.getComputedTiming().endTime)) continue;
            a.pause();
            a.currentTime = t;
          }
          done();
        };
        look();
      }),
    [selector, ms] as const,
  );
  await act();
  await held;
}

/**
 * Does `act`, waits for the view transition it starts, then holds every animation `ms` in, in the same
 * frame (a 200 ms transition can end between two round trips on a busy machine). Returns the
 * names of the transition's animations.
 */
export async function holdTransition(
  page: Page,
  ms: number,
  act: () => Promise<void>,
): Promise<string[]> {
  // A transition still running from the last step would be the one held.
  await page.waitForFunction(() => !document.documentElement.matches(":active-view-transition"));
  const held = page.evaluate(
    (t) =>
      new Promise<string[]>((done) => {
        const look = () => {
          const all = document.getAnimations();
          const vt = all.some((a) =>
            (a.effect as KeyframeEffect | null)?.pseudoElement?.startsWith("::view-transition-new"),
          );
          if (!vt) return void requestAnimationFrame(look);
          for (const a of all) {
            a.pause();
            a.currentTime = t;
          }
          done(
            all
              .filter((a) =>
                (a.effect as KeyframeEffect | null)?.pseudoElement?.startsWith("::view-transition"),
              )
              .map((a) => (a as CSSAnimation).animationName),
          );
        };
        look();
      }),
    ms,
  );
  await act();
  return held;
}
export const types = (page: Page) => page.evaluate(() => window.__vt ?? []);

/** Starts the demo lesson; its first exercise is "de gracht", and "1 canal" is right. */
export async function demoLesson(page: Page): Promise<Locator> {
  await page.goto("/?demo");
  await page.goto("/practice?demo");
  await page.getByRole("button", { name: /^Start/ }).click();
  const choice = page.getByRole("button", { name: "1 canal" });
  await takesTaps(page, choice);
  return choice;
}

/** A lesson's question takes no tap in the first 300 ms after it came. */
export async function takesTaps(page: Page, choice: Locator): Promise<void> {
  await expect(choice).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(300);
}

/**
 * Does `act`, then holds the roll of the NumberFlow inside `selector` (its animations live in
 * its shadow root) and every other running animation `ms` in.
 */
export async function holdRoll(page: Page, selector: string, ms: number, act: () => Promise<void>) {
  const held = page.evaluate(
    ([sel, t]) =>
      new Promise<void>((done, fail) => {
        const t0 = performance.now();
        const look = () => {
          const host = document.querySelector(`${sel} number-flow-react`);
          const rolls = host?.shadowRoot?.getAnimations() ?? [];
          if (!rolls.length) {
            // A throw here would land in the frame callback, not the promise: the test hung.
            if (performance.now() - t0 > 5000) return fail(new Error("no roll"));
            return void requestAnimationFrame(look);
          }
          for (const a of [...document.getAnimations(), ...rolls]) {
            if (!Number.isFinite(a.effect?.getComputedTiming().endTime)) continue;
            a.pause();
            a.currentTime = t;
          }
          done();
        };
        look();
      }),
    [selector, ms] as const,
  );
  await act();
  await held;
}

export const cardTransform = (card: Locator) =>
  card.evaluate((el) => (el as HTMLElement).style.transform);

/** Grade buttons take a press 300 ms after Show answer (the arming rule). */
export const PAST_ARMING = 320;
