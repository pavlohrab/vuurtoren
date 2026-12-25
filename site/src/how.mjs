// How it works: one sentence first, whose parts lead to the parts of the page. Then seven parts over the
// full width, each with its own shape, under one line with their names.
import * as T from "./app/screens2.mjs";
import {
  icon,
  arrow,
  S,
  GH,
  link,
  btn,
  header,
  footer,
  main,
  cloth,
  shelf,
  daily,
  order,
  pane,
  crop,
  thanks,
} from "./parts.mjs";

const ALG = GH + "/blob/main/docs/dev/algorithms.md";
const deep = (a, name) =>
  link("Read the technical details", ALG + "#" + a).replace(
    "<a ",
    `<a aria-label="Read the technical details: ${name}" `,
  );
const m = (t, k, title, p, to, label) =>
  `<span class="v-an v-an--${k}"><span class="v-an-w">${t}</span><a class="v-an-n" lang="en" href="#${to}"><b>${title}</b><span>${p}</span><span class="v-link">${arrow(label)}</span></a></span>`;
const NOTES = [
  [
    "bel",
    "a",
    "opbellen, to call",
    "“bel … op” is one verb, split in two.",
    "h-grammar",
    "Grammar",
  ],
  [
    "morgen",
    "b",
    "morgen, tomorrow",
    "Save it as a flashcard, with this sentence.",
    "h-words",
    "Words and reviews",
  ],
  [
    "op",
    "c",
    "The whole sentence: I'll call you tomorrow.",
    "Each sentence gets its English when the text is prepared.",
    "h-text",
    "Your own texts",
  ],
];
const an = (i) => m(...NOTES[i]);
const hero = `<section class="v-hw v-top"><div class="v-in"><div class="v-hw-t"><h1>How Vuurtoren helps you read&nbsp;Dutch</h1><p class="v-lead">Vuurtoren estimates which Dutch words you're likely to remember. It uses that to pick a few words to learn while you read. If you get stuck, tap a word to see what it means in that sentence.</p></div>
<figure class="v-hw-s" aria-label="An example: what Vuurtoren finds in one Dutch sentence"><p lang="nl">Ik ${an(0)} je ${an(1)} <span class="v-nw">${an(2)}.</span></p><ul class="v-hw-l v-cols">${NOTES.map(([, , t, p, to, l]) => `<li><b>${t}</b><span>${p}</span><a class="v-link" href="#${to}">${arrow(l)}</a></li>`).join("")}</ul></figure></div></section>`;

/* The line: the names of the parts, under the header. The present one is marked, and the amber runs as far as you
   have read. It slides sideways where the names have no room (site.js, [data-line]). Any page with headings can use it. */
export const TOC = [
  ["h-read", "Reading"],
  ["h-words", "Words and reviews"],
  ["h-practice", "Practice"],
  ["h-grammar", "Grammar"],
  ["h-text", "Your own texts"],
  ["h-daily", "Daily story and news"],
  ["ai-stories", "Stories from your AI"],
];
export const line = (list) =>
  `<nav class="v-line" aria-label="On this page" data-line><div class="v-line-s"><ol>${list.map(([id, t]) => `<li><a href="#${id}"><span data-n="${t}">${t}</span></a></li>`).join("")}</ol></div></nav>`;

// Sources and the link to the long text: one row on a wide screen. On a phone the list is a fold (site.js), open without scripts.
const foot = (items, n, deepLink = "", more = "") =>
  `<div class="v-refs" data-refs><h3><span>Sources</span><button type="button" aria-expanded="true">Sources (${n})${icon("chevron-down", 18, "chev")}</button></h3><div class="v-refs-l"><p class="v-src v-src--refs">${items.join(" ")}</p>${more ? `<p class="v-src">${more}</p>` : ""}</div>${deepLink}</div>`;
const a = ([h, t]) => `<a href="${h}">${t}</a>`;
const refs = (list, deepLink, more = "") =>
  foot(
    list.map(
      (r, i) =>
        `<span><sup>${i + 1}</sup><span>${r.map(a).join('<i class="cm">, </i>')}</span></span>`,
    ),
    list.flat().length + (more ? 1 : 0),
    deepLink,
    more,
  );
