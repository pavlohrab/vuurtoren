// About: who makes it and why, the code, the route, and a letter to write.
import { GH, btn, link, header, footer, main, band, cloth, roadmap } from "./parts.mjs";
import { coast } from "./coast.mjs";
import { tower } from "./scene.mjs";
import { why, support } from "./home.mjs";

// The lighthouse from close by: the lamp and the open wall with the stairs. Its beam falls on the name.
const close = `<svg class="v-ab-sc" viewBox="0 0 1440 700" preserveAspectRatio="xMinYMin slice" aria-hidden="true" focusable="false"><defs><linearGradient id="ab-b" x1="0" x2="1"><stop offset="0" style="stop-color:var(--beam-c);stop-opacity:.85"/><stop offset="1" style="stop-color:var(--beam-c);stop-opacity:.12"/></linearGradient></defs><path class="v-ab-beam" fill="url(#ab-b)" d="M330 236L1440 -60V560L330 330Z"/><g transform="translate(-206 -80) scale(2.7)">${tower({ cut: true })}</g></svg>`;
// Hidden from bots: about.js puts the address together when you press it.
const mail = `<a href="#contact-h" data-mail>pavlo [at] vuurtoren.app</a>`;
const hero = `<section class="v-ab">${close}<div class="v-in"><div class="v-ab-t"><h1>Hi, I'm Pavlo.</h1><p class="v-lead">I'm learning Dutch, and I'm making Vuurtoren on my own along the way. It's free and open source. It's still in beta, so some things will change, and your feedback helps me make it better.</p><ul class="v-ways"><li><span>Email</span>${mail}</li><li><span>Code</span><a href="${GH}">The code on GitHub</a></li><li><span>Problems</span><span class="v-ways-l"><a href="${GH}/issues">Issues</a> <small>You need a GitHub account for this.</small></span></li></ul><div class="v-act">${btn("Write to me", "#contact-h", "p")}</div></div></div></section>`;

const whyA = why
  .replace('id="why" aria-labelledby="why-h"', 'id="why-a" aria-labelledby="whya-h"')
  .replace('id="why-h"', 'id="whya-h"')
  .replace('id="name"', "")
  .replace('id="name-h"', "")
  .replace("v-sec v-sec--end", "v-sec v-coast-s")
  .replace(/<\/div><\/section>$/, `</div>${coast}</section>`);
const open = band(
  "open",
  `<div class="v-split"><h2 id="open-h">Open source, and free to use.</h2><div><p class="v-lead">The code has the MIT license, so anyone can read and change it. The common words and the stories have the <span class="v-nw">CC BY-SA 4.0</span> license, so anyone can share and change them under the same license.</p>${link("Read the license of the words and stories", GH + "/blob/main/content/LICENSE")}</div></div>`,
);
/* The route, drawn over the whole width: the light of today is near and lit, and the next ones stand further along the coast. */
const waves = Array.from({ length: 7 }, (_, r) => {
  let d = `M0 ${20 + r * r * 3 + r * 13}`;
  const s = 9 + r * 3;
  for (let x = 0; x < 2880; x += s * 2) d += `q${s / 2} -${3 + r * 0.7} ${s} 0t${s} 0`;
  return `<path style="opacity:${(0.28 + r * 0.1).toFixed(2)}" d="${d}"/>`;
}).join("");
const sea = `<svg class="v-rt-sea" viewBox="0 0 2880 220" width="2880" height="220" aria-hidden="true" focusable="false"><g class="v-rt-w">${waves}</g></svg>`;
let k = 0;
const big = () =>
  `<svg class="v-rt-t" viewBox="0 0 320 576" style="--k:${[1, 0.74, 0.62, 0.5, 0.41, 0.34, 0.28][k]}">${tower({ cut: !k++ })}</svg>`;
const route = roadmap
  .replace(/<svg class="v-coast".*?<\/svg>/s, "")
  .replace('<div class="v-route">', `<div class="v-route"><div class="v-rt-bg">${sea}</div>`)
  .replace(/(<svg viewBox="0 0 40 72">.*?<\/svg>)/gs, (m) => m + big());
const contact = cloth(
  "contact",
  `<div class="v-let"><div><h2 id="contact-h">Write to me</h2><p class="v-lead">I answer by email.</p><p>${mail}</p></div><form class="v-form" novalidate data-contact><div class="v-form-2"><label for="c-name"><span>Your name <small>(optional)</small></span><input id="c-name" name="name" autocomplete="name" maxlength="100"></label><label for="c-email"><span>Your email</span><input id="c-email" name="email" type="email" autocomplete="email" maxlength="254" required aria-describedby="c-note"></label></div><label for="c-message"><span>Message</span><textarea id="c-message" name="message" maxlength="4000" rows="6" required aria-describedby="c-note"></textarea></label><label class="v-form-x" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label><div class="v-form-s"><button type="submit" class="v-btn v-btn--p" disabled>Send</button><p id="c-note" role="status"></p></div></form></div>`,
);

export const aboutPage = `<div class="v" id="about" data-page="about">${header("about")}${main("about", hero + whyA + open + route + contact + `<div class="v-ab-sup">${support}</div>`)}${footer}</div>`;
