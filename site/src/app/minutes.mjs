// Minutes a day (Pavlo, 22 Dec, questions-0.5.0): the slider's steps, the months per level and the
// line under it. The months are the simulation's; build.mjs hands the same function to proto.js.
export const STEP = [5, 10, 15, 20, 30, 45];
// By the level the learner starts from: minutes, then the levels with an estimate and their months.
export const MONTHS = {
  zero: { 10: { A1: [9, 21] }, 15: { A1: [5, 12], A2: [13, 33] }, 20: { A1: [4, 9], A2: [10, 23] }, 30: { A1: [3, 5], A2: [7, 13] }, 45: { A1: [2, 3], A2: [5, 9] } },
  A2: { 15: { A2: [13, 30] }, 20: { A2: [9, 21] }, 30: { A2: [6, 12], B1: [12, 26] }, 45: { A2: [4, 8], B1: [8, 15] } },
  B1: { 30: { B1: [14, 27] }, 45: { B1: [9, 17] } },
};
export function minutesLine(m, s, MONTHS) {
  const rest = " Reading is not counted in the minutes.";
  if (m === 5) return "5 minutes a day helps you keep the words you know." + rest;
  const t = MONTHS[s][m];
  if (!t) return `We have no good estimate of how long ${s === "zero" ? "A1" : s} takes at ${m} minutes a day.` + rest;
  return `If you study ${m} minutes on 5 days a week, you reach ${Object.entries(t).map(([l, [a, b]]) => `the ${l} goals in about ${a} to ${b} months`).join(" and ")}. This is an estimate.` + rest;
}
// The slider, in Settings and on the first visit. start: the level the learner starts from.
export const slider = (start = "A2", first = false) => {
  const i = 3, m = STEP[i], name = first ? "How many minutes a day do you want to study at most?" : "Minutes a day, at most";
  const inp = `<input type="range" min="0" max="5" step="1" value="${i}" style="--p:${i / 5}" aria-label="${name}" aria-valuetext="${m} minutes"><div class="mn-l" aria-hidden="true">${STEP.map((v, k) => `<span${k === i ? " data-on" : ""}>${v}</span>`).join("")}</div>`;
  const line = `<p class="meta mn-t" data-mt aria-live="polite">${minutesLine(m, start, MONTHS)}</p>`;
  return first
    ? `<div data-mins="${start}" class="mn mn--first"><p class="mn-v mn-v--big" data-mv>${m} minutes</p>${inp}${line}</div>`
    : `<div data-mins="${start}" class="set mn"><div class="set-r"><b>${name}</b><span class="mn-v" data-mv>${m} minutes</span></div>${inp}${line}</div>`;
};