const names = (list, deepLink) =>
  foot(
    list.map((r) => `<span>${a(r)}</span>`),
    list.length,
    deepLink,
  );
// One part: its title and text, its figure and its sources. k names its shape in pages.css; sheet: a band over the full width.
const sec = (id, k, h, text, fig, foot = "", sheet = false) => {
  const b = `<div class="v-hp-t"><h2 id="${id}">${h}</h2><div>${text}</div></div>${fig}${foot}`;
  return `<section class="v-sec v-hp v-hp--${k}" aria-labelledby="${id}">${sheet ? `<div class="v-band"><div class="v-in v-sec-in">${b}</div></div>` : `<div class="v-in">${b}</div>`}</section>`;
};
const flow = (label, list) =>
  `<ol class="v-flow" aria-label="${label}">${list.map(([t, p]) => `<li><b>${t}</b><p>${p}</p></li>`).join("")}</ol>`;
const [YE, FSRS] = [
  ["https://doi.org/10.1145/3534678.3539081", "Ye et al. 2022"],
  ["https://github.com/open-spaced-repetition/fsrs4anki/wiki/The-Algorithm", "FSRS-6"],
];

/* A page of 150 words from a story in the app (content/stories/A2/de-kleine-johannes.md, from its first sentence).
   Three are marked to learn and one has its English, so 146 are left: 97%. */
const STORY = [
  "Johannes is tien jaar. Hij woont met zijn vader in een oud huis met een grote tuin. Achter de tuin ligt een vijver. Johannes zit daar vaak alleen, met zijn hond Presto. Hij praat niet veel met andere kinderen. Hij praat liever met de bloemen en het water.",
  "Op een warme avond ligt hij in een oude boot op de vijver. Er vliegt een grote blauwe libel voorbij. Dan ziet Johannes dat het geen libel is. Het is een klein *mannetje* met vleugels. “Ik ben Windekind,” zegt hij. “Wil je met me mee?”",
  "Windekind raakt Johannes aan. *Opeens* wordt Johannes heel klein, zo klein als een _kever_. Het gras is nu een bos. Een kikker is groot als een huis. En het mooiste is dat hij alle dieren kan *verstaan*.",
  "Johannes beleeft prachtige dagen. Hij praat met mieren over hun werk. Hij luistert naar de verhalen van een oude pad.",
];
if (STORY.join(" ").split(/\s+/).length !== 150)
  throw new Error("the page has " + STORY.join(" ").split(/\s+/).length + " words");
const pageFig = `<figure class="v-150" aria-label="An example page of 150 words. You likely know 97% of them, three are new words to learn, and one has its English below it."><div class="v-150-p" lang="nl"><p class="v-150-h">De kleine Johannes</p>${STORY.map((p) => `<p>${p.replace(/\*(\S+?)\*/g, '<span class="tok--new">$1</span>').replace(/_(\S+?)_/g, '<span class="g-w"><span class="tok--gl">$1</span><small lang="en">beetle</small></span>')}</p>`).join("")}</div><figcaption><b>97%</b><span class="k">words you likely know</span><span class="n">3 new words to learn</span><span class="h">a word shown with its English</span></figcaption></figure>`;
const read = sec(
  "h-read",
  "read",
  "How Vuurtoren picks new words",
  `<p class="v-lead">Vuurtoren marks a few words to learn. It favors common words<sup>1</sup> and words that come back later in the story, so you meet them again<sup>2</sup>. If you want more help, switch to Gloss to see English below words you may not know.</p><p>Reading studies found that people generally understood more when they knew a larger share of a text's words. Some of them say that you need to know 95% or 98% of the words to understand a text. These figures are rough guides<sup>3–5</sup>.</p>${link("See the four ways to read", "#read-h")}`,
  pageFig,
  refs(
    [
      [["https://files.eric.ed.gov/fulltext/EJ1044345.pdf", "Nation 2014"]],
      [
        ["https://doi.org/10.1093/applin/aml048", "Webb 2007"],
        ["https://doi.org/10.1111/lang.12343", "Uchihara et al. 2019"],
      ],
      [["https://hdl.handle.net/10125/66648", "Laufer &amp; Ravenhorst-Kalovski 2010"]],
      [["https://doi.org/10.1111/j.1540-4781.2011.01146.x", "Schmitt, Jiang &amp; Grabe 2011"]],
      [
        ["https://doi.org/10.1111/lang.12622", "Kremmel et al. 2023"],
        ["https://hdl.handle.net/10125/67517", "Webb et al. 2025"],
      ],
    ],
    deep("4-the-reader", "new words"),
    `Most of these studies are on English. For Dutch: <a href="https://doi.org/10.1093/applin/17.2.145">Hazenberg &amp; Hulstijn 1996</a>.`,
  ),
);

