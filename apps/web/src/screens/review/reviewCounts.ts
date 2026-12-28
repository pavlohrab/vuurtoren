/** The counts of Review. A card is one whatever number of answers it takes. */

/**
 * Where a card is counted: not asked yet, in a learning step, or done for today. Null is a card
 * that left with no answer (marked as known, or answered on another device).
 */
type Place = "left" | "steps" | "done" | null;

/** What one answer or undo did. */
export interface Move<Of> {
  /** The answer; an undo has none. */
  of?: Of;
  /** The number of its save, Infinity until then. A queue read after it has the move already. */
  n: number;
  from: Place;
  to: Place;
}

/** The moves with an answer taken back, by the undo that was saved as `n`. */
export function takenBack<Of>(
  moves: readonly Move<Of>[],
  which: (of: Of) => boolean,
  n: number,
): readonly Move<Of>[] {
  const move = moves.findLast((m) => m.of !== undefined && which(m.of));
  return move ? [...moves, { n, from: move.to, to: move.from }] : moves;
}

/** What the moves add to a place. */
const added = (moves: readonly Move<unknown>[], place: Place) =>
  moves.reduce((sum, m) => sum + Number(m.to === place) - Number(m.from === place), 0);

/** The cards that these moves brought to their end. */
export const doneIn = (moves: readonly Move<unknown>[]) => added(moves, "done");

/** The counts now: those of the last queue that was read, and what was answered after it. */
export function countsNow(
  read:
    | { cards: unknown[]; remaining?: number; waiting?: number; steps?: number; after: number }
    | undefined,
  moves: readonly Move<unknown>[],
  earlier: number,
) {
  const waiting = read?.waiting ?? 0;
  const steps = read?.steps ?? waiting;
  const since = moves.filter((m) => m.n > (read?.after ?? 0));
  return reviewCounts({
    done: earlier + doneIn(moves),
    steps: read ? Math.max(0, steps + added(since, "steps")) : 0,
    // The cards that can be shown now have the ready steps among them.
    left: read
      ? Math.max(
          0,
          (read.remaining ?? read.cards.length) - (steps - waiting) + added(since, "left"),
        )
      : 0,
  });
}

/**
 * The numbers on the row and how far the bar is filled: cards whose steps are done, cards in a
 * step, and cards not asked yet.
 */
export function reviewCounts(s: { done: number; steps: number; left: number }) {
  const all = s.done + s.steps + s.left;
  return {
    answered: s.done,
    toRetry: s.steps,
    toGo: s.left,
    share: all ? s.done / all : 0,
  };
}
