import { scene } from "./scene.mjs";
import { btn, footer, header, main, u } from "./parts.mjs";

/* The first screen's page: five of its words open their card and light up in the drawing. */
const TXT = "Op het eiland staat een oude vuurtoren.",
  TXT2 = "Elke avond beklimt Jan de trap en kijkt naar de zee.";
const mk = (s, w) => s.replace(w, u(w));
const WORDS = {
  eiland: ["het", "eiland", "noun", "island", mk(TXT, "eiland")],
  vuurtoren: ["de", "vuurtoren", "noun", "lighthouse", mk(TXT, "vuurtoren")],
  beklimt: [
    "",
    "beklimmen",
    '<i lang="nl">beklimt</i> (present, <i lang="nl">hij</i>), verb',
    "to climb",
    mk(TXT2, "beklimt"),
  ],
  trap: ["de", "trap", "noun", "stairs", mk(TXT2, "trap")],
  zee: ["de", "zee", "noun", "sea", mk(TXT2, "zee")],
};
const card = ([
  k,
  [art, w, form, en, s],
]) => `<div class="v-wc" data-card="${k}"${k === "beklimt" ? " data-on" : ""}><p class="v-wc-hw" lang="nl">${art ? `<span>${art}</span> ` : ""}${w}</p><p class="v-wc-f">${form}</p><p class="v-wc-m">${en}</p>
${k === "beklimt" ? `<p class="v-wc-g">The verb comes second: <i lang="nl">Elke avond</i> is the first part.</p><div class="v-parts" lang="nl"><span>Elke avond<small lang="en">first</small></span><span data-v>beklimt<small lang="en">verb</small></span><span>Jan<small lang="en">who</small></span><span>de trap<small lang="en">what</small></span></div>` : `<p class="v-wc-s" lang="nl">${s}</p>`}
<div class="v-wc-b"><p class="v-wc-st">Not in your words</p><button type="button" class="v-btn v-btn--p" data-learn>Learn “${en}”</button></div></div>`;
const w = (t, k = t) =>
  `<button type="button" class="w" data-w="${k}"${k === "beklimt" ? ' data-k="new" aria-pressed="true"' : ' aria-pressed="false"'}>${t}</button>`;
const plat = (c) =>
  `<p class="v-plat${c}">Vuurtoren works on Windows, macOS, Linux and Android, and on an iPhone in the browser. It is free and open source.</p>`;
const hero = `<section class="v-hero"><div class="v-hero-in"><div class="v-hero-w"><div class="v-in"><div class="v-hero-t"><h1>Read Dutch at your level.</h1>
<p class="v-lead">Vuurtoren helps you learn Dutch by reading. Tap a word to see what it means in that sentence. You can save it to practice later and get help with the grammar as you read.</p>
<p class="v-who">Vuurtoren is for adults in the Netherlands who know some Dutch (about A2) and want to read it in daily life. You can also start at A1.</p>
<div class="v-act v-act--w">${btn("Download Vuurtoren", "#g-h", "p")}${btn("Try it in your browser", "https://app.vuurtoren.app")}</div>
${plat("")}</div></div><div class="v-hero-sc">${scene("hero")}</div></div></div>
<div class="v-in"><figure class="v-page" aria-label="A Dutch text in Vuurtoren. Press a word to see its card."><div class="v-page-t"><p class="v-page-h"><span lang="nl">De oude vuurtoren</span><span class="v-page-n"><b>A2</b><span>Page 1 of 4</span></span><span class="v-hint">Tap a word.</span></p>
<p class="v-text" lang="nl">Op het ${w("eiland")} staat een oude ${w("vuurtoren")}. Elke avond ${w("beklimt")} Jan de ${w("trap")} en kijkt naar de <span style="white-space:nowrap">${w("zee")}.</span></p></div><div class="v-card" aria-live="polite">${Object.entries(WORDS).map(card).join("")}</div></figure>${plat(" v-plat--s")}</div></section>`;

// Only the frame and the first part so far. The other parts come from the mock's home.mjs.
export const home = `<div class="v" id="home" data-page="home">${header("home")}${main("home", hero)}${footer}</div>`;