const CH = [
  ["de vuurtoren", "lighthouse", 96],
  ["vergeten", "to forget", 81],
  ["de sleutel", "key", 64],
  ["de verte", "distance", 22],
];
const chance = `<figure class="v-ch" aria-label="An example: how likely you are to remember four Dutch words"><ul>${CH.map(([w, e, n]) => `<li><span><b lang="nl">${w}</b><small>${e}</small></span><i style="--f:${n / 100}" aria-hidden="true"></i><strong>${n}%</strong></li>`).join("")}</ul><figcaption>An example: how likely you are to remember four words today.</figcaption></figure>`;
const wordsS = sec(
  "h-words",
  "words",
  "What your reviews tell the app",
  `<p class="v-lead">Every flashcard review tells Vuurtoren a bit more about what you remember. Its built-in reviews use FSRS, a method Anki also offers, to decide when a word should come back<sup>1–4</sup>. If you review in Anki, Vuurtoren can read that history too.</p><p>When you start, you can check your level, so that Vuurtoren knows which words you already know.</p>`,
  chance,
  refs(
    [
      [["https://doi.org/10.1037/0033-2909.132.3.354", "Cepeda et al. 2006"]],
      [YE],
      [["https://doi.org/10.1109/TKDE.2023.3251721", "Su et al. 2023"]],
      [FSRS],
    ],
    deep("3-what-you-know", "reviews"),
  ),
);

const practice = sec(
  "h-practice",
  "practice",
  "How Practice picks an exercise",
  `<p class="v-lead">Practice brings back words you've met so you can recall them from memory<sup>1</sup>. You might put a sentence in order or type a Dutch word. On Android you can also say the sentence aloud if Dutch speech recognition is available.</p><p>Vuurtoren uses your answers to choose an exercise at a level you can manage<sup>2–3</sup> and decide when to bring the word back<sup>4–5</sup>.</p><h3>How many minutes a day</h3><p>Your lessons for the day are on Today. You choose how many minutes a day you want to study at most, from 5 to 45.</p>`,
  order(
    "I'll call you tomorrow.",
    "Ik bel je morgen op",
    ["op", "je", "belt", "ik", "morgen", "bel"],
    ["ik"],
    "Morgen bel ik je op",
  ),
  refs(
    [
      [["https://doi.org/10.1126/science.1152408", "Karpicke &amp; Roediger 2008"]],
      [["https://doi.org/10.1016/j.compedu.2016.03.017", "Pelánek 2016"]],
      [["https://doi.org/10.1038/s41467-019-12552-4", "Wilson et al. 2019"]],
      [YE],
      [FSRS],
    ],
    deep("57-lessons", "Practice"),
  ),
  true,
);

/* The app's topic about "bel … op", from packages/content/grammar/nl/separable-verbs.md, in the app's own
   page. The explanation, which is what the picture shows, is word for word. Its rule has the sentence of the first screen. */
const nlI = (t) => `<i lang="nl">${t}</i>`;
const put = (h, pairs) =>
  pairs.reduce((x, [r, to]) => {
    if (!r.test(x)) throw new Error("not in the topic: " + r);
    return x.replace(r, () => to);
  }, h);
