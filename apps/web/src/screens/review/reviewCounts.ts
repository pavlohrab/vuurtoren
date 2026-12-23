/**
 * The counts of Review and how far its bar is filled. `left` are the cards ready now, `retries`
 * the missed cards that come back in a few minutes.
 */
export function reviewCounts(s: { answered: number; retries: number; left: number }) {
  const all = s.answered + s.retries + s.left;
  return {
    answered: s.answered,
    toRetry: s.retries,
    toGo: s.left,
    share: all ? s.answered / all : 0,
  };
}
