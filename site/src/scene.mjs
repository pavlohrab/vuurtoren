// The site's large drawings. They are the app's lighthouse (map/src/art.mjs) at 8 times its size:
// the same outline, bands, lantern and rock, with finer lines and the stairs cut open.
const n = (v) => +v.toFixed(1);
let uid = 0;

// One lighthouse on its own grid: 40 x 72 units, 8 px each. cut: the wall is open on the stairs.
export function tower({ cut = false } = {}) {
  const u = (v) => n(v * 8),
    xl = (y) => 14.5 - (y - 27) * 0.0909,
    xr = (y) => 25.5 + (y - 27) * 0.0909;
  const band = (a, b) =>
    `<path class="t-band" d="M${u(xl(a))} ${u(a)}L${u(xr(a))} ${u(a)}L${u(xr(b))} ${u(b)}L${u(xl(b))} ${u(b)}Z"/>`;
  let shade = "";
  for (let y = 28.4; y < 65; y += 1.15)
    if ((y < 34.6 || y > 41.4) && (y < 49.6 || y > 56.4))
      shade += `M${u(xr(y) - 3.6 - (y - 27) * 0.03)} ${u(y + 0.55)}L${u(xr(y) - 0.25)} ${u(y)}`;
  // The stairs: two flights in the open wall, with Jan on the second one.
  let steps = "",
    sx = 15.7,
    sy = 49;
  for (let i = 0; i < 8; i++) {
    steps += `${i ? "" : `M${u(sx)} ${u(sy)}`}V${u((sy -= 0.42))}H${u((sx += 1.06))}`;
  }
  const stairs = cut
    ? `<rect class="t-cut" x="${u(15.2)}" y="${u(41.9)}" width="${u(9.6)}" height="${u(7.3)}"/>
   <path class="t-ln" d="${steps}"/><path class="t-th" d="M${u(15.7)} ${u(47)}L${u(24.2)} ${u(43.6)}M${u(17.8)} ${u(48.2)}V${u(46.2)}M${u(20)} ${u(47.3)}V${u(45.3)}M${u(22.1)} ${u(46.5)}V${u(44.5)}"/>
   <g class="t-jan"><circle cx="${u(20)}" cy="${u(43)}" r="4.6"/><path d="M${u(20)} ${u(43.7)}V${u(45.6)}M${u(20)} ${u(44.2)}L${u(21.4)} ${u(44.8)}M${u(20)} ${u(44.2)}L${u(18.9)} ${u(45.1)}M${u(20)} ${u(45.6)}L${u(21)} ${u(46.1)}V${u(46.9)}M${u(20)} ${u(45.6)}L${u(19.3)} ${u(47.4)}"/></g>`
    : `<rect class="t-ink" x="${u(19.1)}" y="${u(44.6)}" width="${u(1.8)}" height="${u(3)}"/>`;
  const posts = Array.from(
    { length: 9 },
    (_, i) => `M${u(12.6 + i * 1.85)} ${u(21.2)}V${u(25)}`,
  ).join("");
  return `<g class="t">
  <path class="t-rock" d="M${u(1.5)} ${u(71.5)}C${u(5)} ${u(67.2)} ${u(9)} ${u(65.6)} ${u(13)} ${u(65.6)}H${u(27)}C${u(31)} ${u(65.6)} ${u(35)} ${u(67.2)} ${u(38.5)} ${u(71.5)}Z"/>
  <path class="t-th" d="M36 566l22-22M62 566l30-32M92 568l22-22M216 568l24-26M244 566l22-24M276 566l16-16"/>
  <path class="t-body" d="M${u(11)} ${u(65.6)}L${u(14.5)} ${u(27)}H${u(25.5)}L${u(29)} ${u(65.6)}Z"/>
  ${band(35, 41)}${band(50, 56)}<path class="t-hat" d="${shade}"/>${stairs}
  <rect class="t-ink" x="${u(19.3)}" y="${u(29.6)}" width="${u(1.4)}" height="${u(2.6)}"/>
  <path class="t-door" d="M${u(17.9)} ${u(65.6)}V${u(61.4)}a16.8 16.8 0 0 1 33.6 0V${u(65.6)}Z"/><path class="t-th" d="M160 ${u(59.4)}V${u(65.6)}"/>
  <rect class="t-ink" x="${u(12)}" y="${u(25)}" width="${u(16)}" height="${u(1.7)}"/>
  <path class="t-ink" d="M${u(13.4)} ${u(26.6)}H${u(26.6)}L${u(25.5)} ${u(28)}H${u(14.5)}Z"/>
  <path class="t-ln t-rail" d="M${u(12.6)} ${u(21.2)}H${u(27.4)}${posts}"/><path class="t-th t-rail" d="M${u(12.6)} ${u(23)}H${u(27.4)}"/>
  <rect class="t-fire" x="${u(15.4)}" y="${u(12.6)}" width="${u(9.2)}" height="${u(8.6)}"/><circle class="t-glow" cx="160" cy="${u(16.9)}" r="26"/><circle class="t-core" cx="160" cy="${u(16.9)}" r="16"/>
  <path class="t-ln" d="M${u(15.4)} ${u(12.6)}h${u(9.2)}v${u(8.6)}h-${u(9.2)}zM${u(18.45)} ${u(12.6)}v${u(8.6)}M${u(21.55)} ${u(12.6)}v${u(8.6)}"/>
  <path class="t-ink" d="M${u(14.4)} ${u(12.8)}Q${u(14.6)} ${u(7.4)} ${u(20)} ${u(6.4)}Q${u(25.4)} ${u(7.4)} ${u(25.6)} ${u(12.8)}Z"/>
  <circle class="t-ink" cx="160" cy="${u(4.7)}" r="10.8"/><path class="t-ln t-rail" d="M160 ${u(3.3)}V2"/></g>`;
}

