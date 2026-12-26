// The map of the coast from the app's Today, for About: the country, its four lighthouses and the lane past them.
// Nobody is on their way here, so there is no "You" and no part of the lane is travelled.
import { coastMap, lighthouseG, STOPS } from "./app/art.mjs";

const W = 412;
const K = W / (4.3 * 0.6129);
const at = ([lon, lat]) => [(lon - 3.05) * 0.6129 * K, (53.72 - lat) * K];
const r1 = (v) => +v.toFixed(1);
const map = coastMap({
  width: W,
  states: STOPS.map(() => ({ state: "later" })),
  labels: "short",
  // Further west than the app's frame, so the frame's edge stays outside this wider drawing.
  west: 2,
}).svg;
// The rings and the land draw the same outlines, so each outline is written once and used again.
const outlines = [];
const ground = map
  .slice(map.indexOf('<path class="cm-ring"'), map.indexOf("<text"))
  .replace(/<path ([^>]*?) d="([^"]{200,})"\/>/g, (_, attrs, d) => {
    let i = outlines.indexOf(d);
    if (i < 0) i = outlines.push(d) - 1;
    return `<use href="#v-map-p${i}" ${attrs}/>`;
  });
// The same points, written as steps from the one before: much shorter, and nothing moves.
const short = (n) => String(n / 10).replace(/^(-?)0\./, "$1.");
const steps = (d) =>
  d.replace(/M[^MZ]+/g, (run) => {
    const [first, ...rest] = run
      .slice(1)
      .split("L")
      .map((p) => p.split(" ").map((v) => Math.round(v * 10)));
    let [px, py] = first;
    let out = `M${short(px)} ${short(py)}`;
    let sep = "l";
    for (const [x, y] of rest) {
      if (x === px && y === py) continue;
      for (const v of [short(x - px), short(y - py)]) {
        out += (v[0] === "-" && sep === " " ? "" : sep) + v;
        sep = " ";
      }
      [px, py] = [x, y];
    }
    return out;
  });
const paths = outlines.map((d, i) => `<path id="v-map-p${i}" d="${steps(d)}"/>`).join("");
const lane = map.match(/class="cm-lane"[^>]* d="([^"]+)"/)[1];
const TOWER = 30 / 40;
const water = [
  ["Noordzee", 8, 60, -62],
  ["Waddenzee", 216, 70, -30],
  ["IJsselmeer", 220, 170, -55],
]
  .map(
    ([t, x, y, turn]) =>
      `<text class="cm-water" lang="nl" x="${x}" y="${y}" text-anchor="middle" transform="rotate(${turn} ${x} ${y})">${t}</text>`,
  )
  .join("");
const stops = STOPS.map((s, i) => {
  const [x, y] = at(s.at);
  const ly = y + 2 - 54.6 * TOWER;
  const beam = [
    [-62, 13],
    [46, 10],
  ]
    .map(
      ([l, h]) =>
        `<path class="cm-beam" d="M${r1(x)} ${r1(ly - 1.4)}L${r1(x + l)} ${r1(ly - h)}V${r1(ly + h)}L${r1(x)} ${r1(ly + 1.4)}Z"/>`,
    )
    .join("");
  const tx = r1(x - (i ? 23 : 29));
  return `${beam}<g transform="translate(${r1(x - 20 * TOWER)} ${r1(y - 71.5 * TOWER + 2)}) scale(${TOWER})">${lighthouseG({ lit: true })}</g><text class="co-n" text-anchor="end"><tspan class="co-lv" x="${tx}" y="${r1(ly - 32)}">${s.lv}</tspan><tspan class="co-pl" lang="nl" x="${tx}" y="${r1(ly - 17)}">${s.name}</tspan></text>`;
}).join("");

export const coast = `<svg class="v-map" viewBox="-76 -46 488 496" preserveAspectRatio="xMinYMin slice" aria-hidden="true" focusable="false"><defs><linearGradient id="v-map-f" gradientUnits="userSpaceOnUse" x1="-76" x2="10" y1="0" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff"/></linearGradient><mask id="v-map-m" maskUnits="userSpaceOnUse" x="-76" y="-200" width="900" height="900"><rect x="-76" y="-200" width="900" height="900" fill="url(#v-map-f)"/></mask>${paths}</defs><g mask="url(#v-map-m)">${ground}</g>${water}<path class="cm-lane" d="${lane}"/>${stops}</svg>`;
