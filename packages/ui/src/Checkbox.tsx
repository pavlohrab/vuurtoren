import { Check } from "lucide-react";
import type { ReactNode } from "react";

export interface CheckboxProps {
  checked: boolean;
  onCheckedChange(on: boolean): void;
  /** It stays in the tab order; say the reason beside it. */
  disabled?: boolean;
  tabIndex?: number | undefined;
  /** Its label. Without one, the caller's own `<label>` names it. */
  children?: ReactNode;
}

/** A real checkbox in our own drawing. */
export function Checkbox({
  checked,
  onCheckedChange,
  disabled,
  tabIndex,
  children,
}: CheckboxProps) {
  const box = (
    <span className="k-check-box">
      <input
        type="checkbox"
        className="k-checkbox"
        tabIndex={tabIndex}
        checked={checked}
        onChange={(e) => {
          if (!disabled) onCheckedChange(e.target.checked);
        }}
        aria-disabled={disabled || undefined}
      />
      <Check className="k-checkbox-tick" size={16} strokeWidth={3} aria-hidden />
    </span>
  );
  if (children === undefined) return box;
  return (
    <label className="k-check">
      {box}
      <span className="k-control-label">{children}</span>
    </label>
  );
}
