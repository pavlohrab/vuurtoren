// The lighthouse while the learner is away (Pavlo, 19 Dec): Today's lighthouse weathers in three
// stages and each finished lesson takes one layer away. The art, the layer rules, the beam's
// flicker values and the Today of a day back. The vision mock owns it; the weathering mock
// (.plan/html/img/weathering/src/build.mjs) imports it unchanged.
import { lighthouseG } from "./art.mjs";
import * as S from "./screens.mjs";

/* ---------- The weathered lighthouse ---------- */
// The map's lighthouse with its weather drawn on top, in six layers. Every piece is always in the
// markup; two attributes on an ancestor pick the ones that show, so a lesson can take a layer away
// with a transition:
//   data-wx="0".."3"  the stage, from the days away: how much of each layer there is
//   data-off="..."    the layers the lessons since have taken away
// A piece belongs to one layer and shows from a stage on (m1..m3) or at one stage only (e1..e3).
// Its kind says how it leaves: grow (shrinks to its root), drip (draws back up), flake (fades),
// drift (the mist moves off), fade.
export const LAYERS = ["mist", "ivy", "moss", "rust", "glass", "light"];
// What each lesson takes away, by stage. The lamp comes back with the lesson that ends the day.
export const STEPS = { 0: [], 1: [["moss"], ["glass"]], 2: [["moss"], ["rust"], ["glass"]], 3: [["mist", "ivy"], ["moss"], ["rust"], ["glass"]] };
export const HAS = Object.fromEntries(Object.entries(STEPS).map(([s, st]) => [s, [...st.flat(), ...(+s ? ["light"] : [])]]));
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const f2 = (v) => +v.toFixed(2);
// Removal runs from the lantern down: a piece higher on the tower leaves a little earlier.
const dly = (y) => Math.round(Math.max(0, Math.min(1, (y - 20) / 50)) * 140);
const P = (layer, at, kind, extra = "", y = 40) => `class="wxp L-${layer} ${at} k-${kind}${extra ? " " + extra : ""}" style="--d:${dly(y)}ms"`;

// The rock's top edge, and the tower's sides (as art.mjs draws them).
const edge = (x) => (x < 13 ? 65.6 + Math.pow((13 - x) / 11.5, 1.6) * 5.9 : x > 27 ? 65.6 + Math.pow((x - 27) / 11.5, 1.6) * 5.9 : 65.6);
const xl = (y) => 14.5 - (y - 27) * 0.0909, xr = (y) => 25.5 + (y - 27) * 0.0909;
const pt = (x, y) => `${f2(x)} ${f2(y)}`;

/* Drawing in the tower's hand: flat fills, two tones a material at most (body and one shadow),
   no line under the hatch's 0.8, no gradients. Every piece that tells a stage apart is at least
   1.5 units on its short side, so it holds at 40 px on the card. Weather on the tower's face is
   clipped to it and the outline is drawn again on top. */

