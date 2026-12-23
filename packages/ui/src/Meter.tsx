/**
 * How much of something is known, 0 to 100. The text beside it says the number. Without a `label`
 * it is a drawing that screen readers skip, for a button whose words say the number.
 */
export function Meter({ value, label }: { value: number; label?: string }) {
  const now = Math.min(100, Math.max(0, value));
  return (
    <span
      className="k-share"
      {...(label
        ? {
            role: "meter",
            "aria-label": label,
            "aria-valuemin": 0,
            "aria-valuemax": 100,
            "aria-valuenow": now,
          }
        : { "aria-hidden": true })}
    >
      <i style={{ width: `${now}%` }} />
    </span>
  );
}
