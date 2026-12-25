// The drawings, each drawn once: the lighthouse, the day's beam, the route strip, the coast map
// and the stamp. All strokes and fills are the app's tokens, so light and dark follow the theme.
let uid = 0;
const id = (p) => `${p}${++uid}`;

/* ---------- The lighthouse (40 x 72) ---------- */
// lit: the lantern burns. tone: "ink" (default) or "faint" (a stop not reached yet).
export function lighthouseG({ lit = false, tone = "ink" } = {}) {
  const k = tone === "faint" ? ' class="lh lh--faint"' : ' class="lh"';
  const xl = (y) => (14.5 - (y - 27) * 0.0909).toFixed(2);
  const xr = (y) => (25.5 + (y - 27) * 0.0909).toFixed(2);
  const band = (a, b) => `<path class="lh-band" d="M${xl(a)} ${a}L${xr(a)} ${a}L${xr(b)} ${b}L${xl(b)} ${b}Z"/>`;
  return `<g${k}>
  <path class="lh-rock" d="M1.5 71.5C5 67.2 9 65.6 13 65.6H27C31 65.6 35 67.2 38.5 71.5Z"/>
  <path class="lh-hatch" d="M5.5 70.6l3.2-3M9.6 70.8l3.4-3.8M27 70.8l3.4-3.8M31.3 70.6l3.2-3"/>
  <path class="lh-body" d="M11 65.6L14.5 27H25.5L29 65.6Z"/>
  ${band(35, 41)}${band(50, 56)}
  <path class="lh-line" d="M18.2 65.6V61.6a1.8 1.8 0 0 1 3.6 0V65.6"/>
  <rect class="lh-ink" x="19.1" y="45" width="1.8" height="2.8"/>
  <rect class="lh-ink" x="12" y="25" width="16" height="2.2"/>
  <path class="lh-rail" d="M12.6 21.2H27.4M12.6 21.2V25M16.3 21.2V25M20 21.2V25M23.7 21.2V25M27.4 21.2V25"/>
  <rect class="${lit ? "lh-fire" : "lh-glass"}" x="15.4" y="12.6" width="9.2" height="8.6"/>
  ${lit ? '<circle class="lh-core" cx="20" cy="16.9" r="2.6"/>' : ""}
  <path class="lh-rail" d="M15.4 12.6h9.2v8.6h-9.2zM18.5 12.6v8.6M21.5 12.6v8.6"/>
  <path class="lh-ink" d="M14.4 12.8Q14.6 7.4 20 6.4Q25.4 7.4 25.6 12.8Z"/>
  <circle class="lh-ink" cx="20" cy="4.7" r="1.35"/>
  <path class="lh-line" d="M20 3.3V1"/>
</g>`;
}
export function lighthouse({ lit = false, tone = "ink", w = 40, cls = "" } = {}) {
  return `<svg class="m-lh ${cls}" width="${w}" height="${(w * 72) / 40}" viewBox="0 0 40 72" aria-hidden="true">${lighthouseG({ lit, tone })}</svg>`;
}

