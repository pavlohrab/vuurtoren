import * as A from "./app/screens.mjs";
import * as T from "./app/screens2.mjs";
import { D_FRAMES } from "./app/reader.mjs";
import { scene } from "./scene.mjs";
import {
  icon,
  S,
  REL,
  arrow,
  link,
  btn,
  header,
  footer,
  main,
  band,
  cloth,
  deck,
  shelf,
  daily,
  head,
  u,
  PLAY,
  phone,
  laptop,
} from "./parts.mjs";
import { QR } from "./qr.mjs";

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
// home.js makes a button of it. Without JavaScript it is text, and the lighthouse shows the meaning.
const w = (t, k = t) =>
  `<span class="w" data-w="${k}"${k === "beklimt" ? ' data-k="new"' : ""}>${t}</span>`;
const plat = (c) =>
  `<p class="v-plat${c}">Vuurtoren works on Windows, macOS, Linux and Android, and on an iPhone in the browser. It is free and open source.</p>`;
const hero = `<section class="v-hero v-top"><div class="v-hero-in"><div class="v-hero-w"><div class="v-in"><div class="v-hero-t"><h1>Read Dutch at your level.</h1>
<p class="v-lead">Vuurtoren helps you learn Dutch by reading. Tap a word to see what it means in that sentence. You can save it to practice later and get help with the grammar as you read.</p>
<p class="v-who">Vuurtoren is for adults in the Netherlands who know some Dutch (about A2) and want to read it in daily life. You can also start at A1.</p>
<div class="v-act v-act--w">${btn("Download Vuurtoren", "#g-h", "p")}${btn("Try it in your browser", "https://app.vuurtoren.app")}</div>
${plat("")}</div></div><div class="v-hero-sc">${scene("hero")}</div></div></div>
<div class="v-in"><figure class="v-page" aria-label="A Dutch text in Vuurtoren. Press a word to see its card."><div class="v-page-t"><p class="v-page-h"><span lang="nl">De oude vuurtoren</span><span class="v-page-n"><b>A2</b><span>Page 1 of 4</span></span><span class="v-hint">Tap a word.</span></p>
<p class="v-text" lang="nl">Op het ${w("eiland")} staat een oude ${w("vuurtoren")}. Elke avond ${w("beklimt")} Jan de ${w("trap")} en kijkt naar de <span style="white-space:nowrap">${w("zee")}.</span></p></div><div class="v-card" aria-live="polite">${Object.entries(WORDS).map(card).join("")}</div></figure>${plat(" v-plat--s")}</div></section>`;

/* Four ways */
// A marked word that you can press: home.js gives it its role, its place in the keyboard order and its name.
const tok = (c, t, en = "") =>
  `<span class="tok tok--${c}" data-t${en ? ` data-en="${en}"` : ""}${c === "gap" ? ` data-l="Blank, starts with ${t[0]}"` : ""}>${t}</span>`;
