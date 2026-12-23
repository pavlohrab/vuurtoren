import type * as React from "react";
import { cn } from "./cn.js";
import { LOGO_BOX, LOGO_SHAPES, WORD_PATH, WORD_WIDTH } from "./logoArt.js";

export interface LogoMarkProps {
  /** Rendered size in px. */
  size?: number;
  /** Accessible name; omit for a decorative mark. */
  title?: string;
  className?: string;
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, Number.isFinite(n) ? n : 0));

/** A ring arc for a fraction, counter-clockwise from 12 o'clock (used by ProgressRing). */
export function ringArc(c: number, r: number, frac: number): string {
  const f = clamp01(frac);
  if (f >= 0.9999) {
    return `M${c} ${c - r}A${r} ${r} 0 1 0 ${c} ${c + r}A${r} ${r} 0 1 0 ${c} ${c - r}`;
  }
  const a = f * 2 * Math.PI;
  const x = +(c - r * Math.sin(a)).toFixed(3);
  const y = +(c - r * Math.cos(a)).toFixed(3);
  return `M${c} ${c - r}A${r} ${r} 0 ${f > 0.5 ? 1 : 0} 0 ${x} ${y}`;
}

/** The lighthouse mark on its own. */
export function LogoMark({ size = 24, title, className }: LogoMarkProps) {
  return (
    <svg
      className={cn("k-logo-mark", className)}
      width={size}
      height={size}
      viewBox={LOGO_BOX}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      {title ? <title>{title}</title> : null}
      {LOGO_SHAPES.map((s, i) => (
        <path key={i} className={`k-logo-${s.part}`} d={s.d} />
      ))}
    </svg>
  );
}

export interface LogoProps extends LogoMarkProps {
  /** "full" = mark + wordmark (default); "mark" = the mark alone. */
  variant?: "full" | "mark";
}

/** The Vuurtoren logo: the lighthouse mark with the outlined "vuurtoren" wordmark in Literata. */
export function Logo({ variant = "full", size = 24, className, title, ...rest }: LogoProps) {
  if (variant === "mark") {
    return (
      <LogoMark
        size={size}
        title={title ?? "Vuurtoren"}
        {...(className ? { className } : {})}
        {...rest}
      />
    );
  }
  return (
    <span
      className={cn("k-logo", className)}
      style={{ ["--k-logo-size" as string]: `${size}px` }}
      role="img"
      aria-label={title ?? "Vuurtoren"}
    >
      <LogoMark size={size} {...rest} />
      <svg
        className="k-logo-word"
        width={(size * WORD_WIDTH) / 64}
        height={size}
        viewBox={`0 0 ${WORD_WIDTH} 64`}
        aria-hidden
        focusable="false"
      >
        <path d={WORD_PATH} />
      </svg>
    </span>
  );
}

export interface ProgressRingProps {
  /** Fraction in [0, 1]. */
  value: number;
  /** Size in px. */
  size?: number;
  /** Stroke width in px. */
  stroke?: number;
  /** Accessible label, e.g. "Known words". */
  label: string;
  /** Centre content (a number, a short label). */
  children?: React.ReactNode;
  /** Ring colour: known (default) or accent. */
  tone?: "known" | "accent";
  className?: string;
}

/**
 * A data ring (12 o'clock, counter-clockwise, round caps) that fills to its value once on mount.
 * Kept separate from the mark: the logo is a lighthouse, the ring is for numbers.
 */
export function ProgressRing({
  value,
  size = 120,
  stroke = 8,
  label,
  children,
  tone = "known",
  className,
}: ProgressRingProps) {
  const v = clamp01(value);
  const c = size / 2;
  const r = c - stroke / 2 - 1;
  return (
    <div
      className={cn("k-ring", `k-ring--${tone}`, className)}
      style={{ width: size, height: size }}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(v * 1000) / 10}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden focusable="false">
        <circle className="k-ring-track" cx={c} cy={c} r={r} fill="none" strokeWidth={stroke} />
        {v > 0 ? (
          <path
            className="k-ring-value"
            d={ringArc(c, r, v)}
            fill="none"
            strokeWidth={stroke}
            strokeLinecap="round"
            pathLength={1}
          />
        ) : null}
      </svg>
      {children ? <div className="k-ring-centre">{children}</div> : null}
    </div>
  );
}