/* ---------- The day's beam ---------- */
// lessons: [{n, step}] item counts per lesson in order; done: items answered today.
// Fluid: the track runs from x 50 to the right edge of the card's content box at any width. Each
// lesson is a flex segment as long as its items (3 px between lessons, 7 px where a step ends); a
// step's number sits under its first segment. The cone starts at the lantern (glass edge x 24,
// lantern centre y 23, half-height 2.2) and ends where the last done fill ends; its end
// half-height grows with the day from 4 to 8 px, so it stays clear of the step numbers.
// The cone's end is a calc() of the same flex numbers, so it lands on the fill's end at any width.
// A segment weighs its items, at least 3, so a 1- or 2-item lesson still reads (about 12 px on a phone).
export function beam({ lessons, done, lit }) {
  const wt = (l) => Math.max(3, l.n);
  const total = lessons.reduce((s, l) => s + wt(l), 0);
  const gapOf = (i) => (!i ? 0 : lessons[i].step !== lessons[i - 1].step ? 7 : 3);
  const G = lessons.reduce((s, _, i) => s + gapOf(i), 0);
  let acc = 0, accW = 0, gBefore = 0, endG = 0, endItems = 0, segs = "";
  lessons.forEach((l, i) => {
    gBefore += gapOf(i);
    const f = Math.max(0, Math.min(1, (done - acc) / l.n));
    const label = !i || l.step !== lessons[i - 1].step ? `<b class="bm-step">${l.step}</b>` : "";
    segs += `<span class="bm-seg" style="flex:${wt(l)} 1 0;margin-left:${gapOf(i)}px"><i class="bm-fill" style="--f:${+f.toFixed(4)}"></i>${label}</span>`;
    if (f > 0) { endG = gBefore; endItems = accW + wt(l) * f; }
    acc += l.n; accW += wt(l);
  });
  const on = lit ?? done > 0;
  const frac = endItems / total;
  const half = 4 + 4 * frac;
  const cone = on && done > 0
    ? `<i class="bm-cone" style="top:${(23 - half).toFixed(1)}px;height:${(2 * half).toFixed(1)}px;width:calc(${26 + endG}px + (100% - ${50 + G}px) * ${frac.toFixed(4)})"></i>`
    : "";
  return `<div class="m-beam" aria-hidden="true">${cone}<svg class="bm-lh" width="40" height="72" viewBox="0 0 40 72">${lighthouseG({ lit: on })}</svg><span class="bm-track">${segs}</span></div>`;
}

/* ---------- The route, folded: four lighthouses on the shore ---------- */
// stops: [{lv, state: "lit"|"next"|"later"}]; f: how far along to the next stop (0..1).
export function routeStrip({ stops, width = 340, f = 0 }) {
  const H = 96, shore = 62;
  const xs = stops.map((_, i) => 28 + (i * (width - 56)) / (stops.length - 1));
  let waves = "";
  for (let r = 0; r < 4; r++) {
    const y = 14 + r * 9;
    let d = `M0 ${y}`;
    for (let x = 0; x < width; x += 16) d += ` q4 -2.4 8 0 t8 0`;
    waves += `<path class="rs-wave" style="opacity:${0.55 - r * 0.1}" d="${d}"/>`;
  }
  const sd = `M0 ${shore}C${width * 0.2} ${shore - 4} ${width * 0.35} ${shore + 3} ${width * 0.5} ${shore}S${width * 0.8} ${shore - 3} ${width} ${shore + 1}`;
  const land = `<path class="rs-land" d="${sd}V${H}H0Z"/><path class="rs-shore" d="${sd}"/>`;
  const cur = stops.findIndex((s) => s.state === "next");
  const reachX = cur > 0 ? xs[cur - 1] + (xs[cur] - xs[cur - 1]) * f : cur === 0 ? 6 + (xs[0] - 6) * f : xs[xs.length - 1];
  let towers = "";
  stops.forEach((s, i) => {
    const w = 22, h = (w * 72) / 40;
    const x = xs[i] - w / 2, y = shore + 3 - h;
    const beamG = s.state === "lit" ? `<path class="rs-beam" d="M${xs[i] + 2} ${y + 8.5}L${xs[i] + 26} ${y}V${y + 17}Z"/><path class="rs-beam" d="M${xs[i] - 2} ${y + 8.5}L${xs[i] - 22} ${y + 1.5}V${y + 15.5}Z"/>` : "";
    towers += `${beamG}<g transform="translate(${x} ${y}) scale(${w / 40})">${lighthouseG({ lit: s.state === "lit", tone: s.state === "later" ? "faint" : "ink" })}</g>`;
    towers += `<text class="rs-lv ${s.state === "next" ? "rs-lv--next" : s.state === "later" ? "rs-lv--later" : ""}" x="${xs[i]}" y="${H - 6}" text-anchor="middle">${s.lv}</text>`;
  });
  const ty = shore + 12;
  return `<svg class="m-strip" width="${width}" height="${H}" viewBox="0 0 ${width} ${H}" aria-hidden="true">
  ${waves}${land}
  <path class="rs-track" d="M6 ${ty}H${width - 6}"/>
  <path class="rs-done" d="M6 ${ty}H${reachX.toFixed(1)}"/>
  <circle class="rs-you" cx="${reachX.toFixed(1)}" cy="${ty}" r="3.6"/>
  ${towers}
</svg>`;
}

