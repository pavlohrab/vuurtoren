import NumberFlow, { type Format } from "@number-flow/react";
import { useEffect, useState } from "react";
import { MOTION, motionAttr, useMotion } from "./motion.js";

const ROLL = { duration: MOTION.slow, easing: MOTION.easeOut };
const FILL = { duration: MOTION.fill, easing: MOTION.easeFill };

/**
 * A number that rolls to its new value when it changes (NumberFlow), never on mount. Screen
 * readers and tests read the plain number once; the rolling digits are hidden from them. `trend`
 * 1 rolls every digit up, for counts that only rise. With `from`, it mounts at `from` and rolls
 * once to `value` after `delay` ms, on the fill curve; later changes roll at once, as without it.
 * No roll under reduced motion or with `animated={false}` (Practice's Movement setting).
 */
export function Count({
  value,
  trend,
  animated,
  format,
  suffix,
  className,
  from,
  delay = 0,
}: {
  value: number;
  trend?: -1 | 0 | 1;
  animated?: boolean;
  /** Intl number options, as NumberFlow takes them (no compact notation). */
  format?: Format;
  /** Text after the number, read with it (" of 10"). */
  suffix?: string;
  className?: string;
  /** Start here on mount and count up to `value`. */
  from?: number;
  /** Wait this many ms before the count from `from` starts. */
  delay?: number;
}) {
  const on = useMotion(animated);
  const counting = from !== undefined;
  const [shown, setShown] = useState(on && counting ? from : value);
  // "wait" until the one count from `from`, "counted" after it, "live" once `value` moves on.
  const [phase, setPhase] = useState<"wait" | "counted" | "live">("wait");
  if (phase === "counted" && value !== shown) setPhase("live");
  useEffect(() => {
    if (!counting || !on || phase !== "wait") return;
    const t = setTimeout(() => {
      setShown(value);
      setPhase("counted");
    }, delay);
    return () => clearTimeout(t);
  }, [counting, on, phase, value, delay]);
  const roll = counting && phase !== "live" ? FILL : ROLL;
  return (
    <span className={className ? `k-count ${className}` : "k-count"} {...motionAttr(on)}>
      <span className="k-sr">
        {new Intl.NumberFormat("en", format).format(value) + (suffix ?? "")}
      </span>
      <NumberFlow
        aria-hidden="true"
        value={counting && on && phase === "wait" ? shown : value}
        locales="en"
        {...(format ? { format } : {})}
        {...(trend !== undefined ? { trend } : {})}
        {...(suffix ? { suffix } : {})}
        animated={on}
        respectMotionPreference
        transformTiming={roll}
        spinTiming={roll}
        opacityTiming={{ duration: MOTION.fast, easing: "ease-out" }}
      />
    </span>
  );
}
