/** How much of something is known, 0 to 100. The text beside it says the number. */
export function Meter({ value, label }: { value: number; label: string }) {
  const now = Math.min(100, Math.max(0, value));
  return (
    <div
      className="k-meter"
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={now}
    >
      <i style={{ width: `${now}%` }} />
    </div>
  );
}
