/** Where each spark goes from the tick, 18 to 24 px far, and how long after the first (ms). */
const WAYS = [
  [-21, -10, 0],
  [-6, -22, 30],
  [12, -17, 15],
  [22, -4, 45],
  [14, 12, 25],
] as const;

/** Five sparks that leave the tick in the chosen answer. exercise.css moves them. */
export function Sparks() {
  return (
    <span className="ex-sparks" aria-hidden>
      {WAYS.map(([x, y, d]) => (
        <i
          key={x}
          style={{ "--x": `${x}px`, "--y": `${y}px`, "--d": `${d}ms` } as React.CSSProperties}
        />
      ))}
    </span>
  );
}
