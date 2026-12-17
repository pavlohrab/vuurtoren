/**
 * Helpers for the motion pass: stills at the two widths we check, frozen mid-animation, and
 * the view transitions the app starts.
 */
import type { Page, TestInfo } from "@playwright/test";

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