// A closed outline, points clockwise on screen; an edge flagged true bulges outward as a scallop.
function lumpy(pts, k = 0.75) {
  let d = "M" + pt(pts[0][0], pts[0][1]);
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0, b] = pts[i], [x1, y1] = pts[(i + 1) % pts.length];
    if (b) { const kk = k * (0.75 + rnd() * 0.5), dx = x1 - x0, dy = y1 - y0; d += "Q" + pt((x0 + x1) / 2 + dy * kk, (y0 + y1) / 2 - dx * kk) + " " + pt(x1, y1); }
    else d += "L" + pt(x1, y1);
  }
  return d + "Z";
}
// A mass in two tones: the shadow is the whole shape, the body sits up and to the left of it so the
// shadow shows along the lower right.
const mass = (d, cls) => `<path class="${cls}-d" d="${d}"/><path class="${cls}-m" d="${d}" transform="translate(-.4 -.5)"/>`;
const moss = (pts, at, y) => `<g ${P("moss", at, "grow", "wx-moss", y)}>${mass(lumpy(pts), "wx-moss")}</g>`;
// A mound sitting on the ground, from x0 to x1, up to h high at its crest c (0..1 along it).
function mound(x0, x1, h, c, at, n = 5) {
  const top = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, x = x0 + (x1 - x0) * t, s = t < c ? t / c : (1 - t) / (1 - c);
    top.push([x, edge(x) - h * Math.pow(Math.max(0, s), 0.6) * (i && i < n ? 0.9 + rnd() * 0.15 : 0) + 0.15, i < n]);
  }
  const bot = [];
  for (let i = n; i >= 0; i -= 2) { const x = x0 + (x1 - x0) * (i / n); bot.push([x, edge(x) + 0.5, false]); }
  return moss([...top, ...bot.slice(1)], at, top[0][1]);
}
// A solid band of moss up one side of the tower, from yt to the foot: w0 wide at its top, w1 at the
// foot, its inner edge scalloped.
function climb(side, yt, w0, w1, at) {
  const inner = [];
  for (let y = yt + 1.6; y < 65.6; y += 2.2) { const t = (y - yt) / (66 - yt); inner.push([side > 0 ? xr(y) - (w0 + (w1 - w0) * t) : xl(y) + w0 + (w1 - w0) * t, y]); }
  const ex = (y) => (side > 0 ? xr(y) + 1 : xl(y) - 1), last = inner[inner.length - 1][0];
  const top = side > 0 ? xr(yt) - w0 * 0.6 : xl(yt) + w0 * 0.6;
  const pts = side > 0
    ? [[top, yt, false], [ex(yt), yt, false], [ex(66.4), 66.4, false], [last, 66.4, true], ...inner.slice().reverse().map(([x, y]) => [x, y, true])]
    : [[ex(yt), yt, false], [top, yt, true], ...inner.map(([x, y]) => [x, y, true]), [last, 66.4, false], [ex(66.4), 66.4, false]];
  return moss(pts, at, yt + 6);
}

// Stage 1: two mounds at the foot. Stage 2: a solid band up the shaded right side and a third mound.
// Stage 3: a band up the lit left side too; the ivy covers most of it until the first lesson.
const FACE_M = climb(1, 46, 2, 3.4, "m2") + climb(-1, 52, 2, 3, "m3");
const FOOT_M = mound(24, 33, 4.5, 0.4, "m1", 6) + mound(7, 13, 2.5, 0.55, "m1", 4) + mound(30.5, 37, 1.8, 0.35, "m2", 4);

// Ivy as one mass a side, like the moss: it hugs the tower's edge from the foot, 2.5 to 4 units
// wide, scalloped on its inner edge, with a few round leaves on its upper end that break the
// silhouette, and a short stem where it starts.
const IVY_LEAF = "M0 .9C-1.05 .7 -1.1 -.45 0 -.9C1.1 -.45 1.05 .7 0 .9Z";
function ivy(side, yt, at) {
  const o = 0.6, wAt = (y) => 2.5 + 1.5 * (y - yt) / (66 - yt), X = (y) => (side > 0 ? xr(y) : xl(y));
  const inner = [];
  for (let y = yt + 1.8; y < 65.6; y += 2.1) inner.push([X(y) - side * wAt(y), y]);
  const out = (y) => X(y) + side * o, last = [X(66.2) - side * 4, 66.2];
  const pts = side > 0
    ? [[X(yt) - 1.2, yt, false], [out(yt), yt, false], [out(66.2), 66.2, false], [last[0], 66.2, true], ...inner.slice().reverse().map(([x, y]) => [x, y, true])]
    : [[out(yt), yt, false], [X(yt) + 1.2, yt, true], ...inner.map(([x, y]) => [x, y, true]), [last[0], 66.2, false], [out(66.2), 66.2, false]];
  const leaves = [[0.2, -1.1, -25], [1.3, 0.6, 35], [-1.4, 1.4, -40], [0.9, 3.4, 20]]
    .map(([dx, dy, r]) => `<path class="wx-ivy-l" d="${IVY_LEAF}" transform="translate(${f2(X(yt) + side * dx)} ${f2(yt + dy)}) rotate(${side * r}) scale(1)"/>`).join("");
  const stem = `<path class="wx-stem" d="M${pt(X(yt) - side * 0.4, yt + 0.6)}Q${pt(X(yt) + side * 0.4, yt - 0.4)} ${pt(X(yt) + side * 0.3, yt - 1.6)}"/>`;
  return `<g ${P("ivy", at, "grow", "wx-ivy", yt + 8)}>${mass(lumpy(pts, 0.6), "wx-ivy")}${stem}${leaves}</g>`;
}
const IVY = ivy(1, 38, "m3") + ivy(-1, 46, "m3");