/* ---------- The coast map ---------- */
const LON0 = 3.05, LAT0 = 53.72, COS = 0.6129;
const pj = ([lon, lat], k) => [((lon - LON0) * COS * k), ((LAT0 - lat) * k)];
const thin = (pts, k) => { const out = [pts[0]]; const lim = 1.2 / k; for (const p of pts.slice(1)) { const q = out[out.length - 1]; if (Math.hypot((p[0] - q[0]) * COS, p[1] - q[1]) >= lim) out.push(p); } return out; };
const P = (pts, k, close = true) => "M" + thin(pts, k).map((p) => pj(p, k).map((v) => v.toFixed(1)).join(" ")).join("L") + (close ? "Z" : "");
// Natural Earth 1:10m (public domain): the Netherlands, its neighbours and the IJsselmeer.
import fs from "fs";
const GEO = JSON.parse(fs.readFileSync(new URL("./geo.json", import.meta.url), "utf8"));
// Keep the neighbours inside the frame: points outside it are clamped to its edge.
const clampRing = (r) => r.map(([x, y]) => [Math.min(7.8, Math.max(2.6, x)), Math.min(54.1, Math.max(50.3, y))]).filter((p, i, a) => !i || p[0] !== a[i - 1][0] || p[1] !== a[i - 1][1]);
GEO.abroad = GEO.abroad.map(clampRing);
// The stops: real lighthouses on the coast, south to north.
export const STOPS = [
  { lv: "A1", name: "Westkapelle", at: [3.448, 51.529], lane: [3.3, 51.55] },
  { lv: "A2", name: "Scheveningen", at: [4.264, 52.107], lane: [4.12, 52.14] },
  { lv: "B1", name: "Egmond aan Zee", at: [4.617, 52.617], lane: [4.48, 52.64] },
  { lv: "B2", name: "Terschelling", at: [5.217, 53.362], lane: [5.15, 53.445] },
];
const LANE = [[3.12, 51.38], [3.3, 51.55], [3.55, 51.75], [3.82, 51.93], [4.12, 52.14], [4.36, 52.4], [4.48, 52.64], [4.55, 52.93], [4.62, 53.2], [4.92, 53.4], [5.15, 53.445]];

