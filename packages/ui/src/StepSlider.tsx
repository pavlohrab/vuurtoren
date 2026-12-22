import type { CSSProperties } from "react";

export type StepSliderProps = {
  /** The values it stops at, in order. */
  steps: readonly number[];
  /** One of `steps`. */
  value: number;
  onValueChange(value: number): void;
  /** The value in words, as a screen reader says it ("20 minutes"). */
  valueText(value: number): string;
} & ({ "aria-label": string } | { "aria-labelledby": string });

/** A slider that stops only at fixed steps, with each step's number under it. */
export function StepSlider({ steps, value, onValueChange, valueText, ...name }: StepSliderProps) {
  const at = Math.max(0, steps.indexOf(value));
  const pick = (i: number) => {
    const next = steps[i];
    if (next !== undefined && next !== value) onValueChange(next);
  };
  return (
    <div className="k-steps">
      <input
        {...name}
        type="range"
        className="k-steps-input"
        min={0}
        max={steps.length - 1}
        step={1}
        value={at}
        onChange={(e) => pick(Number(e.target.value))}
        aria-valuetext={valueText(value)}
        style={{ "--p": at / (steps.length - 1) } as CSSProperties}
      />
      {/* For the eye and the finger; the input says the value and takes the keys. */}
      <div className="k-steps-labels" aria-hidden="true">
        {steps.map((s, i) => (
          <span key={s} data-on={i === at ? "" : undefined} onClick={() => pick(i)}>
            {s}
          </span>
        ))}
      </div>
    </div>
  );
}