export const topic = () =>
  put(T.grammarTopic(), [
    [
      /<span class="nl" lang="nl">De<\/span> and <span class="nl" lang="nl">het<\/span>/,
      "Separable verbs",
    ],
    [
      /<b class='lv'>A1<\/b> Nouns &amp; articles, Mastered/,
      "<b class='lv' style='margin:0'>A2</b>, Verbs, 69% right",
    ],
    [
      /<p class="gt-sum">.*?<\/p>/s,
      `<p class="meta gt-seen">Seen 4 times in 2 texts of yours</p><p class="gt-sum">Many verbs start with a stressed particle such as op, mee, aan or uit, which splits off and goes to the end of a main clause.</p>`,
    ],
    [
      /<p>Dutch has two words for.*?<\/p>/s,
      `<p>Some verbs are made of a <b>particle</b> + a verb: ${nlI("op + bellen = opbellen")} (to call), ${nlI("mee + nemen = meenemen")} (to take along). The particle is <b>stressed</b>: ${nlI("OPbellen")}. These verbs are <b>separable</b>.</p><ul><li>In a <b>main clause</b> in the present or simple past, the particle goes to the <b>end</b>: ${nlI("Ik bel je morgen op.")}</li><li>When the verb is at the end anyway, the parts stay <b>together</b>: after a modal (${nlI("Ik wil je opbellen")}), in a subordinate clause (${nlI("…omdat ik je opbel")}).</li><li>In the <b>past participle</b>, ${nlI("ge-")} goes <b>between</b> the parts: ${nlI("opgebeld")}, ${nlI("meegenomen")}, ${nlI("aangekomen")}.</li><li>With <b>te</b>, te also goes between them, and you write three words: ${nlI("op te bellen")}.</li></ul><p>Common particles: ${nlI("aan, af, bij, door, in, mee, na, om, op, over, terug, toe, uit, voor, weg")}, and words like ${nlI("thuis")} (${nlI("thuiskomen")}), ${nlI("schoon")} (${nlI("schoonmaken")}), ${nlI("kennis")} (${nlI("kennismaken")}).</p><p>Some particles can also be inseparable prefixes (${nlI("door, over, om, onder, voor")}). Then the stress tells you: see inseparable prefixes.</p>`,
    ],
    [
      /(?<=<div class="pattern" lang="nl">).*?(?=<\/div>)/s,
      `<p>Ik ruim mijn kamer op.</p><p>Ik moet mijn kamer opruimen. …dat ik mijn kamer opruim.</p><p>opgeruimd</p><p>op te ruimen</p>`,
    ],
    [
      /(?<=<ul class="gx">).*?(?=<\/ul>)/s,
      [
        ["Ik <b>sta</b> elke dag om zeven uur <b>op</b>.", "I get up at seven every day."],
        ["<b>Neem</b> je een paraplu <b>mee</b>?", "Are you taking an umbrella with you?"],
        ["De trein <b>kwam</b> te laat <b>aan</b>.", "The train arrived late."],
      ]
        .map(
          ([n, e]) => `<li><p class="cr-q" lang="nl">${n}</p><span class="meta">${e}</span></li>`,
        )
        .join(""),
    ],
  ]);
const GR =
  "A grammar topic in the app: Separable verbs, with its rule. One of its sentences is: Ik bel je morgen op.";
const grammar = sec(
  "h-grammar",
  "grammar",
  "Where the grammar comes from",
  `<p class="v-lead">Tap a word to see a grammar note when one is available. You can also browse 63 topics from A1 to C1.</p><p>Each topic explains a rule with examples, and you can practice it. The rules follow <a href="https://e-ans.ivdnt.org/">the e-ANS</a>, the reference grammar of Dutch, and <a href="https://taaladvies.net/">Taaladvies</a>, simplified for learners.</p>`,
  `<figure class="v-shot">${pane(`<div class="dk-narrow">${topic()}</div>`, GR, { at: "grammar", w: 760, hh: 692 })}${crop(topic(), GR, "v-crop--gr")}<figcaption>A grammar topic in the app.</figcaption></figure>`,
  names(
    [
      ["https://doi.org/10.4324/9780203895320", "Donaldson 2008"],
      ["https://doi.org/10.4324/9780203935712", "Shetter &amp; Ham 2007"],
    ],
    deep("28-grammar-detectors", "grammar"),
  ),
);

/* The three tools, each with what it finds in the sentence of the first screen. */
const row = (t, p, h, c) =>
  `<tr class="v-tk-${c}"><th scope="row">${t}</th><td class="v-tk-by">${p}</td><td class="v-tk-r">${h}</td></tr>`;
const wd = (w, b, k = "") =>
  `<span class="v-tk-w"${k ? ` data-k="${k}"` : ""}><b>${w}</b><small>${b}</small></span>`;
