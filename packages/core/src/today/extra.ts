/** The words of the slips Words you met while reading and Your mistakes, in Optional and Practice. */

/** Fewest words a slip is shown for. */
const SLIP_MIN = 5;

export interface SlipWords {
  keys: string[];
  textId?: string;
}

/** A word tapped while reading a text. */
export interface Tap {
  key: string;
  textId: string;
  at: number;
}

/**
 * Words of one text that were tapped, never practiced and are not in the plan: the text
 * with the most, and of two equal texts the one tapped last.
 */
export function metExtra(
  taps: readonly Tap[],
  practiced: ReadonlySet<string>,
  inPlan: ReadonlySet<string>,
): SlipWords | null {
  const texts = new Map<string, Set<string>>();
  for (const tap of [...taps].sort((a, b) => b.at - a.at)) {
    if (practiced.has(tap.key) || inPlan.has(tap.key)) continue;
    const keys = texts.get(tap.textId) ?? new Set<string>();
    keys.add(tap.key); // a Set keeps the newest tap's place
    texts.set(tap.textId, keys);
  }
  // Texts were added newest tap first and the sort is stable.
  const best = [...texts].sort((a, b) => b[1].size - a[1].size)[0];
  if (!best || best[1].size < SLIP_MIN) return null;
  return { keys: [...best[1]], textId: best[0] };
}

/** Words missed since `weekStart` that are not in the plan, newest miss first. */
export function mistakesExtra(
  misses: readonly { key: string; at: number }[],
  inPlan: ReadonlySet<string>,
  weekStart: number,
): SlipWords | null {
  const keys = new Set(
    [...misses]
      .filter((m) => m.at >= weekStart && !inPlan.has(m.key))
      .sort((a, b) => b.at - a.at)
      .map((m) => m.key),
  );
  if (keys.size < SLIP_MIN) return null;
  return { keys: [...keys] };
}