const W = {
  vuurtoren: ["vuurtoren", "lighthouse", 142],
  beklimt: ["beklimt", "climbs", 112],
  trap: ["trap", "stairs", 80],
  eiland: ["eiland", "island", 92],
  zee: ["zee", "sea", 66],
  vuur: ["vuur", "fire", 78],
  toren: ["toren", "tower", 88],
};
// A word label: the Dutch word and its English on a small sheet, with a line to a pin on the thing.
const label = (k, [px, py], [x, y], i, side = "l", z = 1) => {
  const [nl, en, w0] = W[k],
    w = w0 * z,
    ex = side === "l" ? x : side === "r" ? x + w : x + w / 2,
    ey = side === "t" ? y : side === "b" ? y + 58 * z : y + 29 * z;
  return `<g class="lb" data-w="${k}" style="--i:${i}"><path class="lb-line" pathLength="1" d="M${px} ${py}L${ex} ${ey}"/><circle class="lb-pin" cx="${px}" cy="${py}" r="4"/><g class="lb-card"><g transform="translate(${x} ${y}) scale(${z})"><rect width="${w0}" height="58"/><text class="lb-nl" lang="nl" x="13" y="26">${nl}</text><text class="lb-en" x="13" y="46">${en}</text></g></g></g>`;
};

export const wave = (y, step, amp, o, i, W0 = 4320) => {
  let d = `M0 ${y}`;
  for (let x = 0; x < W0; x += step * 2) d += `q${step / 2} -${amp} ${step} 0t${step} 0`;
  return `<path class="sc-wave sc-w${i}" style="opacity:${o}" d="${d}"/>`;
};
const gull = (x, y, s = 1) =>
  `<path class="t-ln" d="M${x} ${y}q${8 * s} -${9 * s} ${16 * s} 0q${8 * s} -${9 * s} ${16 * s} 0"/>`;
const boat = (x, y) =>
  `<g transform="translate(${x} ${y})"><path class="t-body" d="M0 0H98L83 19H14Z"/><path class="t-ln t-rail" d="M49 0V-66"/><path class="t-band sc-sail" d="M53 -60V-7H92Z"/><path class="t-body" d="M45 -52V-7H16Z"/></g>`;
const grass = (x, y) =>
  `<path class="t-th" d="M${x} ${y}l-5 -15M${x + 7} ${y}l1 -18M${x + 14} ${y}l6 -14"/>`;
const house = (x, y) =>
  `<g transform="translate(${x} ${y})"><path class="t-ln" d="M66 -56V-76H78V-46"/><rect class="t-body" x="0" y="-42" width="86" height="46"/><path class="t-band" d="M-9 -41L43 -78L95 -41Z"/><rect class="t-fire" x="14" y="-28" width="18" height="15"/><path class="t-ln" d="M14 -28h18v15h-18zM23 -28v15M52 4V-24H68V4"/></g>`;