// stops: [{state: "lit"|"next"|"later", stamp}], f: how far from the last lit stop to the next.
// sel: index of a selected stop (its sheet is open). labels: "full" | "short".
export function coastMap({ width = 360, states, f = 0, sel = -1, labels = "full" }) {
  const k = width / ((7.35 - LON0) * COS);
  const height = Math.round((LAT0 - 50.72) * k);
  const sea = P([[2.5, 54], [8, 54], [8, 50], [2.5, 50]], k);
  const coastPaths = GEO.nl.map((r) => P(r, k)).join("");
  const abroad = GEO.abroad.map((r) => P(r, k)).join("");
  const lakes = GEO.lakes.map((l) => P(l.ring, k)).join("");
  let rings = "";
  const gap = Math.max(2.6, width / 150);
  for (let i = 6; i >= 1; i--) {
    const op = (0.95 - i * 0.12).toFixed(2);
    rings += `<path class="cm-ring" style="opacity:${op}" stroke-width="${(2 * i * gap + 0.9).toFixed(1)}" d="${coastPaths}${abroad}"/>`;
    rings += `<path class="cm-sea-st" stroke-width="${(2 * i * gap - 0.9).toFixed(1)}" d="${coastPaths}${abroad}"/>`;
  }
  // The sea lane: travelled part solid, the rest dashed.
  const lanePts = LANE.map((p) => pj(p, k));
  const seg = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const stopIdx = STOPS.map((s) => LANE.findIndex((p) => p[0] === s.lane[0] && p[1] === s.lane[1]));
  const cur = states.findIndex((s) => s.state === "next");
  const fromI = cur <= 0 ? 0 : stopIdx[cur - 1];
  const toI = cur < 0 ? lanePts.length - 1 : stopIdx[cur];
  // walk f of the way from fromI to toI
  let total = 0;
  for (let i = fromI; i < toI; i++) total += seg(lanePts[i], lanePts[i + 1]);
  let want = total * f, done = [...lanePts.slice(0, fromI + 1)], you = lanePts[fromI];
  for (let i = fromI; i < toI && want > 0; i++) {
    const l = seg(lanePts[i], lanePts[i + 1]);
    if (want >= l) { done.push(lanePts[i + 1]); want -= l; you = lanePts[i + 1]; }
    else { const t = want / l; you = [lanePts[i][0] + (lanePts[i + 1][0] - lanePts[i][0]) * t, lanePts[i][1] + (lanePts[i + 1][1] - lanePts[i][1]) * t]; done.push(you); want = 0; }
  }
  const curve = (pts) => {
    let d = `M${pts[0][0].toFixed(1)} ${pts[0][1].toFixed(1)}`;
    for (let i = 1; i < pts.length; i++) {
      const p0 = pts[i - 2] || pts[i - 1], p1 = pts[i - 1], p2 = pts[i], p3 = pts[i + 1] || p2;
      const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6], c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
      d += `C${c1[0].toFixed(1)} ${c1[1].toFixed(1)} ${c2[0].toFixed(1)} ${c2[1].toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
    }
    return d;
  };
  const lw = Math.max(18, width / 17);
  let towers = "", tags = "";
  STOPS.forEach((s, i) => {
    const st = states[i];
    const [x, y] = pj(s.at, k);
    const h = (lw * 72) / 40;
    const tx = x - lw / 2, ty = y - h + lw * 0.1;
    const lantern = [x, ty + (17 * lw) / 40];
    if (st.state === "lit")
      towers += `<path class="cm-beam" d="M${lantern[0] + 2} ${lantern[1]}L${lantern[0] - lw * 2.6} ${lantern[1] - lw * 0.75}V${lantern[1] + lw * 0.75}Z"/><path class="cm-beam" d="M${lantern[0] - 2} ${lantern[1]}L${lantern[0] + lw * 1.6} ${lantern[1] - lw * 0.5}V${lantern[1] + lw * 0.5}Z"/>`;
    if (i === sel) towers += `<rect class="cm-sel" x="${tx - 5}" y="${ty - 5}" width="${lw + 10}" height="${h + 6}"/>`;
    towers += `<g transform="translate(${tx.toFixed(1)} ${ty.toFixed(1)}) scale(${(lw / 40).toFixed(3)})">${lighthouseG({ lit: st.state === "lit", tone: st.state === "later" ? "faint" : "ink" })}</g>`;
    // labels sit on the land side (east) of each lighthouse
    const fs = Math.max(11, Math.min(15, width / 34));
    const lx = x + lw * 0.75, ly = y - h * 0.42;
    const cls = st.state === "next" ? "cm-tag cm-tag--next" : st.state === "later" ? "cm-tag cm-tag--later" : "cm-tag";
    tags += `<text class="${cls}" x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" style="font-size:${fs}px"><tspan class="cm-lv">${s.lv}</tspan>${labels === "full" ? `<tspan class="cm-name" dx="5">${s.name}</tspan>` : ""}</text>`;
    if (false && st.stamp) tags += `<g class="cm-stamp" transform="translate(${(lx + (labels === "full" ? fs * 6.6 : fs * 1.9)).toFixed(1)} ${(ly - fs * 0.95).toFixed(1)}) rotate(-8)"><rect width="${fs * 1.25}" height="${fs * 1.25}"/><path d="M${fs * 0.3} ${fs * 0.65}l${fs * 0.22} ${fs * 0.22} ${fs * 0.45} -${fs * 0.5}"/></g>`;
  });
  const youEl = cur < 0 ? "" : `<circle class="cm-you-ring" cx="${you[0].toFixed(1)}" cy="${you[1].toFixed(1)}" r="${(lw * 0.42).toFixed(1)}"/><circle class="cm-you" cx="${you[0].toFixed(1)}" cy="${you[1].toFixed(1)}" r="${(lw * 0.2).toFixed(1)}"/>`;
  const wfs = Math.max(11, width / 32);
  const water = (txt, at, rot = 0, sp = 0.3) => { const [x, y] = pj(at, k); return `<text class="cm-water" x="${x.toFixed(1)}" y="${y.toFixed(1)}" transform="rotate(${rot} ${x.toFixed(1)} ${y.toFixed(1)})" style="font-size:${wfs}px;letter-spacing:${sp}em">${txt}</text>`; };
  return {
    height,
    svg: `<svg class="m-map" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="Your route along the coast">
  <path class="cm-sea" d="${sea}"/>
  ${rings}
  <path class="cm-land" d="${coastPaths}"/>
  <path class="cm-abroad" d="${abroad}"/>
  <path class="cm-lake" fill-rule="evenodd" d="${lakes}"/>
  ${water("Noordzee", [3.62, 52.62], -62, 0.4)}
  ${water("Waddenzee", [5.55, 53.2], 0, 0.2)}
  ${water("IJsselmeer", [5.17, 52.86], 0, 0.05)}
  <path class="cm-lane" d="${curve(lanePts)}"/>
  <path class="cm-lane-done" d="${curve(done)}"/>
  ${towers}${youEl}${tags}
</svg>`,
  };
}