/* Paint: chips only on the stripes, biting into a stripe from its top or bottom edge, filled with
   the wall's color, so the stripe looks peeled and the wall shows through. */
const chipD = (cx, cy, r) => { const n = 7; let d = ""; for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2 + rnd() * 0.3, rr = r * (0.8 + rnd() * 0.3); d += (i ? "L" : "M") + pt(cx + Math.cos(a) * rr * 1.25, cy + Math.sin(a) * rr); } return d + "Z"; };
const chip = (cx, cy, r, at) => `<path ${P("rust", at, "flake", "wx-chip", cy)} d="${chipD(cx, cy, r)}"/>`;
// [x, the stripe's edge, r]: stripes run 35 to 41 and 50 to 56.
const PEEL2 = [[17.4, 35, 1.5], [22.6, 41, 1.3], [16.3, 50, 1.4], [21.8, 56, 1.6]];
const PEEL3 = [[22.4, 35, 1.8], [17.6, 41, 1.6], [23.5, 50, 1.2], [18.0, 56, 1.4], [20.1, 35, 1.2], [19.8, 50, 1.7], [24.6, 56, 1.3]];
const PEEL = PEEL2.map(([x, y, r]) => chip(x, y, r, "m2")).join("") + PEEL3.map(([x, y, r]) => chip(x, y, r, "m3")).join("");

/* Rust: one flat stain under the gallery, 1.5 units deep at stage 2 and deeper at stage 3, with two
   streaks that taper as they run down. Flat --rust at 0.75; the taper is in the path. */
const streak = (x, y0, L, w, at) => `<path ${P("rust", at, "drip", "wx-rust", y0)} d="M${pt(x - w / 2, y0)}L${pt(x + w / 2, y0)}C${pt(x + w * 0.4, y0 + L * 0.45)} ${pt(x + w * 0.2, y0 + L * 0.8)} ${pt(x + 0.1, y0 + L)}C${pt(x - w * 0.2, y0 + L * 0.8)} ${pt(x - w * 0.4, y0 + L * 0.45)} ${pt(x - w / 2, y0)}Z"/>`;
const stain = (at, deep) => { const pts = [[14, 26.8, false], [26, 26.8, false]]; for (let x = 26; x > 14.6; x -= 1.8 + rnd() * 0.4) pts.push([x, 27.2 + deep + rnd() * 0.3, true]); pts.push([14, 27.2 + deep, true]); return `<path ${P("rust", at, "drip", "wx-rust", 27)} d="${lumpy(pts, 0.35)}"/>`; };
const RUST = stain("m2", 1.5) + stain("m3", 2.3) + streak(17.2, 29, 4.5, 1.6, "m3") + streak(23.2, 29, 8, 1.7, "m3");

/* The lantern. The lamp's state lives here and nowhere else: fog on the glass with a faint glow
   behind it (stage 1 and 2), a dark lantern with an ember on the lamp's base and one cracked pane
   (stage 3). The glass colors are in weather.css. */
const GLASS = `<rect ${P("glass", "m1", "fade", "wx-fog", 16)} x="15.4" y="12.6" width="9.2" height="8.6"/>
  <rect ${P("light", "m1", "fade", "lh-flick", 16)} x="15.4" y="12.6" width="9.2" height="8.6"/>
  <rect ${P("glass", "m3", "fade", "wx-pane", 14)} x="15.4" y="12.6" width="3.1" height="8.6"/>
  <path ${P("glass", "m3", "fade", "wx-crack", 14)} d="M15.9 13.2L18 20.6"/>
  <ellipse ${P("glass", "e3", "fade", "wx-ember", 16)} cx="20" cy="20.2" rx="1.8" ry=".8"/>`;
/* Mist: two flat, low bands in front of the lower half of the rock, that drift. */
const MIST = `<g class="wx-mist-g">` + [[4, 68.2, 22, 1.8], [15, 70.4, 22, 1.4]]
  .map(([x, y, w, h]) => `<rect ${P("mist", "m3", "drift", "wx-bank", y)} x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}"/>`).join("") + `</g>`;