const gw = (t, en) => `<span class="g-w">${tok("gl", t)}<small lang="en">${en}</small></span>`;
const pr = (n, t) => `<span class="p${n}" data-t>${t}</span>`;
const WAYS = [
  [
    "read",
    "Read",
    "The words to learn next are highlighted, and the words you're learning are underlined.",
    `<p lang="nl">${tok("new", "Vanaf")} maandag werken wij in uw straat. U kunt uw auto dan op het ${tok("new", "plein")} ${tok("learn", "parkeren")}.</p>`,
  ],
  [
    "cloze",
    "Cloze",
    "Fill in a few missing words as you read.",
    `<p lang="nl">${tok("new", "Vanaf")} ${tok("gap", "m…", "maandag")} werken wij in uw ${tok("gap", "s…", "straat")}. U kunt uw ${tok("gap", "a…", "auto")} dan op het ${tok("new", "plein")} ${tok("learn", "parkeren")}.</p>`,
  ],
  [
    "gloss",
    "Gloss",
    "A translation is near the word, so that you don't get out of the reading flow.",
    `<p lang="nl" class="gl">${gw("Vanaf", "from")} maandag werken wij in uw straat. U kunt uw auto dan op het ${gw("plein", "square")} ${tok("learn", "parkeren")}.</p>`,
  ],
  [
    "sbs",
    "Side by side",
    "Each sentence has an English translation, with the same words highlighted on both sides.",
    `<p class="sb"><span lang="nl">Vanaf ${pr(2, "maandag")} ${pr(1, "werken")} wij in uw ${pr(3, "straat")}.</span><span class="sb-en">From ${pr(2, "Monday")} we will be ${pr(1, "working")} in your ${pr(3, "street")}.</span></p><p class="sb"><span lang="nl">U kunt uw ${pr(2, "auto")} dan op het ${pr(1, "plein")} ${pr(3, "parkeren")}.</span><span class="sb-en">You can then ${pr(3, "park")} your ${pr(2, "car")} on the ${pr(1, "square")}.</span></p>`,
  ],
];
const four = `<section class="v-sec" id="read" aria-labelledby="read-h"><div class="v-in">${head("Four ways to read the same page.", "read-h", `<p class="v-lead">Pick how much help you want on each page. As your Dutch gets better, Vuurtoren adapts the translations to your level. Read the stories that come with the app, or your own texts. Every morning there is a new story and the news in easy Dutch.</p>`)}
<div class="v-tabs" role="tablist" aria-label="Reading modes">${WAYS.map(([k, t], i) => `<button type="button" role="tab" id="wt-${k}" aria-controls="w-${k}" aria-selected="${!i}" tabindex="${i ? -1 : 0}" data-way="${k}">${t}</button>`).join("")}</div>
<div class="v-four v-cols">${WAYS.map(([k, t, say, html], i) => `<figure class="v-way" id="w-${k}"${i ? "" : " data-on"}><h3 class="v-way-t">${t}</h3><figcaption>${say}</figcaption><div class="v-sheet"><p class="v-sheet-h" lang="nl">Brief van de gemeente</p>${html}</div></figure>`).join("")}</div>${daily}<p class="v-day-ai">The daily story and the news are written with AI.</p></div>${shelf}</section>`;

/* Words: Review itself, and what a review does to your memory. */
const X = [5, 15, 36, 72];
const fall = (a, b, to = 1) => {
  let d = "";
  for (let i = 1; i <= 16; i++) {
    const t = (i / 16) * to;
    d += `L${(a + (b - a) * (i / 16)).toFixed(2)} ${(8 + (70 * (1 - Math.exp(-1.7 * t))) / (1 - Math.exp(-1.7))).toFixed(2)}`;
  }
  return d;
};
const C =
  "M0 8" + [0, ...X].map((x, i) => (i < 4 ? fall(x, X[i]) + `V8` : fall(x, 100, 0.5))).join("");
const words = `<section class="v-sec" id="words" aria-labelledby="words-h"><div class="v-in">${head("Learn the words you meet.", "words-h")}
<div class="v-words v-cols"><div><p class="v-lead">Save a word as a flashcard with the sentence you found it in.</p><ul class="v-rows"><li>Vuurtoren chooses the day when each word comes back for review. It uses <a href="https://github.com/open-spaced-repetition/fsrs4anki/wiki/The-Algorithm">FSRS</a>, a method that Anki also offers<sup><a href="#sources">1<i>–</i>4</a></sup>.</li><li>A ready deck of about 5000 frequent Dutch words.</li></ul>
<p class="v-src v-src--refs" id="sources">${[
  ["https://doi.org/10.1037/0033-2909.132.3.354", "Cepeda et al. 2006"],
  ["https://doi.org/10.1145/3534678.3539081", "Ye et al. 2022"],
  ["https://doi.org/10.1109/TKDE.2023.3251721", "Su et al. 2023"],
  ["https://github.com/open-spaced-repetition/fsrs4anki/wiki/The-Algorithm", "FSRS-6"],
]
  .map(([h, t], i) => `<span id="src-${i + 1}"><sup>${i + 1}</sup><a href="${h}">${t}</a></span>`)
  .join(" ")}</p></div>
${deck([["het plein", mk("U kunt uw auto dan op het plein parkeren.", "plein"), "the square"]], false, true)}</div>
<figure class="v-curve" aria-label="Your memory of a word falls over 30 days. Each review lifts it back, and each fall is slower than the last."><div class="v-curve-b" aria-hidden="true"><svg viewBox="0 0 100 100" preserveAspectRatio="none"><path class="c-area" d="${C}V100H0Z"/><path class="c-for" d="M0 78H100"/><path class="c-mem" d="${C}"/></svg>${X.map((x) => `<i class="v-rv" style="left:${x}%;top:8%"></i>`).join("")}<span class="v-forget">about to forget</span></div><figcaption><span>day 0</span><span><i></i>Each review helps you remember the word longer.</span><span>day 30</span></figcaption></figure></div></section>`;