/* ---------- The stamp ---------- */
export function stamp({ lv = "A2", name = "Scheveningen", date = "9 Feb 2027", size = 132 }) {
  return `<svg class="m-stamp" width="${size}" height="${size}" viewBox="0 0 132 132" aria-hidden="true">
  <g transform="rotate(-7 66 66)">
    <rect class="st-o" x="10" y="10" width="112" height="112"/>
    <rect class="st-i" x="16" y="16" width="100" height="100"/>
    <g transform="translate(22 30) scale(0.5)">${lighthouseG({ lit: true })}</g>
    <text class="st-lv" x="74" y="66" text-anchor="middle">${lv}</text>
    <text class="st-name" x="66" y="92" text-anchor="middle">${name}</text>
    <text class="st-date" x="66" y="106" text-anchor="middle">${date}</text>
  </g>
</svg>`;
}

/* ---------- Shared CSS for the drawings ---------- */
export const ART_CSS = `
.lh-rock{fill:var(--surface-2);stroke:var(--tower);stroke-width:1.2;stroke-linejoin:round}
.lh-hatch{fill:none;stroke:var(--tower);stroke-width:.8;opacity:.55;stroke-linecap:round}
.lh-body{fill:var(--sheet);stroke:var(--tower);stroke-width:1.4;stroke-linejoin:round}
.lh-band{fill:var(--tower)}
.lh-line{fill:none;stroke:var(--tower);stroke-width:1.2;stroke-linecap:round}
.lh-ink{fill:var(--tower)}
.lh-rail{fill:none;stroke:var(--tower);stroke-width:1;stroke-linecap:square}
.lh-glass{fill:color-mix(in srgb,var(--tower) 16%,var(--sheet))}
.lh-fire{fill:var(--accent)}
.lh-core{fill:color-mix(in srgb,var(--accent) 35%,#fff6df)}
.lh--faint{opacity:.42}
.m-beam{position:relative;height:84px}
.bm-lh{position:absolute;left:0;top:6px;display:block}
.bm-track{position:absolute;left:50px;right:0;top:20px;height:6px;display:flex}
.bm-seg{position:relative;min-width:0;background:var(--line-strong)}
.bm-fill{position:absolute;inset:0;background:var(--accent);transform-origin:left center;transform:scaleX(var(--f))}
.bm-step{position:absolute;left:0;top:12px;font:600 10.5px/1 var(--font-ui);color:var(--ink-muted)}
.bm-cone{position:absolute;left:24px;background:linear-gradient(to right,color-mix(in srgb,var(--beam-c) 75%,transparent),color-mix(in srgb,var(--beam-c) 28%,transparent));clip-path:polygon(0 calc(50% - 2.2px),100% 0,100% 100%,0 calc(50% + 2.2px));transform-origin:left center}
.rs-wave{fill:none;stroke:var(--line-strong);stroke-width:1.1}
.rs-land{fill:var(--land)}
.rs-shore{fill:none;stroke:var(--tower);stroke-width:1.3}
.rs-track{stroke:var(--line-strong);stroke-width:2;stroke-dasharray:2 4;fill:none}
.rs-done{stroke:var(--accent);stroke-width:3;fill:none}
.rs-you{fill:var(--accent);stroke:var(--sheet);stroke-width:2}
.rs-beam{fill:var(--beam-c);opacity:.45}
.rs-lv{font:700 12px var(--font-ui);fill:var(--ink)}
.rs-lv--next{fill:var(--accent)}
.rs-lv--later{fill:var(--ink-muted)}
.cm-sea{fill:var(--sea)}
.cm-ring{fill:none;stroke:var(--sea-line);stroke-linejoin:round}
.cm-sea-st{fill:none;stroke:var(--sea);stroke-linejoin:round}
.cm-abroad{fill:var(--abroad);stroke:var(--tower);stroke-width:1;stroke-dasharray:1 3;stroke-linecap:round;stroke-opacity:.6}
.cm-land{fill:var(--land);stroke:var(--tower);stroke-width:1.3;stroke-linejoin:round}
.cm-lake{fill:var(--sea);stroke:var(--tower);stroke-width:.9;stroke-linejoin:round}
.cm-border{fill:none;stroke:var(--tower);stroke-width:1;stroke-dasharray:1 3;stroke-linecap:round;opacity:.7}
.cm-water{font-family:var(--font-reading);font-style:italic;fill:var(--ink-muted);opacity:.85}
.cm-lane{fill:none;stroke:var(--tower);stroke-width:1.6;stroke-dasharray:2 5;stroke-linecap:round;opacity:.55}
.cm-lane-done{fill:none;stroke:var(--accent);stroke-width:3;stroke-linecap:round}
.cm-you{fill:var(--accent);stroke:var(--sheet);stroke-width:2}
.cm-you-ring{fill:none;stroke:var(--accent);stroke-width:1.2;opacity:.6}
.cm-beam{fill:var(--beam-c);opacity:.5}
.cm-sel{fill:none;stroke:var(--accent);stroke-width:2}
.cm-tag{font-family:var(--font-ui);fill:var(--ink);paint-order:stroke;stroke:var(--land);stroke-width:4px;stroke-linejoin:round}
.cm-lv{font-weight:700}
.cm-name{font-family:var(--font-reading);font-style:italic;font-weight:500}
.cm-tag--next .cm-lv{fill:var(--accent)}
.cm-tag--later{fill:var(--ink-muted)}
.cm-stamp rect{fill:none;stroke:var(--accent);stroke-width:1.6}
.cm-stamp path{fill:none;stroke:var(--accent);stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
.st-o{fill:none;stroke:var(--accent);stroke-width:3}
.st-i{fill:none;stroke:var(--accent);stroke-width:1.2}
.st-lv{font:800 40px var(--font-title);fill:var(--accent)}
.st-name{font:italic 500 12px var(--font-reading);fill:var(--accent)}
.st-date{font:600 10.5px var(--font-ui);fill:var(--accent);letter-spacing:.04em}
.m-stamp .lh-body,.m-stamp .lh-rock{fill:none;stroke:var(--accent)}
.m-stamp .lh-band,.m-stamp .lh-ink{fill:var(--accent)}
.m-stamp .lh-line,.m-stamp .lh-rail,.m-stamp .lh-hatch{stroke:var(--accent)}
.m-stamp .lh-fire{fill:var(--accent)}
.m-stamp .lh-core{fill:var(--sheet)}
`;
