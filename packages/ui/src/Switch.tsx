export interface SwitchProps {
  checked: boolean;
  onCheckedChange(on: boolean): void;
  /** It stays in the tab order; give the reason as the row's line (`aria-describedby`). */
  disabled?: boolean;
  /** The change is being saved. */
  busy?: boolean;
  id?: string;
  "aria-describedby"?: string;
}

/**
 * On or off (element 16). The caller's row is its `<label>`, so the row names it and a tap
 * anywhere on the row turns it. The label's own words go in `.k-control-label`, which dims with
 * a disabled switch.
 */
export function Switch({ checked, onCheckedChange, disabled, busy, ...rest }: SwitchProps) {
  return (
    <>
      {busy ? <span className="k-spinner k-switch-spinner" aria-hidden="true" /> : null}
      <span className="k-switch-box">
        <input
          {...rest}
          type="checkbox"
          role="switch"
          className="k-switch"
          checked={checked}
          onChange={(e) => {
            if (!disabled) onCheckedChange(e.target.checked);
          }}
          aria-disabled={disabled || undefined}
          aria-busy={busy || undefined}
        />
        <span className="k-switch-knob" aria-hidden="true" />
      </span>
    </>
  );
}
