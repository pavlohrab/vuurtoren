/** A green bar that says its numbers. */
export function GoalBar({
  name,
  said,
  have,
  need,
}: {
  name: string;
  said: string;
  have: number;
  need: number;
}) {
  const part = need > 0 ? Math.min(1, have / need) : 0;
  return (
    <span
      className="pl-bar"
      role="meter"
      aria-label={name}
      aria-valuemin={0}
      aria-valuemax={need}
      aria-valuenow={Math.min(have, need)}
      aria-valuetext={said}
    >
      <i style={{ transform: `scaleX(${part})` }} />
    </span>
  );
}