/* Grammar */
const gs = (a, m, b, t, n) =>
  `<div class="v-gs"><p class="v-gs-p" lang="nl">${a}<span class="v-gm">${m}<span class="v-gn" lang="en" aria-hidden="true"><b>${t}</b>${n}</span></span>${b}</p><p class="v-gn v-gn--m"><b>${t}<span class="v-sr">:</span></b>${n}</p></div>`;
const grammar = band(
  "grammar",
  `${head("See grammar in the texts you read.", "grammar-h", `<p class="v-lead">Tap a word to see a grammar note when one is available. You can also browse 63 topics from A1 to C1.</p><p class="v-src">The rules follow <a href="https://e-ans.ivdnt.org/">the e-ANS</a>, the reference grammar of Dutch, and <a href="https://taaladvies.net/">Taaladvies</a>, simplified for learners. Based on <a href="https://doi.org/10.4324/9780203895320">Donaldson 2008</a> and <a href="https://doi.org/10.4324/9780203935712">Shetter &amp; Ham 2007</a>.</p>`)}
<figure class="v-gram" aria-label="Two sentences with their grammar marked">${gs("Elke avond ", "beklimt Jan", " de trap.", "Inversion", "The sentence starts with “Elke avond”, so the verb comes before “Jan”.")}${gs("Hij zet het licht ", "aan", ".", "Separable verb", "“zet … aan” is aanzetten, to switch on.")}</figure>`,
);

/* Textbook and exam */
const goal = `<section class="v-sec" id="goal" aria-labelledby="goal-h"><div class="v-in">${head("Your textbook and the A2 exam.", "goal-h")}
<div class="v-two v-cols"><div><p class="v-lead">Upload a photo of your textbook and get help with its exercises.<span class="v-tag">BETA</span></p><figure class="v-ex" aria-label="A textbook exercise, answered in Vuurtoren"><p class="v-ex-h">Textbook, Unit 4, <span lang="nl">Oefening 3</span></p><p class="v-ex-q" lang="nl">Vul in: Ik <span class="v-gap">woon</span> (wonen) in Utrecht.</p><p class="v-ex-q" lang="nl">Vul in: Wij <span class="v-gap">werken</span> (werken) bij de gemeente.</p><p class="v-ok">${icon("check", 18)}2 of 2 correct</p></figure></div>
<div><p class="v-lead">Prepare for the A2 <span lang="nl">inburgeringsexamen</span> with mock exams in the app.</p><figure class="v-ex" aria-label="The result of a mock exam"><p class="v-exam-t">Likely pass</p><p class="v-muted" style="font-size:15px;margin-top:6px"><span lang="nl">Lezen</span>, set 2, mock exam</p><div class="v-score" aria-hidden="true"><i></i></div><div class="v-nums"><div><b>76%</b>your score, 19 of 25 right</div><div><b>72%</b>the pass mark, about 18 of 25</div></div><p class="v-src">The pass mark is an estimate. The official pass marks are not published.</p></figure></div></div></div></section>`;

