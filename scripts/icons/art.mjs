/**
 * The one drawing of the icon, a striped lighthouse, and the SVG text of every shape it takes.
 * scripts/icons/make.mjs makes all the icon files from here, so run it after a change.
 */

export const PAPER = {
  bg: "#f3ead9",
  wall: "#fffaf0",
  ink: "#4a382b",
  fire: "#e79a3c",
  beam: "#e79a3c",
};
export const NIGHT = {
  bg: "#1d1815",
  wall: "#f3e9d8",
  ink: "#8a6a50",
  fire: "#ffcc76",
  beam: "#f0aa4c",
};

// One 108 grid, as Android's adaptive icon. Everything but the beam is inside the circle of 66 in
// its middle, which no launcher cuts off.
const n = (v) => +v.toFixed(2);
/** The tower's left and right edge at the height y. */
const xl = (y) => 42.6 - (y - 46) * 0.11;
const xr = (y) => 59.4 + (y - 46) * 0.11;
/** The part of the tower between the heights a and b. */
const body = (a, b) => `M${n(xl(a))} ${a}H${n(xr(a))}L${n(xr(b))} ${b}H${n(xl(b))}Z`;
/** A wall stripe, inside the ink edge of the tower. */
const stripe = (a, b) =>
  `M${n(xl(a) + 2.6)} ${a}H${n(xr(a) - 2.6)}L${n(xr(b) - 2.6)} ${b}H${n(xl(b) + 2.6)}Z`;

const ROOF = "M40.4 32.6C41.4 27.6 45 25 49 24.2V22.6H53V24.2C57 25 60.6 27.6 61.6 32.6Z";
const BASE = "M35.6 80.6C38.4 77.2 41 76 44 76H58C61 76 63.6 77.2 66.4 80.6Z";
const RAIL = "M38.6 42.4H63.4V47.4H38.6Z";

/** The beam, cut straight where a box ends at x = e. */
const beam = (e) => `M56 36L${n(e)} ${n(36 - (e - 56) * 0.25)}V${n(41 + (e - 56) * 0.25)}L56 41Z`;

/** The drawing with its beam cut at x = e. */
const cut = (e) => [
  { d: beam(e), part: "beam" },
  { d: body(46, 78), part: "ink" },
  { d: stripe(47, 54.5) + stripe(62, 69.5), part: "wall" },
  { d: "M42.6 31H59.4V43H42.6Z", part: "ink" },
  { d: "M45.4 33H56.6V42.6H45.4Z", part: "fire" },
  { d: RAIL, part: "ink" },
  { d: ROOF, part: "ink" },
  { d: BASE, part: "ink" },
];

export const shapes = cut(108);

/** The mark's box inside the app: the tower's height, and the beam as far as that box goes. */
export const LOGO_BOX = "33 21 61 61";
export const logoShapes = cut(33 + 61);

/** One color: the lantern is a frame (its hole needs even-odd) and the walls are left open. */
export const monoShapes = [
  { d: ROOF },
  { d: "M43 34.6H59V42.4H43ZM46.6 34.6V42.4H55.4V34.6Z", evenOdd: true },
  { d: "M63.6 35.4L108 24.5V52.5L63.6 41.6Z" },
  { d: RAIL },
  { d: body(55, 62.5) },
  { d: body(70, 78) },
  {
    d:
      `M${n(xl(47))} 47H${n(xl(47) + 2.6)}L${n(xl(78) + 2.6)} 78H${n(xl(78))}Z` +
      `M${n(xr(47))} 47H${n(xr(47) - 2.6)}L${n(xr(78) - 2.6)} 78H${n(xr(78))}Z`,
  },
  { d: BASE },
];

