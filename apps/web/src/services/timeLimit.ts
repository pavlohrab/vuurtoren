/** The answer, or `none` when `stop` comes first (then it isn't asked at all). */
export function unlessStopped<T>(
  stop: AbortSignal | undefined,
  ask: () => Promise<T>,
  none: T,
): Promise<T> {
  if (!stop) return ask();
  if (stop.aborted) return Promise.resolve(none);
  return new Promise<T>((resolve, reject) => {
    const stopped = () => resolve(none);
    stop.addEventListener("abort", stopped, { once: true });
    // A late answer still reaches the caches of `ask`.
    ask()
      .then(resolve, reject)
      .finally(() => stop.removeEventListener("abort", stopped));
  });
}