const ai = `<section class="v-sec" id="ai" aria-labelledby="ai-h"><div class="v-in v-ai v-cols"><div><h2 id="ai-h">Bring your own AI.</h2><p class="v-lead">With your own AI key, a code from a company that offers AI, you can ask the AI to explain any sentence, write stories at your level, or chat with you at your level and correct your mistakes.</p>${link("How the AI stories are made", "#ai-stories")}</div>
<figure class="v-chat" aria-label="A chat in Dutch. The partner answers and corrects a mistake."><p class="bub bub--me" lang="nl">Gisteren ik ben naar de markt gegaan.</p><p class="bub"><span lang="nl">Leuk! Wat heb je gekocht?</span><span class="v-fix"><b lang="nl">Gisteren ben ik</b> <span lang="nl">naar de markt gegaan</span>: “Gisteren” is the first part, so the verb comes second.</span></p><p class="bub bub--me" lang="nl">Ik heb appels gekocht.</p></figure></div></section>`;

/* A laptop and a phone beside each other. Their screens are the app's own, from the app mock, at their real size and
   scaled down as a whole: the reader with its word card, and a review with its answer. */
const cut = (h, from, to) => {
  const a = h.indexOf(from),
    b = h.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error("not in the app's screen: " + from);
  return h.slice(0, a) + h.slice(b);
};
// The page has one chapter and no Contents column, and the word card stops after Forms, where the window ends.
// The desktop page shows the same screens, larger and whole.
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
// The app's narrower window, for a phone's width: one paragraph, and the card up to its meanings.
// two: with the next paragraph, which has a new word and a word you are learning.
export const readS = (two = false) =>
  cut(
    two ? readX : cut(readX, '<p lang="nl">De <u data-l="learning">bakker', "</div></div><footer"),
    '<h3 class="rx-h" lang="nl">De regen',
    '<p lang="nl">Niemand',
  ).replace(
    /<section class="wc-sec"><div class="wc-sh"><h3>Forms.*?<\/section>(?=<\/div><\/div><div class="wc-pane")/s,
    "",
  );
// The card has the close button that the app's word panel has.
const X_CLOSE = (h) =>
  h.replace(
    /<div class="wc wc--side"[^>]*>/,
    (m) => `${m}<button type="button" class="wc-x" aria-label="Close">${icon("x", 18)}</button>`,
  );
const readX = X_CLOSE(read);
if (readX === read) throw new Error("no word card in the app's screen");
const pocket = T.still(A.review("a"), { bare: true });
const devices = cloth(
  "devices",
  `<h2 id="devices-h">Read on the computer or on the phone.</h2>
<div class="v-dev"><div class="v-dv-c">${laptop(readX, readS(), "Vuurtoren on a computer: a story, with the card of the word kroeg open")}</div><div class="v-dv-p">${phone(pocket, "Vuurtoren on a phone: a review, with the answer and its four buttons")}</div>
<a class="v-dv-ct" href="#desktop"><b>Use it on your computer.</b><span>Read your own Dutch texts and look up the words you don't know.</span><span class="v-link">${arrow("Windows, macOS, Linux")}</span></a>
<a class="v-dv-pt" href="#phone"><b>Use it on your phone.</b><span>Read the texts and learn the words by swiping, on the go.</span><span class="v-link">${arrow("Android, and iPhone in Safari")}</span></a></div>
<div class="v-data v-cols" id="yours"><div><h3>Your words and texts are stored on your devices.</h3><p class="v-lead">You can read and review offline, without an account. When you sync, your words and texts are encrypted before they leave your device.</p></div><div><ul class="v-rows"><li>Free, MIT license: anyone can read the code.</li><li>Your texts go to an AI only if you connect one yourself.</li></ul>${link("See what works on each device", "#compare-h")}</div></div>`,
);

const letter = `<p>While learning Dutch, I became frustrated that you usually either learn the words or read the texts, but there is no easy way to integrate the two (one that doesn't involve proprietary data formats).</p><p>That's why I made Vuurtoren. It's free and open source.</p><p class="v-sign">Pavlo</p>`,
  name = `<div class="v-name" id="name"><h2 id="name-h">Why a lighthouse?</h2><p>Vuurtoren is Dutch for lighthouse: <b lang="nl">vuur</b>, fire, on a <b lang="nl">toren</b>, a tower.</p><p>The name is a metaphor: the app doesn't take you through the dark waters of Dutch, but it lights up the path and makes it easier to find your way.</p></div>`;