// The island of Texel. The tower's middle is x 2160, its lantern y 215 and its foot y 652.
// kind: "hero" (the beam goes to the left, over the title) or "night" (it goes to the right).
export function scene(kind = "hero") {
  const cx = 2160,
    T = 80,
    S = 692,
    g = `bm${++uid}`,
    night = kind === "night";
  const island = night
    ? `M1700 ${S}C1830 672 1930 658 2030 652C2110 648 2210 646 2300 652C2390 658 2470 676 2560 ${S}Z`
    : `M1756 ${S}C1840 676 1890 640 1986 634C2040 631 2080 650 2160 650C2260 650 2310 622 2430 618C2560 614 2640 640 2760 632C2900 624 2980 662 3110 ${S}Z`;
  const beams = night
    ? `<path class="sc-beam sc-beam--r" fill="url(#${g}r)" d="M${cx + 30} 196L4320 -190V640L${cx + 30} 234Z"/>`
    : `<path class="sc-beam sc-beam--l" fill="url(#${g}l)" d="M${cx - 30} 196L0 -190V640L${cx - 30} 234Z"/><path class="sc-beam sc-beam--b" fill="url(#${g}r)" d="M${cx + 30} 196L${cx + 1000} 60V370L${cx + 30} 234Z"/>`;
  const stop = (a, b) =>
    `<stop offset="0" style="stop-color:var(--beam-c);stop-opacity:${a}"/><stop offset="1" style="stop-color:var(--beam-c);stop-opacity:${b}"/>`;
  const far = night
    ? ""
    : `<g class="sc-gulls">${gull(1900, 380)}${gull(1950, 356, 0.7)}${gull(2560, 330)}${gull(2650, 300, 0.7)}</g>${house(2400, 616)}${grass(2330, 632)}${grass(2620, 634)}${grass(1930, 642)}${grass(2540, 622)}`;
  const labels = night
    ? `<g class="lbs lbs--wide">${label("vuur", [cx - 24, 212], [cx - 200, 150], 0, "r")}${label("toren", [cx - 34, 500], [cx - 214, 470], 1, "r")}</g><g class="lbs lbs--small">${label("vuur", [cx - 24, 212], [cx - 205, 140], 0, "r", 1.35)}${label("toren", [cx - 34, 500], [cx - 216, 462], 1, "r", 1.35)}</g>`
    : `<g class="lbs lbs--wide">${label("vuurtoren", [cx + 50, 330], [cx + 126, 292], 0)}${label("beklimt", [cx + 6, 426], [cx + 124, 408], 1)}${label("trap", [cx - 26, 470], [cx - 172, 470], 2, "r")}${label("eiland", [2352, 634], [2284, 520], 3, "b")}${label("zee", [1850, 722], [1800, 590], 4, "b")}</g>
       <g class="lbs lbs--small">${label("vuurtoren", [cx + 48, 312], [cx + 66, 236], 0, "l", 1.7)}${label("beklimt", [cx + 6, 426], [cx + 84, 366], 1, "l", 1.7)}${label("trap", [cx - 26, 470], [cx - 226, 356], 2, "r", 1.7)}</g>`;
  return `<svg class="sc sc--${kind}" viewBox="0 0 4320 860" width="4320" height="860" aria-hidden="true" focusable="false">
  <defs><linearGradient id="${g}l" gradientUnits="userSpaceOnUse" x1="${cx}" x2="${cx - 1300}" y1="0" y2="0">${stop(0.8, 0.2)}</linearGradient><linearGradient id="${g}r" gradientUnits="userSpaceOnUse" x1="${cx}" x2="${cx + (night ? 1500 : 620)}" y1="0" y2="0">${night ? '<stop offset="0" style="stop-color:var(--beam-c);stop-opacity:.75"/><stop offset=".24" style="stop-color:var(--beam-c);stop-opacity:.24"/><stop offset="1" style="stop-color:var(--beam-c);stop-opacity:.05"/>' : stop(0.55, 0)}</linearGradient></defs>
  ${beams}
  <rect class="sc-sea" x="0" y="${S}" width="4320" height="${night ? 700 : 200}"/>
  ${far}<path class="sc-land" d="${island}"/>
  <g transform="translate(${cx - 160} ${T})">${tower({ cut: !night })}</g>
  ${wave(S, 15, 6, 0.9, 1)}${wave(S + 26, 22, 6, 0.6, 2)}${wave(S + 56, 30, 7, 0.45, 3)}${wave(S + 92, 38, 8, 0.32, 4)}${wave(S + 132, 46, 8, 0.22, 5)}
  ${night ? boat(2334, 752) : boat(2384, 738)}
  ${labels}</svg>`;
}