const WEATHER = `<g class="wx" aria-hidden="true"><g clip-path="url(#wxc-body)">${PEEL}${RUST}${FACE_M}</g><path class="wx-edge" d="M11 65.6L14.5 27H25.5L29 65.6Z"/>${FOOT_M}${IVY}</g>`;
export function lighthouseW({ lit = false } = {}) {
  return lighthouseG({ lit })
    .replace('<g class="lh">', '<g class="lh wxl">')
    .replace('<rect class="lh-ink" x="19.1" y="45"', WEATHER + '<rect class="lh-ink" x="19.1" y="45"')
    .replace('<path class="lh-rail" d="M15.4 12.6h9.2', GLASS + '<path class="lh-rail" d="M15.4 12.6h9.2')
    .replace(/<\/g>\s*$/, MIST + "</g>");
}
// The clip path the weather on the tower's face uses: once per page.
export const DEFS = `<svg class="wx-defs" width="0" height="0" aria-hidden="true" focusable="false"><defs>
<clipPath id="wxc-body" clipPathUnits="userSpaceOnUse"><path d="M11 65.6L14.5 27H25.5L29 65.6Z"/></clipPath>
</defs></svg>`;

/* The CSS that shows each piece. */
function layerCss() {
  let o = "";
  for (const L of LAYERS) for (let s = 1; s <= 3; s++) {
    const on = `[data-wx="${s}"]:not([data-off~="${L}"])`;
    const sel = [];
    for (let m = 1; m <= s; m++) sel.push(`${on} .L-${L}.m${m}`);
    sel.push(`${on} .L-${L}.e${s}`);
    o += `${sel.join(",")}{opacity:var(--o,1);transform:none}\n`;
  }
  return o;
}
export const LAYER_CSS = layerCss();

// Put the weathered lighthouse into the beam. The beam row stays the day's progress and nothing else.
export const weather = (html) => html.replace(/<svg class="bm-lh" width="40" height="72" viewBox="0 0 40 72">([\s\S]*?)<\/svg>/g, (m, g) =>
  `<svg class="bm-lh" width="40" height="72" viewBox="0 0 40 72">${lighthouseW({ lit: g.includes("lh-fire") })}</svg>`);
// After i lessons: the layers of the first i steps, and all of them with the lesson that ends the day.
export const offOf = (stage, i) => (i >= 4 ? HAS[stage] : STEPS[stage].slice(0, i).flat()).join(" ");
export const closeup = (stage, w = 120, extra = "", off = "") => `<span class="wx-close" data-wx="${stage}" data-off="${off}"${extra}><svg width="${w}" height="${(w * 72) / 40}" viewBox="0 0 40 72" aria-hidden="true">${lighthouseW()}</svg></span>`;

/* ---------- The beam's flicker ---------- */
// The beam flickers while it lights a lesson's segment, in the style of the stage the tower is in
// when the lesson is done, and the flicker lasts exactly as long as the segment's light-up. Each
// lesson the tower is one stage better: from stage d, lesson n flickers in stage max(0, d - n + 1).
// Stage 0 is the steady beam. k is [ms, opacity] points, joined linearly: a falter starts once the
// segment is about 80% grown, never goes under 6%, and the light-up ends with a rise to full, so a
// finished lesson is always drawn at full. The cone keeps the style's level (lv) until the next
// lesson; the lantern's fire falters with it at 0.4 + 0.6 x. Within R5's 900 ms from the cone's start.
export const FL = {
  0: { dur: 500, lv: 1, k: [] },
  1: { dur: 600, lv: 0.9, k: [[0, 0.9], [230, 0.9], [300, 0.6], [350, 0.6], [440, 0.9], [480, 0.9], [600, 1]] },
  2: { dur: 720, lv: 0.75, k: [[0, 0.75], [250, 0.75], [305, 0.25], [380, 0.25], [445, 0.75], [485, 0.75], [525, 0.45], [565, 0.45], [605, 0.75], [720, 1]] },
  3: { dur: 840, lv: 0.6, k: [[0, 0.6], [280, 0.6], [345, 0.06], [475, 0.06], [550, 0.6], [585, 0.6], [625, 0.2], [670, 0.2], [725, 0.6], [840, 1]] },
};
export const flk = (d, n) => Math.max(0, d - n + 1);
// Only the cone keeps the last lesson's level, as a variable on it (weather.css).
export function dimBeam(h, d, i) {
  if (i < 1 || i >= 4) return h;
  return h.replace('<i class="bm-cone" style="', `<i class="bm-cone" data-lv style="--lv:${FL[flk(d, i)].lv};`);
}

