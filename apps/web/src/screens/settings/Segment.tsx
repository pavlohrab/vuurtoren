import { useId } from "react";
import "./segment.css";

/** A few values beside each other, of which one holds: a radio group that looks like boxed tabs. */
export function Segment<T extends string>({
  options,
  value,
  onValueChange,
  "aria-labelledby": labelledBy,
}: {
  options: readonly { value: T; label: string }[];
  value: T;
  onValueChange: (value: T) => void;
  "aria-labelledby": string;
}) {
  const name = useId();
  return (
    <div className="k-tabs-list settings-segment" role="radiogroup" aria-labelledby={labelledBy}>
      {options.map((o) => (
        <label
          key={o.value}
          className="k-tabs-trigger"
          data-state={o.value === value ? "active" : "inactive"}
        >
          <input
            type="radio"
            className="k-sr"
            name={name}
            checked={o.value === value}
            onChange={() => onValueChange(o.value)}
          />
          {o.label}
        </label>
      ))}
    </div>
  );
}
