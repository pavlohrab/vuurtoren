// The parts that Desktop and About take from the mock's home.mjs. When home.mjs has them all,
// import them from there and delete this file.
import { D_FRAMES } from "./app/reader.mjs";
import { btn, icon } from "./parts.mjs";
import { QR } from "./qr.mjs";

const cut = (h, from, to) => {
  const a = h.indexOf(from),
    b = h.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error("not in the app's screen: " + from);
  return h.slice(0, a) + h.slice(b);
};
export const readFull = () => X_CLOSE(D_FRAMES.find(([n]) => n.startsWith("RD-53"))[1]().html);
const read = [
  ['<h3 class="rx-h" lang="nl">Een plan van de bakker', "</div></div><footer"],
  ['<aside class="rx-col"', "</aside>"],
]
  .reduce((h, [a, b]) => cut(h, a, b), D_FRAMES.find(([n]) => n.startsWith("RD-53"))[1]().html)
  .replace("</aside>", "")
  .replace(
    /<button type="button" class="rx-ib" aria-label="Collapse the sidebar">.*?<\/button>/s,
    "",
  )
  .replace('aria-expanded="true" data-open', 'aria-expanded="false"')
  .replace('class="rx-dw"', 'class="rx-dw rx-dw--narrow"')
  .replace(
    /<section class="wc-sec"><div class="wc-sh"><h3>Related words.*?<\/section>(?=<\/div><\/div><div class="wc-pane")/s,
    "",
  );
export const readS = (two = false) =>
  cut(
    two ? readX : cut(readX, '<p lang="nl">De <u data-l="learning">bakker', "</div></div><footer"),
    '<h3 class="rx-h" lang="nl">De regen',
    '<p lang="nl">Niemand',
  ).replace(
    /<section class="wc-sec"><div class="wc-sh"><h3>Forms.*?<\/section>(?=<\/div><\/div><div class="wc-pane")/s,
    "",
  );
const X_CLOSE = (h) =>
  h.replace(
    /<div class="wc wc--side"[^>]*>/,
    (m) => `${m}<button type="button" class="wc-x" aria-label="Close">${icon("x", 18)}</button>`,
  );
const readX = X_CLOSE(read);
if (readX === read) throw new Error("no word card in the app's screen");
export const why = `<section class="v-sec v-sec--end" id="why" aria-labelledby="why-h"><div class="v-in v-why"><div class="v-why-t"><h2 id="why-h">Why I made it</h2><p>While learning Dutch, I became frustrated that you usually either learn the words or read the texts, but there is no easy way to integrate the two (one that doesn't involve proprietary data formats).</p><p>That's why I made Vuurtoren. It's free and open source.</p><p class="v-sign">Pavlo</p></div>
<div class="v-name" id="name"><h2 id="name-h">Why a lighthouse?</h2><p>Vuurtoren is Dutch for lighthouse: <b lang="nl">vuur</b>, fire, on a <b lang="nl">toren</b>, a tower.</p><p>The name is a metaphor: the app doesn't take you through the dark waters of Dutch, but it lights up the path and makes it easier to find your way.</p></div></div></section>`;
export const support = `<section class="v-in v-support" aria-label="Support"><div class="v-sup"><p>Vuurtoren is made by one person. If it helps you learn, you can support it.</p><div class="v-qr">${QR}<span>Scan to pay with iDEAL or card on your phone.</span></div><div class="v-act">${btn("iDEAL or card (bunq.me)", "https://bunq.me/vuurtorenapp")}${btn("PayPal (Ko-fi)", "https://ko-fi.com/pavlohrab")}</div></div></section>`;
