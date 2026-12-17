/**
 * The motion tokens of styles.css for code that animates with WAAPI. motion.test.ts keeps the
 * two equal.
 */
export const MOTION = {
  fast: 150,
  base: 200,
  slow: 300,
  fill: 700,
  pair: 180,
  easeOut: "cubic-bezier(0.23, 1, 0.32, 1)",
  easeFill: "cubic-bezier(0.2, 0.7, 0.2, 1)",
  easeInOut: "cubic-bezier(0.45, 0, 0.2, 1)",
  easePop: "cubic-bezier(0.3, 1.4, 0.5, 1)",
  easeSpring: "cubic-bezier(0.25, 1.12, 0.4, 1)",
} as const;
