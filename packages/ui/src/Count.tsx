import NumberFlow, { type Format } from "@number-flow/react";
import { MOTION, motionAttr, useMotion } from "./motion.js";

const ROLL = { duration: MOTION.slow, easing: MOTION.easeOut };

/**
 * A number that rolls to its new value when it changes (NumberFlow), never on mount. Screen
 * readers and tests read the plain number once; the rolling digits are hidden from them. `trend`
 * 1 rolls every digit up, for counts that only rise. No roll under reduced motion or with
 * `animated={false}` (Practice's Movement setting).
 */
export function Count({
  value,
  trend,
  animated,
  format,
  suffix,
  className,
}: {
  value: number;
  trend?: -1 | 0 | 1;
  animated?: boolean;
  /** Intl number options, as NumberFlow takes them (no compact notation). */
  format?: Format;
  /** Text after the number, read with it (" of 10"). */
  suffix?: string;
  className?: string;
}) {
  const on = useMotion(animated);
  return (
    <span className={className ? `k-count ${className}` : "k-count"} {...motionAttr(on)}>
      <span className="k-sr">
        {new Intl.NumberFormat("en", format).format(value) + (suffix ?? "")}
      </span>
      <NumberFlow
        aria-hidden
        value={value}
        locales="en"
        {...(format ? { format } : {})}
        {...(trend !== undefined ? { trend } : {})}
        {...(suffix ? { suffix } : {})}
        animated={on}
        respectMotionPreference
        transformTiming={ROLL}
        spinTiming={ROLL}
        opacityTiming={{ duration: MOTION.fast, easing: "ease-out" }}
      />
    </span>
  );
}