/** "vuurtoren" in Literata Medium (opsz 36), in outlines, on a height of 64 with its baseline at 60.5. */
export const word = {
  d: "M10.16 60.5 3.32 42.93Q3.01 42.12 2.8 41.69Q2.58 41.26 2.28 41.02Q1.98 40.78 1.38 40.65L0 40.31L0.3 38.5H11.32V40.27L9.39 40.52Q8.57 40.61 8.37 41.08Q8.18 41.56 8.61 42.68L13.56 56.37H13.78L18.56 42.93Q18.94 41.94 18.77 41.36Q18.6 40.78 17.57 40.57L15.84 40.22L16.19 38.5H24.63V40.27L23.12 40.57Q22.34 40.74 21.98 41.15Q21.61 41.56 21.1 42.89L14.55 60.5ZM35.99 61.1Q32.63 61.1 30.87 59.21Q29.1 57.31 29.1 53.7V43.36Q29.1 41.86 28.85 41.36Q28.59 40.87 27.64 40.74L25.96 40.48L26.18 38.72L33.54 38.24L34.01 38.54V52.84Q34.01 54.77 34.38 55.94Q34.74 57.1 35.56 57.62Q36.38 58.13 37.8 58.13Q39.39 58.13 40.56 57.44Q41.72 56.75 42.34 55.48Q42.97 54.21 42.97 52.49V43.36Q42.97 41.86 42.73 41.36Q42.49 40.87 41.55 40.74L39.87 40.48L40.13 38.72L47.44 38.24L47.87 38.54V56.41Q47.87 57.49 48.18 57.9Q48.48 58.3 49.3 58.43L51.28 58.73V60.5L43.83 60.8L43.27 57.14H43.14Q42.19 58.48 41.14 59.36Q40.08 60.24 38.83 60.67Q37.59 61.1 35.99 61.1ZM63.37 61.1Q60.02 61.1 58.25 59.21Q56.49 57.31 56.49 53.7V43.36Q56.49 41.86 56.23 41.36Q55.97 40.87 55.02 40.74L53.34 40.48L53.56 38.72L60.92 38.24L61.39 38.54V52.84Q61.39 54.77 61.76 55.94Q62.13 57.1 62.94 57.62Q63.76 58.13 65.18 58.13Q66.77 58.13 67.94 57.44Q69.1 56.75 69.72 55.48Q70.35 54.21 70.35 52.49V43.36Q70.35 41.86 70.11 41.36Q69.87 40.87 68.93 40.74L67.25 40.48L67.51 38.72L74.83 38.24L75.26 38.54V56.41Q75.26 57.49 75.56 57.9Q75.86 58.3 76.68 58.43L78.66 58.73V60.5L71.21 60.8L70.65 57.14H70.52Q69.57 58.48 68.52 59.36Q67.46 60.24 66.22 60.67Q64.97 61.1 63.37 61.1ZM81.93 60.5V58.73L83.87 58.43Q84.56 58.3 84.77 57.9Q84.99 57.49 84.99 56.37V43.41Q84.99 41.94 84.73 41.41Q84.47 40.87 83.52 40.74L81.5 40.48L81.76 38.72L88.73 38.24L89.16 38.54L89.51 42.59H89.59Q90.71 40.31 92.39 39.1Q94.07 37.9 96.05 37.9Q98.16 37.9 99.41 39.06Q100.66 40.22 100.66 42.12Q100.66 43.19 100.31 43.99Q99.97 44.79 99.26 45.22Q98.55 45.65 97.51 45.65Q96.18 45.65 95.49 45.09Q94.8 44.53 94.8 43.62Q94.8 43.24 94.93 42.85Q95.06 42.46 95.3 41.94Q95.53 41.43 95.92 40.78Q94.93 40.35 93.88 40.67Q92.82 41 91.92 41.86Q91.01 42.72 90.45 44.01Q89.89 45.3 89.89 46.81V56.45Q89.89 57.44 90.09 57.83Q90.28 58.22 91.01 58.3L94.5 58.78V60.5ZM111.55 61.1Q109.61 61.1 108.3 60.44Q106.99 59.77 106.32 58.33Q105.65 56.88 105.65 54.64V40.78H102.47V38.93Q104.1 38.76 105.14 38Q106.17 37.25 106.73 35.68Q107.29 34.11 107.5 31.61L110.04 31.27L110.56 31.53V38.5H116.97V40.78H110.56V54.09Q110.56 55.94 111.23 56.84Q111.89 57.74 113.44 57.74Q114.48 57.74 115.49 57.38Q116.5 57.01 117.41 56.28L118.31 57.66Q116.97 59.29 115.3 60.2Q113.62 61.1 111.55 61.1ZM130.92 61.1Q127.61 61.1 125.18 59.77Q122.74 58.43 121.45 55.94Q120.16 53.44 120.16 50Q120.16 46.16 121.54 43.47Q122.92 40.78 125.5 39.34Q128.08 37.9 131.57 37.9Q134.76 37.9 137.12 39.21Q139.49 40.52 140.78 43Q142.07 45.47 142.07 48.96Q142.07 52.66 140.72 55.4Q139.36 58.13 136.86 59.62Q134.37 61.1 130.92 61.1ZM131.53 58.82Q133.29 58.82 134.45 57.87Q135.62 56.93 136.2 54.95Q136.78 52.97 136.78 49.95Q136.78 47.45 136.37 45.6Q135.96 43.75 135.19 42.55Q134.41 41.34 133.33 40.74Q132.26 40.14 130.84 40.14Q129.12 40.14 127.91 41.02Q126.7 41.9 126.06 43.8Q125.41 45.69 125.41 48.7Q125.41 52.06 126.17 54.32Q126.92 56.58 128.28 57.7Q129.63 58.82 131.53 58.82ZM145.65 60.5V58.73L147.59 58.43Q148.27 58.3 148.49 57.9Q148.7 57.49 148.7 56.37V43.41Q148.7 41.94 148.45 41.41Q148.19 40.87 147.24 40.74L145.22 40.48L145.48 38.72L152.45 38.24L152.88 38.54L153.23 42.59H153.31Q154.43 40.31 156.11 39.1Q157.79 37.9 159.77 37.9Q161.88 37.9 163.13 39.06Q164.38 40.22 164.38 42.12Q164.38 43.19 164.03 43.99Q163.69 44.79 162.98 45.22Q162.27 45.65 161.23 45.65Q159.9 45.65 159.21 45.09Q158.52 44.53 158.52 43.62Q158.52 43.24 158.65 42.85Q158.78 42.46 159.02 41.94Q159.25 41.43 159.64 40.78Q158.65 40.35 157.59 40.67Q156.54 41 155.64 41.86Q154.73 42.72 154.17 44.01Q153.61 45.3 153.61 46.81V56.45Q153.61 57.44 153.81 57.83Q154 58.22 154.73 58.3L158.22 58.78V60.5ZM176.56 61.1Q173.37 61.1 171.03 59.75Q168.68 58.39 167.43 55.87Q166.18 53.35 166.18 49.91Q166.18 46.16 167.54 43.47Q168.9 40.78 171.35 39.34Q173.8 37.9 177.03 37.9Q179.57 37.9 181.42 38.87Q183.28 39.83 184.31 41.6Q185.34 43.36 185.34 45.78Q185.34 46.59 185.23 47.52Q185.13 48.45 184.91 49.39H171.39Q171.39 52.06 172.21 53.87Q173.03 55.68 174.51 56.58Q176 57.49 177.98 57.49Q179.75 57.49 181.32 56.86Q182.89 56.24 184.35 54.9L185.6 56.19Q184.01 58.56 181.68 59.83Q179.36 61.1 176.56 61.1ZM171.39 47.33H180.35Q180.43 46.85 180.46 46.34Q180.48 45.82 180.48 45.26Q180.48 42.46 179.53 41.17Q178.58 39.88 176.6 39.88Q175.1 39.88 174 40.67Q172.9 41.47 172.23 43.13Q171.57 44.79 171.39 47.33ZM188.79 60.5V58.78L190.72 58.43Q191.41 58.35 191.63 57.94Q191.84 57.53 191.84 56.37V43.36Q191.84 41.86 191.59 41.34Q191.33 40.82 190.38 40.74L188.36 40.48L188.61 38.72L195.68 38.24L196.15 38.54L196.32 42.5H196.45Q197.53 40.35 199.53 39.12Q201.53 37.9 203.9 37.9Q206.22 37.9 207.77 38.76Q209.32 39.62 210.12 41.28Q210.92 42.93 210.92 45.35V56.71Q210.92 57.66 211.17 58.02Q211.43 58.39 212.25 58.48L214.14 58.78V60.5H203.04V58.82L204.76 58.52Q205.53 58.39 205.77 58.02Q206.01 57.66 206.01 56.71V46.16Q206.01 44.23 205.64 43.09Q205.28 41.94 204.41 41.43Q203.55 40.91 202.09 40.91Q200.54 40.91 199.31 41.6Q198.09 42.29 197.42 43.58Q196.75 44.87 196.75 46.64V56.58Q196.75 57.53 196.95 57.92Q197.14 58.3 197.78 58.43L199.85 58.82V60.5Z",
  width: 214.14,
};

