import type { ReactNode } from "react";

/**
 * A label, its control and a line under both (element 16). With `htmlFor` the label names the
 * control and a tap anywhere on the row reaches it; the line's id is `<htmlFor>-line`, for the
 * control's `aria-describedby`.
 */
export function SettingRow({
  label,
  line,
  control,
  htmlFor,
}: {
  label: ReactNode;
  line?: ReactNode;
  control: ReactNode;
  htmlFor?: string;
}) {
  return (
    <div className="k-setting">
      <div className="k-setting-row">
        {htmlFor ? (
          <label className="k-control-label" htmlFor={htmlFor}>
            {label}
          </label>
        ) : (
          <span className="k-control-label">{label}</span>
        )}
        <div className="k-setting-control">{control}</div>
      </div>
      {line ? (
        <p className="k-setting-line" id={htmlFor ? `${htmlFor}-line` : undefined}>
          {line}
        </p>
      ) : null}
    </div>
  );
}
