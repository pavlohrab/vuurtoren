// Springs for the mock, in Apple's terms: how long the move feels (seconds) and how much it
// bounces (0 to 1). spring() gives the same spring three ways: a CSS linear() curve with the
// time it needs to settle (for transitions and the Web Animations API), and stiffness and damping
// (for a move that starts with the finger's speed). In the app these are Motion's
// { type: "spring", duration, bounce }.
export function spring(duration, bounce) {
  const w0 = (2 * Math.PI) / duration, z = 1 - bounce, wd = w0 * Math.sqrt(Math.max(0, 1 - z * z));
  const x = (t) => (z < 1 ? 1 - Math.exp(-z * w0 * t) * (Math.cos(wd * t) + ((z * w0) / wd) * Math.sin(wd * t)) : 1 - Math.exp(-w0 * t) * (1 + w0 * t));
  let T = duration;
  for (let t = 0; t < 3; t += 0.004) if (Math.abs(1 - x(t)) > 0.003) T = t + 0.004;
  const n = 36, pts = Array.from({ length: n + 1 }, (_, i) => +x((T * i) / n).toFixed(4));
  pts[0] = 0; pts[n] = 1;
  return { css: `linear(${pts.join(", ")})`, ms: Math.round(T * 100) * 10, k: +(w0 * w0).toFixed(1), c: +(2 * z * w0).toFixed(2), duration, bounce };
}
export const SPRING = {
  sheet: spring(0.38, 0.1), // sheets: the word card, More, a toast you let go
  card: spring(0.42, 0.26), // things you throw or drop: a card, a tile
  pop: spring(0.3, 0.38), // small marks: a chip, a pair, the stamp settling
};
export const springText = (k) => `${k} spring (${SPRING[k].duration} s, bounce ${SPRING[k].bounce}, settled after ${SPRING[k].ms} ms)`;