const svg = (viewBox, width, height, inner) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" width="${width}" height="${height}">${inner}</svg>\n`;

const paths = (list, colors) =>
  list.map((s) => `<path fill="${colors[s.part]}" d="${s.d}"/>`).join("");

/** The icon on its paper. `corner` is a share of the box's width, and 0 gives a full square. */
export function tile(colors, { box = [18, 18, 72, 72], corner = 0.22, size = 512 } = {}) {
  const [x, y, w, h] = box;
  const rect = `x="${x}" y="${y}" width="${w}" height="${h}"${corner ? ` rx="${n(corner * w)}"` : ""}`;
  const drawing = paths(cut(x + w), colors);
  // The beam reaches the edge, so a round corner has to cut it.
  const inner = corner
    ? `<clipPath id="tile"><rect ${rect}/></clipPath><rect ${rect} fill="${colors.bg}"/>` +
      `<g clip-path="url(#tile)">${drawing}</g>`
    : `<rect ${rect} fill="${colors.bg}"/>${drawing}`;
  return svg(box.join(" "), size, size, inner);
}

/** The browser tab's icon, drawn on a 16 grid so that at 16 px every edge lies on a pixel. */
export function tab({ bg, wall, ink, fire, beam: light }, size = 16) {
  const r = (x, y, w, h, fill) =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`;
  return svg(
    "0 0 16 16",
    size,
    size,
    `<rect width="16" height="16" rx="3" fill="${bg}"/>` +
      `<path fill="${light}" d="M10 4H12V3H14V2H16V8H14V7H12V6H10Z"/>` +
      `<path fill="${ink}" d="M6 1H10V2H11V3H5V2H6Z"/>` +
      r(5, 3, 6, 3, ink) +
      r(6, 3, 4, 3, fire) +
      r(4, 6, 8, 1, ink) +
      r(5, 7, 6, 7, ink) +
      r(6, 7, 4, 2, wall) +
      r(6, 11, 4, 2, wall) +
      r(3, 14, 10, 1, ink),
  );
}

/** The drawing with no background. With `night`, the file takes those colors on a dark system. */
export function bare(colors, { box = [18, 18, 72, 72], size = 512, night } = {}) {
  const [x, , w] = box;
  const list = cut(x + w);
  if (!night) return svg(box.join(" "), size, size, paths(list, colors));
  const rules = (c) => ["ink", "wall", "fire", "beam"].map((p) => `.${p}{fill:${c[p]}}`).join("");
  return svg(
    box.join(" "),
    size,
    size,
    `<style>${rules(colors)}@media (prefers-color-scheme:dark){${rules(night)}}</style>` +
      list.map((s) => `<path class="${s.part}" d="${s.d}"/>`).join(""),
  );
}

/** One color, `currentColor`. */
export function mono(size = 512) {
  const inner = monoShapes
    .map((s) => `<path${s.evenOdd ? ' fill-rule="evenodd"' : ""} d="${s.d}"/>`)
    .join("");
  return svg("18 18 72 72", size, size, `<g fill="currentColor">${inner}</g>`);
}

/** The mark beside the word, for docs/images/logo-*.svg, in the frame the word has always had. */
export function lockup(colors, wordInk) {
  return svg(
    "1 5 287.14 57.5",
    600,
    120,
    `<g transform="translate(-30.5 -15.26) scale(.94)">${paths(cut(96), colors)}</g>` +
      `<path fill="${wordInk}" transform="translate(72)" d="${word.d}"/>`,
  );
}
