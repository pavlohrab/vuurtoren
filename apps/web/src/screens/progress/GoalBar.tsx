/** A green bar that says its numbers. `fill` draws it full once, with the motion switch on. */
export function GoalBar({
  name,
  said,
  have,
  need,
  fill,
}: {
  name: string;
  said: string;
  have: number;
  need: number;
  fill?: boolean;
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
      data-fill={fill || undefined}
    >
      <i style={{ transform: `scaleX(${part})` }} />
    </span>
  );
}