export const why = `<section class="v-sec v-sec--end" id="why" aria-labelledby="why-h"><div class="v-in v-why"><div class="v-why-t"><h2 id="why-h">Why I made it</h2>${letter}</div>
${name}</div></section>`;
// On Home the title stands over the thin line, as the other parts do.
const whyHome = `<section class="v-sec v-sec--end" id="why" aria-labelledby="why-h"><div class="v-in">${head("Why I made it", "why-h")}<div class="v-letter v-cols"><div class="v-why-t">${letter}</div>
${name}</div></div></section>`;

// The visitor's own system comes first (site.js); the others are folded. Without scripts all are open.
const d = (os, t, b, p = "") =>
    `<li data-os="${os}"><b>${t}</b>${p ? `<p>${p}</p>` : ""}<span>${b.join("")}</span></li>`,
  db = (t, h, name) =>
    btn(t, h).replace(
      'class="v-btn',
      `${name ? `aria-label="${name}" ` : ""}class="v-btn v-btn--s`,
    );
// The first start on Windows and macOS: one line here, the steps in the guide.
const guide = `<a href="${S}docs/install.html">See how to open it</a>.`;
const get = `<div class="v-get" id="get"><h2 id="g-h">Start reading.</h2>
<div class="v-dl"><ul data-own></ul><p class="v-get-b">Or <a href="https://app.vuurtoren.app">use it in your browser</a>.</p><p>To add your own texts, use Vuurtoren on a computer. You can also add them on an Android phone that is connected to your computer or to your own Vuurtoren server.</p><p>It's still in beta, so some things will change, and your <a href="#contact-h">feedback</a> helps.</p><details open data-others><summary>Other systems ${icon("chevron-down", 18, "chev")}</summary><ul data-rest>${d("Windows", "Windows", [db("Download", REL + "Vuurtoren-windows-setup.exe")], `Windows may warn you the first time. ${guide}`)}${d("macOS", "macOS", [db("Apple chip", REL + "Vuurtoren-macos-apple-silicon.dmg", "Apple chip, download for macOS"), db("Intel", REL + "Vuurtoren-macos-intel.dmg", "Intel, download for macOS")], `macOS blocks the app the first time. ${guide}`)}${d("Linux", "Linux", [db("AppImage", REL + "Vuurtoren-linux.AppImage", "AppImage, download for Linux"), db(".deb", REL + "Vuurtoren-linux.deb", ".deb, download for Linux")])}${d("Android", "Android", [db("Google Play (beta)", PLAY), db("Get the APK", REL + "Vuurtoren-android.apk")])}${d("iPhone", "iPhone and iPad", [db("Open app.vuurtoren.app", "https://app.vuurtoren.app"), db("iPhone guide", "#iph-h")], "Open app.vuurtoren.app in Safari, tap Share, then Add to Home Screen.")}</ul></details></div></div>`;
/* The night: its beam falls on the download. */
const night = `<section class="v-night" aria-labelledby="g-h"><div class="v-in"><div class="v-night-t">${get}</div></div><div class="v-night-sc">${scene("night")}</div></section>`;
export const support = `<section class="v-in v-support" aria-label="Support"><div class="v-sup"><p>Vuurtoren is made by one person. If it helps you learn, you can support it.</p><div class="v-qr">${QR}<span>Scan to pay with iDEAL or card on your phone.</span></div><div class="v-act">${btn("iDEAL or card (bunq.me)", "https://bunq.me/vuurtorenapp")}${btn("PayPal (Ko-fi)", "https://ko-fi.com/pavlohrab")}</div></div></section>`;

export const home = `<div class="v" id="home" data-page="home">${header("home")}${main("home", hero + four + words + grammar + goal + ai + devices + whyHome + night + support)}${footer}</div>`;
