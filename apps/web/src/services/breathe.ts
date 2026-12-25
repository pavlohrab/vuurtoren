/** Long work on the screen's thread, in parts: other work gets its turn between them. */

/** Work done in one go. A frame is 16 ms. */
const PART_MS = 10;

const turn = (): Promise<void> => {
  // Unlike a timer, `yield` is not held back to once a second in a tab in the background.
  const { scheduler } = globalThis as { scheduler?: { yield?: () => Promise<void> } };
  return scheduler?.yield ? scheduler.yield() : new Promise((done) => setTimeout(done, 0));
};

/** Call it between small steps. It waits only when the steps since the last wait took long. */
export function breather(): () => Promise<void> {
  let since = performance.now();
  return async () => {
    if (performance.now() - since < PART_MS) return;
    await turn();
    since = performance.now();
  };
}
