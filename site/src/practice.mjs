// The Practice part of Desktop and Phone (decision 219): the app's own exercises, as a computer or a phone shows them.
import * as A from "./app/screens.mjs";
import { desk, still } from "./app/screens2.mjs";
import { fill, inert, order, phone } from "./parts.mjs";
import { mark } from "./facts.mjs";

const need = (h, pairs) =>
  pairs.reduce((s, [a, b]) => {
    if (!(a instanceof RegExp ? a.test(s) : s.includes(a)))
      throw new Error("not in the app's exercise: " + a);
    return a instanceof RegExp ? s.replace(a, b) : s.replaceAll(a, b);
  }, h);
// One exercise in the app's window on a computer, without the window.
const ex = (h, label, cls = "") =>
  `<div class="v-crop v-crop--ls v-crop--pc ${cls}" role="img" aria-label="${label}"><div class="v-crop-s">${inert(desk("", h, { bare: true }))}</div></div>`;

/* Desktop: the word "kroeg" from De koe op de toren, the story on the laptop at the top of the page. The kinds stand in
   the order of their steps in the app (choose.ts, STEP_OF): the meaning 1, a sentence to build 3, the word to type 5.
   The bars at each one are the app's: its stage Understand, Build or Write. A sentence to build has at most 7 words
   (generate.ts), so the sentence of the story itself comes back where the word is typed. */
export const STORY_S = "De boer zat in de kroeg en dacht na.",
  STORY_T = "De koe op de toren";
export const choose = (cls) =>
  ex(
    need(A.lesson({ answered: "right" }), [
      [/<div class="fb" data-fb="wrong".*$/s, ""],
      [/<div class="q" data-q="1".*?(?=<\/div><\/div><div class="fb")/s, ""],
      [/<p class="fb-rung".*?<\/p>/s, ""],
      [/ data-(met|why)="[^"]*"/g, ""],
      ["de gracht", "de kroeg"],
      ["the garden", "the church"],
      ["the canal", "the pub"],
      ["the bridge", "the village"],
      ["the street", "the square"],
      ["Ze woont in Utrecht, een mooie stad met veel grachten.", STORY_S],
      ["Een dag in Utrecht", STORY_T],
    ]),
    `Choose the meaning: de kroeg. The pub is chosen. Well done. Where you met it: ${STORY_S} ${STORY_T}`,
    cls,
  );
export const build = order(
  "The farmer is often in the pub.",
  "De boer zit vaak in de kroeg",
  ["vaak", "de", "kroeg", "het", "zit", "boer", "in", "de"],
  ["de", "boer"],
  "Vaak zit de boer in de kroeg",
);
export const type = fill(
  "De boer zat in de",
  "kroeg",
  "en dacht na.",
  "The farmer sat in the pub and thought.",
);
// The sentence as it stands in the story. The word has the frame of the word whose card is open, as on the laptop.
export const met = (s) =>
  mark(s).replace(
    /<span class="tok--learn">(kroeg)<\/span>/,
    '<b class="v-met-w"><span class="tok--learn">$1</span></b>',
  );

const stage = (n) =>
  `<span class="v-stage rung" aria-hidden="true">${[1, 2, 3, 4].map((i) => `<i${i <= n ? " data-on" : ""}></i>`).join("")}</span>`;
export const path = `<div class="v-path"><div class="v-met"><p class="v-met-t" lang="nl">${STORY_T}</p><p class="v-met-s" lang="nl">${met(STORY_S)}</p></div>
<ol class="v-path-l">${[choose(), build, type].map((h, i) => `<li>${stage(i + 1)}${h}</li>`).join("")}</ol></div>`;

/* Phone: "Say this sentence", with the button to speak. The word is "gracht" from Een dag in Utrecht, the text on the first
   phone of the page. The picture right after the answer, with where you met the word, is in reviews/how/v2. */
const SAY = ["Het huis staat aan de gracht.", "The house is on the canal."];
const say = () =>
  need(A.KINDS.say[1](), [
    ["Mag ik een afspraak maken?", SAY[0]],
    ["May I make an appointment?", SAY[1]],
  ]);
export const lesson = phone(
  still(say(), { bare: true }),
  `A lesson on a phone: 8 exercises are answered and two are left. Say this sentence: ${SAY[0]} ${SAY[1]} Hold to speak, or skip.`,
);
export const move = order(
  "We are moving house next month.",
  "Wij verhuizen volgende maand",
  ["maand", "wij", "huis", "verhuizen", "volgende"],
  ["wij"],
  "Volgende maand verhuizen wij",
);