/* ---------- The days ---------- */
// Days away are days with no activity of any kind: a lesson, Review, reading or any practice
// counts as present (Pavlo, 21 Dec, I7).
// The first day back fits the minutes: 40 in 4 lessons, with a few new words (Pavlo, 22 Dec). The
// line says the time away, and the week shows only the days that counted and today. Numbers per stage are examples for the mock.
const ONLY = [...Array(6).fill(["", "u"]), ["T", "t"]];
export const AWAY = {
  1: { days: 6, week: ONLY },
  2: { days: 9, week: ONLY },
  3: { days: 16, week: ONLY },
};
const nat = S.DAYS.nat;
for (const k of [1, 2, 3]) S.DAYS["back" + k] = { ...nat, ...S.BUSY, week: AWAY[k].week, run: 0, wx: k };
export const CUTS = [0, ...nat.cuts];
export const LIT = "The lighthouse is lit again.";
export const awayLine = (k) => `You were away for ${AWAY[k].days} days. Your words come back little by little, with only a few new ones at first.`;
const note = (t) => `<p class="lc-note" data-sl="note">${t}</p>`;
// One Today: the stage (0 = a normal day, 1..3 = back after that stage), lessons done. wx: true puts
// the stage, the layers the lessons took away and the cone's level on the page, for a frame or a
// view of its own; the weathering mock's live phone keeps them on its view instead.
export function today(day, done, dev = "phone", { wx = false } = {}) {
  let h = S.today(day ? "back" + day : "nat", done, dev);
  const over = done >= nat.total;
  const n = over ? (day ? note(LIT) : "") : day ? note(awayLine(day)) : "";
  if (n) h = h.replace(/(<p class="lc-line[^"]*" data-sl="line">[\s\S]*?<\/p>)/, `$1${n}`);
  h = weather(h).replace(/<b class="bm-step">\d+<\/b>/g, "");
  if (!wx) return h;
  const i = CUTS.indexOf(done);
  return dimBeam(h, day, i).replace('<div class="page">', `<div class="page" data-wx="${day}" data-off="${offOf(day, i)}">`);
}

/* ---------- The first-time note: a small sheet, element 7 ---------- */
export const NOTE = "While you were away, the lighthouse weathered. Each lesson you finish repairs a part of it.";
// live: the weathering mock's phone, which shows and hides it. view: a view of the vision's
// prototype, where the scrim and OK close it as any sheet; its value keeps the label's id unique.
// desk (Stage C, TD-30): on a computer the note is a small dialog in the middle of the window
// (element 7's dialog: the 2 px tower edge, OK at the right), over the sidebar too.
export const firstNote = (live = false, stage = 1, { view = false, desk = false } = {}) => `<div class="dlg-scrim wn-scrim"${live ? " data-wn-scrim hidden" : ""}${view ? " data-close" : ""}></div><div class="sheet wn${desk ? " wn--desk" : ""}" role="dialog" aria-modal="true" aria-labelledby="wn-t${live ? "L" : view ? "V" + view : "S"}"${live ? " data-wn hidden" : ""}>
  <div class="wn-row" data-wx="${stage}" data-off=""${live ? " data-wn-row" : ""}><svg class="wn-lh" width="48" height="86" viewBox="0 0 40 72" aria-hidden="true">${lighthouseW()}</svg><p id="wn-t${live ? "L" : view ? "V" + view : "S"}">${NOTE}</p></div>
  <a class="k-btn k-btn--primary k-btn--lg k-btn--block wn-ok" href="#"${live ? " data-wn-ok" : ""}${view ? ' data-go="today" data-dir="unsheet"' : ""}>OK</a></div>`;

// A still of Lit again as the five amber sparks leave the lantern.
const SPK = [[-21, -10], [-6, -22], [12, -17], [22, -4], [14, 12]];
export const midSparks = (h) => h.replace('<div class="m-beam" aria-hidden="true">', '<div class="m-beam" aria-hidden="true">' + SPK.map(([x, y], i) => `<span class="spark wx-spark ${i % 2 ? "spark--a" : "spark--b"}" style="left:${17.5 + x * 0.8}px;top:${20.4 + y * 0.8}px"></span>`).join(""));
