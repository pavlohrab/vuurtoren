// The new icon: the app's striped lighthouse with the few parts that hold when it is small. One 108
// grid, as Android's adaptive icon; everything but the beam is inside the 66 px circle in its middle.
const art = ({ bg, wall, ink, fire, beam, mono }) => {
  const xl = (y) => 42.6 - (y - 46) * .11, xr = (y) => 59.4 + (y - 46) * .11, body = (a, b, f) => `<path d="M${xl(a).toFixed(2)} ${a}H${xr(a).toFixed(2)}L${xr(b).toFixed(2)} ${b}H${xl(b).toFixed(2)}Z" fill="${f}"/>`;
  const roof = `<path d="M40.4 32.6C41.4 27.6 45 25 49 24.2V22.6H53V24.2C57 25 60.6 27.6 61.6 32.6Z" fill="${ink}"/>`, base = `<path d="M35.6 80.6C38.4 77.2 41 76 44 76H58C61 76 63.6 77.2 66.4 80.6Z" fill="${ink}"/>`, rail = `<rect x="38.6" y="42.4" width="24.8" height="5" fill="${ink}"/>`;
  if (mono) return `${roof}<path d="M43 34.6H59V42.4H43ZM46.6 34.6V42.4H55.4V34.6Z" fill="${ink}" fill-rule="evenodd"/><path d="M63.6 35.4L108 24.5V52.5L63.6 41.6Z" fill="${ink}"/>${rail}${body(55, 62.5, ink)}${body(70, 78, ink)}<path d="M${xl(47)} 47H${xl(47) + 2.6}L${xl(78) + 2.6} 78H${xl(78)}ZM${xr(47)} 47H${xr(47) - 2.6}L${xr(78) - 2.6} 78H${xr(78)}Z" fill="${ink}"/>${base}`;
  return `${bg ? `<rect width="108" height="108" fill="${bg}"/>` : ""}<path d="M56 36L108 23V54L56 41Z" fill="${beam}"/>
${body(46, 78, ink)}<path d="M${xl(47) + 2.6} 47H${xr(47) - 2.6}L${xr(54.5) - 2.6} 54.5H${xl(54.5) + 2.6}ZM${xl(62) + 2.6} 62H${xr(62) - 2.6}L${xr(69.5) - 2.6} 69.5H${xl(69.5) + 2.6}Z" fill="${wall}"/>
<rect x="42.6" y="31" width="16.8" height="12" fill="${ink}"/><rect x="45.4" y="33" width="11.2" height="9.6" fill="${fire}"/>${rail}${roof}${base}`;
};
// At 16 px every edge lies on a pixel.
const small = ({ bg, wall, ink, fire, beam }) => `<rect width="16" height="16" rx="3" fill="${bg}"/><path d="M10 4H12V3H14V2H16V8H14V7H12V6H10Z" fill="${beam}"/><path d="M6 1H10V2H11V3H5V2H6Z" fill="${ink}"/><rect x="5" y="3" width="6" height="3" fill="${ink}"/><rect x="6" y="3" width="4" height="3" fill="${fire}"/><rect x="4" y="6" width="8" height="1" fill="${ink}"/><rect x="5" y="7" width="6" height="7" fill="${ink}"/><rect x="6" y="7" width="4" height="2" fill="${wall}"/><rect x="6" y="11" width="4" height="2" fill="${wall}"/><rect x="3" y="14" width="10" height="1" fill="${ink}"/>`;
const P = { paper: { bg: "#f3ead9", wall: "#fffaf0", ink: "#4a382b", fire: "#e79a3c", beam: "#e79a3c" }, night: { bg: "#1d1815", wall: "#f3e9d8", ink: "#8a6a50", fire: "#ffcc76", beam: "#f0aa4c" }, mono: { ink: "currentColor", mono: true } };
const mk = (p, crop, f = art) => (s) => `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="${crop}" aria-hidden="true">${f(p)}</svg>`;
// Launchers show the middle 72 of 108.
export const ICONS = { paper: mk(P.paper, "18 18 72 72"), night: mk(P.night, "18 18 72 72"), mono: mk(P.mono, "18 18 72 72"), tab: mk(P.paper, "0 0 16 16", small), tabn: mk(P.night, "0 0 16 16", small), bare: mk({ ...P.paper, bg: "" }, "18 18 72 72"), baren: mk({ ...P.night, bg: "" }, "18 18 72 72") };