const taken = `<table class="v-tk"><caption>What runs offline on your computer</caption><thead class="v-sr"><tr><th scope="col">Step</th><th scope="col">Tools</th><th scope="col">What it finds in one sentence</th></tr></thead><tbody>${row("Analysis", "spaCy, Dutch model. On Linux you can add SyntaxDot.", `<span class="v-tk-s" lang="nl">${wd("Ik", "ik")} ${wd("bel", "opbellen", "v")} ${wd("je", "je")} ${wd("morgen", "morgen")} ${wd("op", "opbellen", "v")}</span>`, "a")}${row("Translation", "OPUS-MT, Dutch to English", `<span class="v-tk-en">I'll call you tomorrow.</span>`, "t")}${row("Dictionary", "Wiktionary, Tatoeba, wordfreq", `<span class="v-tk-dw"><span><b lang="nl">opbellen</b> to call</span> <span><b lang="nl">morgen</b> tomorrow</span></span>`, "d")}</tbody></table>`;
const text = sec(
  "h-text",
  "text",
  "How a text is prepared",
  `<p class="v-lead">When you add a text, the language tools find the dictionary forms of its words, look for grammar patterns and translate the sentences. On a computer this can run offline once the language data is installed. On Android you can read the stories that come with the app and texts already prepared for you.</p>`,
  taken,
  names(
    [
      ["https://spacy.io/", "spaCy"],
      ["https://github.com/tensordot/syntaxdot", "SyntaxDot"],
      ["https://hdl.handle.net/10900/119167", "de Kok et al. 2020"],
      ["https://github.com/Helsinki-NLP/Opus-MT", "OPUS-MT"],
      ["https://kaikki.org/", "Wiktionary via Kaikki"],
      ["https://tatoeba.org/", "Tatoeba"],
      ["https://github.com/rspeer/wordfreq", "wordfreq"],
    ],
    deep("2-reading-the-dutch", "your own texts"),
  ),
  true,
);

const day = sec(
  "h-daily",
  "daily",
  "Where the daily story and the news come from",
  `<p class="v-lead">Every morning there is a new story and the news in easy Dutch. They are free, and you don't need an AI key.</p><p>An AI writes the daily story and the news for Vuurtoren. The news comes from the headlines and summaries of NU.nl and RTL Nieuws. The story is made up and set in the Netherlands.</p>`,
  // The steps belong to the news, so they stand under its example.
  daily.replace(
    "</li></ul>",
    () =>
      flow("How a news text is made", [
        ["Reports", "Vuurtoren collects the headlines and summaries of the day."],
        ["Text", "An AI writes a short text in easy Dutch from these reports."],
        ["Check", "Our code checks the numbers, and an AI checks the names and claims."],
        ["Links", "You can open the full articles under the text."],
      ]) + "</li></ul>",
  ),
  names([
    ["https://www.nu.nl/", "NU.nl"],
    ["https://www.rtl.nl/", "RTL Nieuws"],
  ]),
);

const ai = sec(
  "ai-stories",
  "ai",
  "How AI writes a story",
  `<p class="v-lead">If you add your own AI key, you can ask for a story about something you want to read. Vuurtoren sends your provider a sample of your vocabulary, then checks the words in the story it gets back.</p>`,
  `<div class="v-hp-m"><p>With your own key you can also ask for an explanation of a sentence, or chat in Dutch and get corrections. <a href="${S}docs/ai.html">See what each feature sends to your provider</a>.</p>${deep("8-where-ai-is-optional", "AI")}</div>`,
);

const end = cloth(
  "try",
  `<div class="v-split"><h2 id="try-h">Try it with a story.</h2><div><p class="v-lead">The app comes with Dutch stories you can open without an AI key.</p><div class="v-act">${btn("Download Vuurtoren", "#g-h", "p")}${btn("The full write-up for developers", ALG)}</div></div></div>`,
).replace(
  /<\/div><\/div><\/section>$/,
  `</div>${shelf.replace(/^.*?(?=<ul)/s, "")}</div></section>`,
);

export const howPage = `<div class="v" id="how" data-page="how">${header("how")}${main("how", hero + `<div class="v-how">${line(TOC)}${read + wordsS + practice + grammar + text + day + ai}</div>` + end + thanks)}${footer}</div>`;
