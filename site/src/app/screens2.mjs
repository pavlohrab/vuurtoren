// The vision mock's screens, part 2: Add text, Grammar, Exam, Courses, Talk, Settings, the first
// visit, errors, and the shell (tab bar, More, the still phone and the computer frame).
import fs from "fs";
import { lighthouse } from "./art.mjs";
import { slider as slider2 } from "./minutes.mjs";
import { icon, arrow, chev, head, page, btn, link, row, sec, sw, tabs, set, field, fold, sheet, notice, bar, uid } from "./screens.mjs";
// A slider: a 4 px track and a 20 px round knob.
const slider = (f, w = "") => `<span class="slider"${w ? ` style="width:${w}"` : ""}><span class="bar"><i style="--f:${f}"></i></span><span class="slider-th" style="--f:${f}"></span></span>`;

// The app's logo, from the file that scripts/icons/make.mjs writes for the app (packages/ui, Logo.tsx).
const LOGO = (() => {
  const s = fs.readFileSync(new URL("../../../packages/ui/src/logoArt.ts", import.meta.url), "utf8");
  const one = (re) => { const m = s.match(re); if (!m) throw new Error("not in logoArt.ts: " + re); return m[1]; };
  const w = +one(/WORD_WIDTH = ([\d.]+)/), mark = [...s.matchAll(/d: "([^"]+)", part: "(\w+)"/g)].map(([, d, p]) => `<path class="lg-${p}" d="${d}"/>`).join("");
  return `<svg width="26" height="26" viewBox="${one(/LOGO_BOX = "([^"]+)"/)}" aria-hidden="true">${mark}</svg><svg class="lg-w side-l" width="${((26 * w) / 64).toFixed(1)}" height="26" viewBox="0 0 ${w} 64" aria-hidden="true"><path d="${one(/WORD_PATH =\s*"([^"]+)"/)}"/></svg>`;
})();

/* ---------- Add text ---------- */
const ADD = ["Paste", "Link", "PDF", "Photo", "AI"];
const addTabs = (on) => `<span class="tabs tabs--fill" role="tablist">${ADD.map((l, i) => `<button type="button" role="tab" aria-selected="${i === on}" data-go="add-${["paste", "web", "pdf", "photo", "ai"][i]}">${l}</button>`).join("")}</span>`;
const addPage = (on, body, ready = false, why = "") => page(head("Add text", { back: ["Library", "library"] }), `${addTabs(on)}<div class="form">${body}${field("", { label: "Title (optional)" })}</div><a class="k-btn k-btn--primary k-btn--lg k-btn--block" ${ready ? 'data-go="add-preparing" data-dir="push"' : 'aria-disabled="true"'}>Add text</a>${why ? `<p class="meta" style="margin-top:8px">${why}</p>` : ""}`);
// Careful mode's tick (V2, as on feat/careful-app): on Photo and Scan pages, only when AI is set up,
// unticked on every visit. It names the provider the page photos go to.
const careful = `<label class="ck-tick"><input type="checkbox" class="ck-box"><span><span>Make the sentences better with AI (about 50% fewer mistakes).</span><span class="meta">The page photos and the text we read go to Anthropic.</span></span></label>`;
// The scanned page, drawn as lines (the app shows the photo); hit: where the word in the panel is.
const scanPage = (hit = true) => `<div class="ck-page" role="img" aria-label="The scanned page"><i class="ck-ttl"></i>${Array.from({ length: 13 }, (_, i) => `<i class="ck-ln${i % 5 === 4 ? " ck-ln--s" : ""}"></i>`).join("")}${hit ? '<b class="ck-hit"></b>' : ""}</div>`;
const pager = `<div class="ck-pager"><button type="button" class="icon-b" aria-label="Previous page" aria-disabled="true">${icon("chevron-left", 16)}</button><span class="meta">Page 1 of 2</span><button type="button" class="icon-b" aria-label="Next page">${icon("chevron-right", 16)}</button></div>`;
const ckNav = (n, of, what) => `<span class="ck-nav"><button type="button" class="icon-b" aria-label="Previous ${what}">${icon("chevron-left", 16)}</button><span class="meta">${n} / ${of}</span><button type="button" class="icon-b" aria-label="Next ${what}">${icon("chevron-right", 16)}</button></span>`;
// on a phone the bar has two rows, the status with the menu and Cancel,
// then the actions as an equal pair; on a computer it is one row.
const ckBar = (status, acts) => `<div class="ck-bar"><span class="ck-bar-s"><span class="meta" role="status">${status}</span><span class="ck-bar-t"><button type="button" class="icon-b" aria-label="Menu of this text" data-go="add-menu" data-dir="sheet">${icon("ellipsis", 18)}</button><a class="k-btn k-btn--ghost" data-go="add-photo" data-dir="back">Cancel</a></span></span><span class="ck-acts">${acts}</span></div>`;
const heads = `<div class="sec-h ck-sh"><h2 class="k-section-title">Headings</h2><button type="button" class="ck-chip">Mark headings</button></div><div class="rows">${["Op de markt", "Thuis"].map((h, i) => `<div class="row ck-hrow"><span class="row-t"><b lang="nl"${i ? ' style="padding-left:16px"' : ""}>${h}</b></span><a class="k-link k-link--sm">Not a heading</a></div>`).join("")}</div>`;
const leftOut = `<div class="ck-left"><h3 class="ck-lh">Left out of page 1</h3><div class="row ck-hrow"><span class="row-t"><span class="meta">Line at the top of the page</span><s lang="nl">Markt en keuken</s></span><a class="k-link k-link--sm">Bring back</a></div></div>`;
// word: the text with the flagged or changed words; careful: the AI's changes are marked.
const ckText = (careful) => `<div class="ck-txt" lang="nl"><h3>Op de ${careful ? '<span class="ck-chg" data-on>markt</span>' : "markt"}</h3><p>Wij kochten vis en kaas bij de kraam. De ${careful ? '<span class="ck-chg">verkoopster</span>' : '<u class="ck-flag" data-on>verkoper</u>'} gaf ons een ${careful ? '<span class="ck-chg">stukje</span>' : "stuk"} kaas om te <u class="ck-flag">proeven</u>.</p><div class="ck-out"><span class="meta" lang="en">Page number</span><span>12</span><a class="k-link k-link--sm" lang="en">Leave out</a></div><h3>Thuis</h3><p>We aten de vis met brood. Daarna dronken we koffie in de tuin.</p></div>`;
const keys = `<p class="keyline only-desk"><span><span class="key">←</span> <span class="key">→</span> move between words</span><span><span class="key">1</span>–<span class="key">3</span> take a suggestion</span><span><span class="key">E</span> edit</span><span><span class="key">K</span> keep</span></p>`;
// The word panel: pinned at the foot on a phone, at the top of the text column on a computer.
const ckPanel = (careful) => careful
  ? `<div class="ck-panel" role="region" aria-label="The AI's change"><div class="ck-ph"><span class="ck-w"><b lang="nl">markt</b><span class="meta">Changed from “<span lang="nl">rnarkt</span>”</span></span>${ckNav(1, 7, "AI change")}</div><div class="ck-pa"><a class="k-btn k-btn--secondary">Accept</a><a class="k-btn k-btn--ghost">${icon("undo-2", 16)}Undo</a></div></div>`
  : `<div class="ck-panel" role="region" aria-label="Word to check"><div class="ck-crop" role="img" aria-label="The scan of “verkoper”"><i></i></div><div class="ck-ph"><span class="ck-w"><b lang="nl">verkoper</b><span class="meta">Unclear in the scan</span></span>${ckNav(3, 12, "word to check")}</div><div class="ck-pa">${["verkoper", "verkoopster", "verkopen"].map((w, i) => `<a class="k-btn k-btn--secondary ck-sug" lang="nl"><span class="key" aria-hidden="true">${i + 1}</span>${w}</a>`).join("")}</div><div class="ck-pa"><a class="k-btn k-btn--ghost">Edit</a><a class="k-btn k-btn--ghost">Keep</a><a class="k-btn k-btn--ghost">${icon("undo-2", 16)}Undo</a></div></div>`;
// Check the text, as at origin/main (OcrReview, CheckOutline, LeftOut) with careful mode from
// feat/careful-app. mode: "" | "careful" (the AI's changes) | "two" (two readings of a page).
const check = (mode = "") => {
  const back = { back: ["Add text", "add-photo"] };
  if (mode === "two") {
    const rd = (t, body, b) => `<div class="ck-read"><h3 class="ck-lh">${t}</h3><div class="ck-txt" lang="nl">${body}</div><a class="k-btn k-btn--secondary">${b}</a></div>`;
    return page(head("Check the text", { ...back, line: "The AI's changes are marked. Accept or undo each one, then press Add text." }), `${ckBar("Pick a reading for the page.", '<a class="k-btn k-btn--primary" aria-disabled="true">Add text</a>')}<div class="ck-grid"><div class="ck-img">${scanPage(false)}${pager}</div><div class="ck-text">${heads}<div class="ck-two">${rd("Our reading", "<p>Op de rnarkt</p><p>Wij kochten vis en kaas bij de kraam. De verkoper gaf ons een stuk kaas om te proeven.</p>", "Use our reading")}${rd("The AI's reading", '<p>Op de <span class="ck-chg">markt</span></p><p>Wij kochten vis en kaas bij de kraam. De <span class="ck-chg">verkoopster</span> gaf ons een <span class="ck-chg">stukje</span> kaas om te proeven.</p>', "Use the AI's reading")}</div></div></div>`);
  }
  const c = mode === "careful";
  const acts = c ? '<a class="k-btn k-btn--secondary">Accept all 7 changes</a><a class="k-btn k-btn--primary" aria-disabled="true" aria-describedby="ck-why">Add text</a>' : '<a class="k-btn k-btn--primary" data-go="add-preparing" data-dir="push">Add text</a>';
  return page(head("Check the text", { ...back, line: c ? "The AI's changes are marked. Accept or undo each one, then press Add text." : "Underlined words may be misread. Fix them, then press Add text." }), `${ckBar(c ? "7 changes to decide" : "12 words to check", acts)}${c ? '<p class="meta ck-why" id="ck-why">Decide the 7 changes that are left first.</p>' : ""}<div class="ck-grid"><div class="ck-img">${scanPage()}${pager}</div><div class="ck-text">${heads}${ckText(c)}${leftOut}${keys}</div>${ckPanel(c)}</div>`);
};
// Add text on a phone with no computer or server: the notice line and the two ways to connect.
const alone = () => `${notice("Your phone needs your computer or a server to read new texts. Stories, news and practice work without one.")}<div class="rows" style="border-top:0;margin-bottom:18px">${row("Connect your computer", "With a pairing code, in Your devices.", { to: "settings-devices-new", end: chev })}${row("Use your own server", "With a username and password, in Your devices.", { to: "settings-devices-new", end: chev })}</div>`;
const LENGTHS = ["Quick", "Short", "Medium", "Long", "Extended"];
const aiForm = (off = false) => page(head("Add text", { back: ["Library", "library"] }), `${addTabs(4)}${off ? notice("Write with AI needs a connection to your AI provider. Your earlier stories are saved in Library.", "add-off") : ""}<div class="form">${field("A day at the market", { label: "Topic (optional)", val: "Een dag op de markt", nl: true })}<label class="lbl">Format</label>${tabs(["Story", "Dialogue", "News", "Letter"], 0)}<label class="lbl">Length</label>${tabs(LENGTHS, 0, "tabs--len")}<p class="meta" style="margin-top:6px">Quick, about 150 words</p>${fold("Story options", "<b class='lv'>A2</b> your 10 new words")}${fold("Usage details")}</div><a class="k-btn k-btn--primary k-btn--lg k-btn--block" ${off ? 'aria-disabled="true"' : 'data-go="add-preparing" data-dir="push"'}>Write the story</a>`);
// Scan pages starts with its button. off: the phone cannot reach a computer or server now.
const scan = (off = false) => page(head("Scan pages", { back: ["Add text", "add-photo"], line: "Each page is saved on this phone as you scan it." }), `${careful}${btn(`${icon("scan-line", 18)}Scan pages`, "primary k-btn--lg k-btn--block")}${sec("Saved scans", `<div class="rows"><div class="row ck-hrow"><span class="row-t"><b>3 pages, today 10:42</b><span>${off ? "You can finish this scan when your phone is connected to your server or your computer." : "It is not added yet."}</span></span><span class="ck-acts">${off ? '<a class="k-link k-link--sm" aria-disabled="true">Finish</a>' : '<a class="k-link k-link--sm" data-go="add-check" data-dir="push">Finish</a>'}<button type="button" class="icon-b" aria-label="Menu of 3 pages, today 10:42">${icon("ellipsis", 18)}</button></span></div></div>`)}`);
export const add = {
  paste: () => addPage(0, field("Paste or type Dutch text here", { label: "Text", tall: true }), false, "Paste or type a text first."),
  web: () => addPage(1, field("https://", { label: "Web address", val: "https://nos.nl/artikel/nieuwe-brug" }), true),
  pdf: () => addPage(2, `<label class="lbl">PDF</label><a class="k-btn k-btn--secondary">${icon("file-text", 16)}Choose a PDF</a>`, false, "Choose a PDF first."),
  photo: () => addPage(3, `<label class="lbl">Photo of a page</label><div class="lc-act" style="margin-top:0"><a class="k-btn k-btn--secondary" data-go="add-scan" data-dir="push">${icon("camera", 16)}Scan pages</a><a class="k-btn k-btn--secondary">${icon("image", 16)}Choose a photo</a></div>${careful}`, false, "Choose a photo or scan pages first."),
  ai: () => aiForm(),
  aioff: () => aiForm(true),
  alone: () => page(head("Add text", { back: ["Library", "library-empty-alone"] }), `${alone()}${addTabs(0)}<div class="form">${field("Paste or type Dutch text here", { label: "Text", tall: true })}${field("", { label: "Title (optional)" })}</div><a class="k-btn k-btn--primary k-btn--lg k-btn--block" aria-disabled="true">Add text</a>`),
  scan: () => scan(),
  scanoff: () => scan(true),
  check: () => check(),
  careful: () => check("careful"),
  two: () => check("two"),
  // the check's menu, as a menu sheet over the check. Its items are
  // OcrReview's and Import's at origin/main; it is named "Menu of this text".
  menu: () => check() + sheet(`@@T<div class="rows" style="margin-top:4px">${row("Edit the whole text", "", { ic: "pencil", end: "" })}${row("Accept all suggestions", "", { ic: "check-check", end: "" })}${row("Skip review", "", { ic: "skip-forward", end: "" })}</div>`, "", { title: "Menu of this text" }).replace('<h2 class="k-section-title" id=', '<h2 class="sr" id='),
  nofound: () => page(head("No text found", { back: ["Add text", "add-photo"], line: "Scan the pages again, or choose a photo of them." }), btn(`${icon("image", 16)}Choose a photo`, "primary k-btn--lg", 'data-go="add-photo" data-dir="back"')),
  preparing: () => page(head("Preparing your text", { back: ["Library", "library-adding"] }), `<div class="prep"><span class="bar" style="display:block"><i style="--f:.6" data-prep></i></span><p style="margin-top:10px !important">Vuurtoren is finding the words you know. This is step 3 of 5.</p></div><p class="meta" style="margin-top:14px">You can go back to Library. The text appears there when it is ready.</p>`),
  failed: () => page(head("This text could not be added", { back: ["Library", "library"], line: "The server that prepares texts could not finish it." }), `<p>Press Try again. If it fails again, open <a class="inl" data-go="feedback" data-dir="sheet">Settings → This app → Send feedback</a> and add the technical details below.</p><div class="lc-act">${btn("Try again", "primary k-btn--lg", 'data-go="add-preparing" data-dir="back"')}<a class="k-link" data-go="library" data-dir="back">Remove “Een nieuwe brug in Utrecht”</a></div><div style="margin-top:14px">${fold("Technical details")}</div>`),
};

/* ---------- Grammar ---------- */
// freq: the four frequent topics (personal pronouns, the present tense,
// prepositions, adverbs) keep their status and show no seen count.
export function grammar(freq = false) {
  const r = (t, l, s) => row(t, l, { s, to: "grammar-topic" });
  const lv = (t, l) => `<div class="glv"><h2 class="k-section-title">${t}</h2><p class="meta">${l}</p></div>`;
  return page(head("Grammar"), `<div style="margin-bottom:14px">${tabs(["Learning path", "By topic"])}</div><div style="margin-bottom:12px">${field("Search topics", { ic: "search" })}</div>${btn(`${icon("dumbbell", 16)}Practice grammar`, "secondary", 'data-go="l-dehet" data-dir="lesson"')}
  ${lv("A1", "First sentences: the present tense, the verb in second place, <i lang=\"nl\">de</i> and <i lang=\"nl\">het</i>, pronouns and numbers.")}<div class="rows">${r('<span class="nl" lang="nl">De</span> and <span class="nl" lang="nl">het</span>', "Seen 12 times", "Mastered")}${freq ? r("Personal pronouns", "", "Mastered") : ""}${r("The present tense", "", "Mastered")}${r("Word order in a main clause", "Seen 7 times", "Mastered")}</div>
  ${lv("A2", "The past and the future, separable verbs, adjective endings and clauses with the verb at the end.")}<div class="rows">${r("Separable verbs", "Next for you", "69% right")}${r("Adjective endings (the -e rule)", "Seen 3 times", "55% right")}${r("The perfect tense", "Seen 3 times", "64% right")}${r("Subordinate clauses", "", "Not practiced yet")}${r("Prepositions of place", "", "Not practiced yet")}${freq ? r("Adverbs (how, when, where, how much)", "", "Not practiced yet") : ""}</div>`);
}
const gex = (nl, t) => `<li><p class="cr-q" lang="nl">${nl}</p><span class="meta"${t[0] === "@" ? "" : ' lang="nl"'}>${t.replace(/^@/, "")}</span></li>`;
const gmis = (w, r, why) => `<li><p><s lang="nl">${w}</s> <span aria-hidden="true">→</span> <i lang="nl">${r}</i></p><span class="meta">${why}</span></li>`;
const gsrc = (list) => `<p class="meta gt-src">Sources: ${list.map((x) => `<a class="inl">${x}</a>`).join('<span aria-hidden="true">, </span>')}</p>`;
const gpager = (prev, next) => `<nav class="gt-pager" aria-label="Learning path">${prev ? `<a class="gt-pg" rel="prev" data-go="grammar-topic" data-dir="push"><span class="meta">${icon("arrow-left", 14)}Previous</span><b>${prev}</b></a>` : "<span></span>"}${next ? `<a class="gt-pg gt-pg--next" rel="next" data-go="grammar-topic" data-dir="push"><span class="meta">Next${icon("arrow-right", 14)}</span><b>${next}</b></a>` : ""}</nav>`;
const gtatoeba = (list) => sec("More examples", `<ul class="gx">${list.map(([nl, en]) => gex(nl, "@" + en)).join("")}</ul><p class="meta gt-credit">Sentences from <a class="inl">Tatoeba</a> (CC BY 2.0 FR).</p>`);
const topicPage = (T, slot, { story = true } = {}) => page(head(T.title, { back: ["Grammar", "grammar"], line: T.line }), `<div class="prose gt-prose"><p class="gt-sum">${T.summary}</p>${T.prose}
  <h2 class="k-section-title">Pattern</h2><div class="pattern" lang="nl">${T.pattern}</div>
  ${slot === null ? "" : `<div class="gt-slot">${slot}</div>`}</div>
  ${sec("Examples", `<ul class="gx">${T.examples.map(([nl, en]) => gex(nl, "@" + en)).join("")}</ul>`)}
  ${T.yours ? sec("Examples from your reading", `<ul class="gx">${T.yours.map(([a, b]) => gex(a, b)).join("")}</ul>`) : ""}
  ${T.more ? gtatoeba(T.more) : ""}
  ${sec("Common mistakes", `<ul class="gx">${T.mistakes.map((m) => gmis(...m)).join("")}</ul>`)}
  ${sec("Related topics", `<div class="rows">${T.related.map(([t, l, to]) => row(t, l, { to: to || "grammar-topic" })).join("")}</div>`)}
  ${story ? `<p style="margin-top:18px !important">${link("Write a story", 'data-go="add-ai" data-dir="push"')}</p>` : ""}
  ${gsrc(T.sources)}${gpager(T.prev, T.next)}`);
const TOPICS = {
  dehet: { title: '<span class="nl" lang="nl">De</span> and <span class="nl" lang="nl">het</span>', line: "<b class='lv'>A1</b> Nouns &amp; articles, Mastered",
    summary: "Every noun is a de-word or a het-word. All plurals and most nouns take <i lang=\"nl\">de</i>, all diminutives take <i lang=\"nl\">het</i>, and <i lang=\"nl\">een</i> is the same for both.",
    prose: `<p>Dutch has two words for “the”: <i lang="nl">de</i> and <i lang="nl">het</i>. Most nouns take <i lang="nl">de</i>. You learn the article with the noun. Small things ending in <i lang="nl">‑je</i> always take <i lang="nl">het</i>: <i lang="nl">het huisje</i>.</p>`,
    pattern: "<p><b>de</b> man, <b>de</b> vrouw, <b>de</b> stad</p><p><b>het</b> huis, <b>het</b> kind, <b>het</b> boek</p>",
    yours: [["In <b>het</b> dorp is maar één bakker.", "De laatste bakker"], ["Ze neemt een boek mee, want <b>de</b> reis duurt lang.", "Een dag in Utrecht"], ["Vandaag staat zij vroeg op omdat <b>de</b> trein om acht uur vertrekt.", "Een dag in Utrecht"]],
    examples: [["<b>De</b> tafel is groot en <b>het</b> raam is klein.", "The table is big and the window is small."], ["<b>De</b> kinderen spelen buiten.", "The children are playing outside."], ["<b>Het</b> meisje leest <b>een</b> boek.", "The girl is reading a book."]],
    more: [["<b>Het</b> water is koud.", "The water is cold."], ["<b>De</b> hond slaapt in de keuken.", "The dog is sleeping in the kitchen."]],
    mistakes: [["de meisje", "het meisje", 'A word ending in ‑je takes <i lang="nl">het</i>.'], ["het stad", "de stad", 'Most nouns take <i lang="nl">de</i>.']],
    related: [["Diminutives (-je, -tje, -pje, -etje)", "A2"], ['<span class="nl" lang="nl">Deze</span>, <span class="nl" lang="nl">dit</span>, <span class="nl" lang="nl">die</span> and <span class="nl" lang="nl">dat</span>', "<b class='lv'>A1</b> Mastered"], ["Adjective endings (the -e rule)", "<b class='lv'>A2</b> 55% right"], ["Plural nouns (-en and -s)", "<b class='lv'>A1</b> Mastered"], ["Building words (compounds, -heid, -ing, -er, on-…)", "B1"]],
    sources: ["e-ANS 3.3.2", "Donaldson 2008 (2nd ed.) §5.1–5.2 pp. 25–31", "Donaldson 2008 (2nd ed.) §7.1 pp. 34–43", "Shetter &amp; Ham 2007 (9th ed.) §4.1–4.2 pp. 28–29"], prev: "The present tense", next: "Plural nouns" },
  comparing: { title: "Comparing (groter, grootst)", line: "<b class='lv'>A2</b> Adjectives &amp; adverbs, Not practiced yet",
    summary: "Add -er for “more” (<i lang=\"nl\">groter dan</i>) and -st for “most” (<i lang=\"nl\">het grootst</i>). A few common words are irregular.",
    prose: `<p>Dutch compares with endings, also for long words: <b>-er</b> for “more” and <b>-st</b> for “most”. Words ending in <i lang="nl">-r</i> add <b>-der</b>: <i lang="nl">duur → duurder</i>.</p>`,
    pattern: "<p>goedkop<b>er</b> dan</p><p>de goedkoop<b>ste</b> fiets</p><p>Deze is het goedkoop<b>st</b>.</p>",
    yours: [["De nieuwe brug is <b>langer</b> dan de oude.", "Een nieuwe brug in Utrecht"]],
    examples: [["Mijn broer is twee jaar <b>ouder</b> dan ik.", "My brother is two years older than me."], ["Dat was de <b>leukste</b> dag van de vakantie.", "That was the nicest day of the holiday."], ["Ik drink <b>liever</b> thee dan koffie.", "I prefer tea to coffee."]],
    more: [["Deze kamer is <b>groter</b> dan de mijne.", "This room is bigger than mine."], ["Hij is de <b>oudste</b> van de klas.", "He is the oldest in the class."]],
    mistakes: [["duurer", "duurder", "After r, add -der."], ["groter als", "groter dan", 'Use <i lang="nl">dan</i> after a comparative.']],
    related: [["Adjective endings (the -e rule)", "<b class='lv'>A2</b> 55% right"], ["Adverbs (how, when, where, how much)", "<b class='lv'>B1</b> Not practiced yet", "gt-ai"], ["Spelling rules (one vowel or two)", "A1", "gt-none"]],
    sources: ["e-ANS 6.2.4", "Taaladvies (meest)", "Donaldson 2008 (2nd ed.) §9.2–9.3 pp. 111–116", "Donaldson 2008 (2nd ed.) §10.1 pp. 133–137", "Shetter &amp; Ham 2007 (9th ed.) §7.4–7.5 pp. 52–55"], prev: "Adjective endings (the -e rule)", next: "Diminutives (-je, -tje, -pje, -etje)" },
  adverbs: { title: "Adverbs (how, when, where, how much)", line: "<b class='lv'>B1</b> Adjectives &amp; adverbs, Not practiced yet",
    summary: "Most adjectives work as adverbs without any ending. Small words of degree, time and place (<i lang=\"nl\">heel, al, nog, pas, hier, daar</i>) are worth learning one by one.",
    prose: `<p>An adverb tells you how, when, where or how much. English often adds “-ly”. Dutch does not: the adjective is used as it is. <i lang="nl">Hij is snel. Hij rijdt snel.</i></p>`,
    pattern: "<p>Ze zingt <b>mooi</b>.</p><p>Ik lees <b>graag</b>.</p><p>Ik wacht <b>al</b> een uur.</p>",
    examples: [["Ik woon hier <b>al</b> vijf jaar.", "I have been living here for five years."], ["De winkel gaat <b>pas</b> om tien uur open.", "The shop doesn't open until ten."], ["Ik kook <b>graag</b> voor vrienden.", "I like cooking for friends."]],
    more: [["Ze spreekt <b>heel</b> goed Nederlands.", "She speaks Dutch very well."], ["Ik ben <b>nog nooit</b> in Parijs geweest.", "I have never been to Paris."]],
    mistakes: [["Hij rijdt snellijk.", "Hij rijdt snel.", "Dutch adds no ending for “-ly”."], ["Ik woon hier sinds vijf jaar.", "Ik woon hier al vijf jaar.", 'For “for … now”, use <i lang="nl">al</i> and the present.']],
    related: [["Comparing (groter, grootst)", "<b class='lv'>A2</b> Not practiced yet", "gt-ready"], ["Time, manner, place", "A2"], ["Little words that add tone (even, maar, toch, wel, eens…)", "B1"], ['<span class="nl" lang="nl">erop</span>, <span class="nl" lang="nl">daarmee</span>, <span class="nl" lang="nl">waarover</span> (er/daar/hier/waar + preposition)', "B1"]],
    sources: ["e-ANS 8.3", "Donaldson 2008 (2nd ed.) §10.2–10.3 pp. 137–155", "Shetter &amp; Ham 2007 (9th ed.) §7.3 p. 52"], prev: "Easily confused verbs (kennen/weten, wonen/leven…)", next: "Little words that add tone (even, maar, toch, wel, eens…)" },
  spelling: { title: "Spelling rules (one vowel or two)", line: "<b class='lv'>A1</b> Spelling &amp; word building",
    summary: "Whether a long vowel is written with one letter or two depends on the syllable, and this explains many changes in verbs, plurals and adjectives.",
    prose: `<p>A long vowel needs two letters in a closed syllable (<i lang="nl">groot</i>) and one in an open syllable (<i lang="nl">gro-te</i>). A short vowel stays in a closed syllable, so the consonant doubles: <i lang="nl">bed → bed-den</i>.</p>`,
    pattern: "<p><b>aa ee oo uu</b>: maan, been, boom, muur</p><p><b>a e o u</b>: ma-nen, be-nen, bo-men, mu-ren</p><p>bed → bed<b>d</b>en, kat → kat<b>t</b>en</p>",
    examples: [["Ik heb twee <b>grote</b> tassen.", "I have two big bags."], ["In de tuin staan drie <b>bomen</b>.", "There are three trees in the garden."], ["De <b>katten</b> slapen op het bed.", "The cats are sleeping on the bed."]],
    mistakes: [["grootte tassen", "grote tassen", "In an open syllable one letter is enough."], ["de katen", "de katten", "A short vowel keeps its syllable closed."]],
    related: [["Plural nouns (-en and -s)", "<b class='lv'>A1</b> Mastered"], ["The present tense", "<b class='lv'>A1</b> Mastered"], ["Adjective endings (the -e rule)", "<b class='lv'>A2</b> 55% right"], ["Comparing (groter, grootst)", "<b class='lv'>A2</b> Not practiced yet", "gt-ready"]],
    sources: ["Woordenlijst Leidraad", "Donaldson 2008 (2nd ed.) §7.2.2.1 pp. 47–48", "Donaldson 2008 (2nd ed.) §9.1.3 pp. 109–110", "Shetter &amp; Ham 2007 (9th ed.) §2.1–2.2 pp. 15–20"], prev: "", next: "Subject pronouns (ik, jij, je, u…)" },
};
export function grammarTopic() {
  return topicPage(TOPICS.dehet, btn("Practice", "primary", 'data-go="l-dehet" data-dir="lesson"'));
}

/* ---------- Courses ---------- */
const beta = `<span class="beta-tag">BETA</span>`;

const sel = (v) => `<span class="field field--val tw-sel" style="width:auto"><span>${v}</span>${icon("chevron-down", 16)}</span>`;
// A fold drawn open, so the mock shows what it holds.
const openFold = (t, meta, body) => `<button type="button" class="fold" data-fold aria-expanded="true">${icon("chevron-right", 16)}${t}${meta ? ` <span class="meta">${meta}</span>` : ""}</button><div class="folded" data-open><div>${body}</div></div>`;
// A typed field: a real input, so a password manager fills it and
// paste works. ac is its autocomplete; hint is its line, tied with aria-describedby.
let nIn = 0;
// "Show the passphrase" (shipped): a checkbox under a passphrase field.
const showPass = (on = false) => `<label class="ck-tick st-show"><input type="checkbox" class="ck-box"${on ? " checked" : ""}><span>Show the passphrase</span></label>`;
// A passphrase form: a <form> with the sync place as a hidden username, so a password manager files
// the passphrase under the server and not under every site.
const passForm = (body) => `<form class="form st-form" onsubmit="return false"><input type="text" autocomplete="username" value="sync.example.nl" hidden>${body}</form>`;
const inp = (label, { type = "text", val = "", ac = "off", hint = "", ph = "" } = {}) => {
  const id = `st-in${++nIn}`;
  return `<label class="lbl" for="${id}">${label}</label><input class="field field--val st-in" id="${id}" type="${type}" autocomplete="${ac}" spellcheck="false"${val ? ` value="${val}"` : ""}${ph ? ` placeholder="${ph}"` : ""}${hint ? ` aria-describedby="${id}h"` : ""}>${hint ? `<p class="meta st-hint" id="${id}h">${hint}</p>` : ""}`;
};
// Your devices (V6, C4's order). The sample learner syncs with a Vuurtoren server (sync.example.nl).
// state: "on" (in sync), "away" (a second learner whose phone syncs through its computer, and the
// computer cannot be reached: N15, Scan the code again as shipped), "new" (sync not set up).
// adds "server" (the server cannot be reached, ST-17), "stopped" (the server logged this phone out,
// ST-18: said in the page's own words, never the tab pages' line), "locked" (the passphrase asked,
// ST-19), "adv" (in sync, Advanced open, ST-24) and "desk" (the computer's page, ST-26).
export function settingsDevices(state = "on") {
  const back = { back: ["Settings", "settings"] };
  // A phone pairs first, then chooses Join or Start (the app's order, NotSyncing then SetUp): "new"
  // offers Connect with a pairing code, "paired" the two choices with the server it connected to.
  if (state === "new" || state === "paired") return page(head("Your devices", { ...back, line: "Sync keeps the same words, texts and progress on your phone and your computer." }), `${state === "paired" ? `<div class="set" style="padding-top:0"><div class="set-r"><b>Your Vuurtoren server</b></div><p class="meta">This device is connected to sync.example.nl.</p></div><div class="rows" style="border-top:0">${row("Start syncing from this device", "Start with the data on this device. You choose a passphrase and get a recovery key.", { end: chev, to: "settings-start" })}${row("Join your synced data", "Get the data you synced before. You need its passphrase or recovery key.", { end: chev, to: "settings-join" })}</div>` : `<div class="rows" style="border-top:0">${row("Connect with a pairing code", "Scan the QR code on your computer or on your server's page.", { end: chev, to: "settings-pair" })}</div>`}<p class="meta" style="margin-top:12px">Sync is encrypted with your passphrase. The server cannot read it.</p><div style="margin-top:8px">${fold("Advanced", "WebDAV, a folder on this computer")}</div>`);
  const desk = state === "desk";
  const away = state === "away" || state === "server";
  const stopped = state === "stopped", locked = state === "locked";
  const off = away || stopped || locked;
  // Rows that need the other side wait while it cannot be reached (the line at the top says why).
  // Locked keeps them usable, as shipped; stopped hides them, since Stop syncing is the next step.
  const dis = away ? ' aria-disabled="true"' : "";
  const stateLine = away ? "Not reachable since 10:42" : stopped ? "Sync is stopped" : locked ? "Sync is locked" : "In sync, 2 minutes ago";
  const note = state === "away" ? notice("Your computer cannot be reached right now. What you read and practice is saved on this phone and syncs when your computer is back.")
    : state === "server" ? notice("Your server cannot be reached right now. What you read and practice is saved on this phone and syncs when your server is back.") : "";
  const last = off ? "Last synced at 10:42" : "Synced 2 minutes ago";
  const otherName = desk ? "Pixel 8" : "Laptop";
  const other = `<div class="row dev-row"><span class="row-t"><b>${otherName}</b><span>${last}</span></span></div>`;
  const meta = stopped ? "Pixel 8. Your server logged this phone out at 10:42. What you read and practice is saved on this phone. To sync again, press Stop syncing, then connect this phone again with a new pairing code from your server's page."
    : locked ? "Pixel 8. Enter your passphrase to sync on this phone again."
    : state === "away" ? "Pixel 8. If this phone doesn't sync at home, scan your computer's QR code again."
    : `${desk ? "Laptop" : "Pixel 8"}. Sync is encrypted with your passphrase. The server cannot read it.`;
  const act = locked ? `${passForm(`${inp("Enter passphrase", { type: "password", ac: "current-password", hint: "You can also enter your recovery key." })}${showPass()}`)}<div>${btn("Unlock sync", "primary", 'aria-disabled="true"')}</div>`
    : stopped ? `<div style="margin-top:6px">${btn("Stop syncing…", "primary", 'data-go="settings-devices-new" data-dir="push"')}</div>`
    : state === "away" ? `<div style="margin-top:6px">${btn("Scan the code again", "secondary", "")}</div>` : "";
  const connect = desk
    ? `${row("Connect a phone", "Your phone gets your words and texts from this computer when both are on the same Wi-Fi.", { end: chev, a: dis })}${row("Username and password", "For a server you run yourself.", { end: chev, a: dis })}${row("A folder on this computer", "For Syncthing or a shared folder.", { end: chev, a: dis })}`
    : `${row("Scan the QR code", "On your computer, open Settings → Your devices → Connect a phone and press Show the QR code. Then press Scan the QR code here.", { end: chev, a: dis })}${row("Type the pairing code", "It works once, for 10 minutes.", { end: chev, a: dis })}${row("Username and password", "For a server you run yourself.", { end: chev, a: dis })}<div class="only-desk">${row("A folder on this computer", "For Syncthing or a shared folder.", { end: chev, a: dis })}</div>`;
  // Advanced: the language server's address and Server status (three of its rows; the
  // address, data updates, analysis version, sentence structure and Anki stay in the app's report).
  // "Analyze texts on your server" shows on a computer only (the desktop app, as Settings.tsx's
  // AdvancedSettings at origin/main); its line says it applies when you sync with a Vuurtoren server.
  const st = (l, v, ok = true) => `<div class="st-stat"><span class="status-dot${ok ? "" : " status-dot--off"}"></span><b>${l}</b><span class="meta">${v}</span></div>`;
  const advBody = `<div class="form st-form">${inp("Language server address", { val: desk ? "http://127.0.0.1:8000" : "https://sync.example.nl", hint: "The server that reads Dutch grammar and looks up words. Change it only if you run your own." })}</div><div class="only-desk">${set("Analyze texts on your server", sw(true), "This works only when you sync with a Vuurtoren server. If the server can't be reached, this computer analyzes the texts.")}</div><h3 class="st-h3">Server status</h3><div class="st-stats">${st("Vuurtoren", "0.5.0, beta")}${st("Your data", desk ? "On this computer, 52 MB" : "On this phone, 38 MB")}${st("Texts are analyzed", desk ? "At sync.example.nl, or on this computer when the server can't be reached" : "At sync.example.nl, version 0.5.0")}</div>`;
  const adv = state === "adv" || desk ? openFold("Advanced", "Language server address, server status", advBody) : fold("Advanced", "Language server address, server status");
  return page(head("Your devices", back), `${note}<section class="sec" style="margin-top:0"><div class="sec-h"><h2 class="k-section-title">${desk ? "This computer" : "This phone"}</h2></div><div class="set" style="padding-top:0"><div class="set-r"><span style="display:flex;align-items:center;gap:10px"><span class="status-dot${off ? " status-dot--off" : ""}"></span><b>${stateLine}</b></span>${off ? "" : link("Sync now", "", true).replace(" " + arrow, "")}</div><p class="meta">${meta}</p>${act}</div></section>
  ${sec("Your other devices", `<div class="rows">${other}</div>`)}
  ${stopped ? "" : `<div class="rows" style="margin-top:24px">${row("Passphrase and recovery key", "Change your passphrase or make a new recovery key.", { end: chev, to: away ? "" : "settings-secrets", a: dis })}</div>
  ${sec("Connect another device", `<div class="rows">${connect}</div>`)}`}
  <div style="margin-top:16px">${adv}</div>
  ${stopped ? "" : `<p style="margin-top:16px !important"><a class="k-link k-link--sm k-link--danger">Stop syncing</a></p>`}`);
}
// Connect with a pairing code: the step before Start and Join, as shipped (ConnectServer).
// next: the page Connect opens (Join, or Start syncing from this device).
// back: the first visit opens it too, before Join, and goes back there.
export function settingsPair(next = "settings-devices-paired", back = ["Your devices", "settings-devices-new"]) {
  return page(head("Connect with a pairing code", { back, line: "Scan the QR code on your computer (Settings → Your devices → Connect a phone) or on your server's page (open its address in a browser)." }), `<div class="form st-form" style="margin-top:0">${inp("This device's name", { val: "Pixel 8", hint: "Your other devices show this name." })}</div>${btn("Scan the code", "primary", `data-go="${next}" data-dir="push"`)}<div style="margin-top:16px">${openFold("Connect manually", "", `<form class="form st-form" onsubmit="return false">${inp("Link or server address", { val: "https://sync.example.nl" })}<div class="st-with">${tabs(["A pairing code", "Username and password"], 0).replace('role="tablist"', 'role="radiogroup" aria-label="Connect with"').replace(/role="tab" aria-selected="(true|false)"/g, 'role="radio" aria-checked="$1"')}</div>${inp("Pairing code", { val: "K7QMX-3RTHB", hint: "Type the pairing code shown with the QR code. It works once, for 10 minutes." })}</form>${btn("Connect", "secondary", `data-go="${next}" data-dir="push"`)}`)}</div>`);
}
// Send feedback: the picture of the screen can be left out.
export const feedbackSheet = (under, out = false) => under + sheet(`<button type="button" class="grab grab--b" data-close aria-label="Close"></button>@@T<button type="button" class="fb-close" data-close aria-label="Close">${icon("x", 18)}</button><p class="meta" style="margin:4px 0 12px !important">Write what happened, or record it. Your message and a picture of this screen go to Pavlo.</p>${field("What happened?", { tall: true })}<div class="form fb-name">${field("", { label: "Your name (optional)" })}</div><div class="fb-shot">${out ? `<span class="meta">The screen is left out.</span><a class="k-link k-link--sm">Add the screen</a>` : `<span class="fb-thumb" role="img" aria-label="A picture of this screen"></span><a class="k-link k-link--sm">Leave the screen out</a>`}</div>${out ? "" : `<a class="fb-draw">Draw on it</a>`}<p class="fb-facts"><span>0.5.0</span><span>Android 15, Pixel 8</span><span>Today</span></p><div class="ld-acts" style="margin:14px 0 0"><a class="k-btn k-btn--secondary k-btn--lg">${icon("mic", 18)}Record</a><a class="k-btn k-btn--primary k-btn--lg" data-go="settings" data-dir="unsheet">Send</a></div>`, "", { title: "Send feedback" });

/* ---------- The first visit: one question per screen ---------- */
// the mark and BETA open every step, as Welcome.tsx at origin/main,
// and every step after the first has the shipped round Back at the left of the step bar.
const ob = (step, q, line, body, back = "") => `<div class="ob"><div class="ob-brand">${lighthouse({ lit: true, w: 14 })}<span>Vuurtoren</span>${beta}</div><div class="ob-top">${back ? `<a class="ob-back" data-go="${back}" data-dir="back" aria-label="Back">${icon("chevron-left", 18)}</a>` : ""}<div class="ob-bar"><i style="--f:${step / 5}"></i></div></div><div class="ob-body"><h1 class="page-title">${q}</h1>${line ? `<p class="ph-line" style="font-size:16px">${line}</p>` : ""}${body}</div></div>`;
// The first visit: what the app is, then Anki, the phone's Connect step, the level, and the
// words question that follows the level (A1 the common A1 words, A2 the common A2 words, B1 none).
export const first = {
  // desk: the computer's first visit: the words stay on this computer, and Yes goes to the decks.
  anki: (desk = false) => ob(1, "Do you use Anki?", `Vuurtoren helps you read Dutch and keep the words you meet. It is free, and your words stay on this ${desk ? "computer" : "phone"}.`, `<div class="ld-acts"><a class="k-btn k-btn--secondary k-btn--lg" data-go="${desk ? "first-choice" : "first-connect-anki"}" data-dir="push">Yes</a><a class="k-btn k-btn--secondary k-btn--lg" data-go="${desk ? "first-level" : "first-connect"}" data-dir="push">No</a></div><p class="meta" style="margin-top:12px">Anki is a flashcard app. Vuurtoren works with it or on its own.</p><p style="margin-top:28px !important">${link("I already use Vuurtoren on another device", `data-go="first-pair" data-dir="push"`, true)}</p>`),
  // A computer connects to the server before it joins,
  // with Settings' Connect with a pairing code as shipped for a device that cannot scan
  // (ConnectServer: the name, the server's page line, the manual form open). Connect opens Join.
  pair: () => ob(1, "Connect with a pairing code", "Open your server's address in a browser, press Show the QR code and Copy the link, then paste it under Link or server address.", `<form class="form st-form" style="margin-top:20px" onsubmit="return false">${inp("This device's name", { val: "Laptop", hint: "Your other devices show this name." })}${inp("Link or server address", { val: "https://sync.example.nl" })}<div class="st-with">${tabs(["A pairing code", "Username and password"], 0).replace('role="tablist"', 'role="radiogroup" aria-label="Connect with"').replace(/role="tab" aria-selected="(true|false)"/g, 'role="radio" aria-checked="$1"')}</div>${inp("Pairing code", { val: "K7QMX-3RTHB", hint: "Type the pairing code shown with the QR code. It works once, for 10 minutes." })}</form><div class="ld-acts" data-one style="margin-top:20px"><a class="k-btn k-btn--primary k-btn--lg" data-go="first-join" data-dir="push">Connect</a></div>`, "first-anki"),
  // A second device joins the synced data from inside the first visit; Back returns to the first question.
  // the same step as Settings → Your devices → Join, after the
  // device has connected to the server, so its line and its button are ST-15's.
  join: () => ob(1, "Join your synced data", "Enter the passphrase you chose on your other device.", `<div class="set" style="padding-top:20px"><div class="set-r"><b>Your Vuurtoren server</b></div><p class="meta">This device is connected to sync.example.nl.</p></div>${passForm(`${inp("Passphrase or recovery key", { type: "password", ac: "current-password", val: "lighthouse-on-texel" })}${showPass()}`)}<div class="ld-acts" data-one style="margin-top:20px"><a class="k-btn k-btn--primary k-btn--lg" data-go="today" data-dir="push">Join and sync</a></div>`, "first-pair"),
  // Yes to Anki on a computer asks which decks hold the Dutch words, as Welcome's
  // decks step at origin/main (DeckChecklist and Start fresh), with the question as its title.
  decks: () => ob(2, "Which decks hold your Dutch words?", "Suggested decks are ticked.", `<div class="ob-decks">${[["Nederlands::Woorden", "Suggested", true], ["Nederlands::De Opmaat", "Suggested", true], ["Español", "", false]].map(([d, l, on]) => `<label class="ck-tick"><input type="checkbox" class="ck-box"${on ? " checked" : ""}><span><span>${d}</span>${l ? `<span class="meta">${l}</span>` : ""}</span></label>`).join("")}<label class="ck-tick ob-fresh"><input type="checkbox" class="ck-box"><span><span>Start fresh</span><span class="meta">Vuurtoren creates Vuurtoren::Nederlands and fills it with the words you add while reading.</span></span></label></div><div class="ld-acts" data-one style="margin-top:22px"><a class="k-btn k-btn--primary k-btn--lg" data-go="first-level" data-dir="push">Continue</a></div>`, "first-ankic"),
  // on a computer, Yes asks who schedules the reviews, then connects Anki,
  // then the decks (Welcome.tsx: choice, anki, decks). Their strings are shipped.
  choice: (n = uid("ob-mv")) => ob(2, "Your Anki cards", "", `<div class="ob-decks" role="radiogroup" aria-label="Who schedules your reviews"><label class="ck-tick"><input type="radio" name="${n}" class="ck-box" checked><span><span>Move them into Vuurtoren</span><span class="meta">Your decks and their review history are copied once. Anki stays as it is.</span></span></label><label class="ck-tick"><input type="radio" name="${n}" class="ck-box"><span><span>Keep using Anki</span><span class="meta">You review in Anki, so Vuurtoren has no daily lessons and no words goal. Keep Anki open to send it new words.</span></span></label></div><div class="ld-acts" data-one style="margin-top:22px"><a class="k-btn k-btn--primary k-btn--lg" data-go="first-ankic" data-dir="push">Continue</a></div>`, "first-anki"),
  ankic: () => ob(2, "Connect Anki", "Vuurtoren reads your decks through AnkiConnect while Anki is open.", `<p style="margin-top:18px !important">Anki is running, but this site is not allowed yet.</p><div class="ld-acts" style="margin-top:18px"><a class="k-btn k-btn--secondary k-btn--lg">Check again</a><a class="k-btn k-btn--primary k-btn--lg" data-go="first-decks" data-dir="push">Allow Vuurtoren in Anki</a></div>`, "first-choice"),
  // A phone brings Anki cards in as a deck file (Welcome.tsx, the apkg step): AnkiConnect needs
  // Anki on a computer. It follows Connect your phone, as the app's order has it.
  apkg: () => ob(3, "Your Anki cards", "In Anki, choose File → Export → Anki Deck Package (.apkg), with scheduling information, and choose that file here.", `<div style="margin-top:20px"><a class="k-btn k-btn--secondary">${icon("file", 16)}Choose a file</a></div><p class="meta" style="margin-top:12px">You can also import it later. Open Settings → Cards and new words and press Import a deck file.</p><div class="ld-acts" data-one style="margin-top:22px"><a class="k-btn k-btn--primary k-btn--lg" data-go="first-level" data-dir="push">Continue</a></div>`, "first-connect-anki"),
  // next: where Not now goes (the deck file step after Yes to Anki, the level after No).
  connect: (next = "first-level") => ob(2, "Connect your phone", "Your phone needs a computer or a server to read new texts.", `<div class="rows" style="margin-top:16px">${row("Connect your computer", "With a pairing code from your computer.", { end: chev })}${row("Use your own server", "With a username and password.", { end: chev })}</div><div class="ld-acts" style="margin-top:20px"><a class="k-btn k-btn--secondary k-btn--lg" data-go="${next}" data-dir="push">Not now</a></div>`, "first-anki"),
  // anki: the words stay in Anki (Keep using Anki), so there is no 20-word check, no minutes and no
  // common words.
  level: (anki = false) => ob(3, "How much Dutch do you know?", "", `<div class="choices" style="margin-top:20px">${[["I am starting", "A1", "first-minutes"], ["I can read short texts", "A2", "first-minutes-a2"], ["I can follow the news", "B1", "first-minutes-b1"]].map(([a, b, to]) => `<button type="button" class="choice" data-go="${anki ? "first-ready-anki" : to}" data-dir="push">${a}<span class="meta" style="margin-left:auto">${b}</span></button>`).join("")}</div>${anki ? "" : `<p style="margin-top:14px !important">${link("Check my level with 20 words", 'data-go="words-stack" data-dir="push"', true)}</p>`}`, anki ? "first-decks" : "first-connect"),
  // Minutes a day: asked once, after the level. start: zero, A2 or B1.
  minutes: (start = "zero") => ob(4, "How many minutes a day do you want to study at most?", "", `${slider2(start, true)}<div class="ld-acts" data-one style="margin:0"><a class="k-btn k-btn--primary k-btn--lg" data-go="${start === "A2" ? "first-words-a2" : start === "B1" ? "first-ready" : "first-words"}" data-dir="push">Next</a></div><p class="meta" style="margin-top:14px">You can change this later in Settings → Cards and new words.</p>`, "first-level"),
  words: () => ob(4.5, "Start with the most common A1 words?", "You get 10 new ones on the first day.", `<div class="ld-acts"><a class="k-btn k-btn--secondary k-btn--lg" data-go="first-ready" data-dir="push">Yes</a><a class="k-btn k-btn--secondary k-btn--lg" data-go="first-ready" data-dir="push">Not now</a></div>`, "first-minutes"),
  wordsA2: () => ob(4.5, "Start with the most common A2 words?", "You get 10 new ones on the first day.", `<div class="ld-acts"><a class="k-btn k-btn--secondary k-btn--lg" data-go="first-ready" data-dir="push">Yes</a><a class="k-btn k-btn--secondary k-btn--lg" data-go="first-ready" data-dir="push">Not now</a></div>`, "first-minutes-a2"),
  ready: (anki = false) => ob(5, "You are ready", anki ? "Today has your first story." : "Today has your first lesson and your first story.", `<div style="margin-top:24px">${btn("Open Today", "primary k-btn--lg", `data-set="${anki ? "anki" : "first"}:0"`)}</div><p style="margin-top:18px !important">${link("Add my own text", 'data-go="add-paste" data-dir="push"', true)}</p>`, anki ? "first-level-anki" : "first-level"),
};

/* ---------- The shell ---------- */
const TABS = [["today", "Today", "lighthouse"], ["library", "Library", "book-open"], ["words", "Words", "languages"], ["practice", "Practice", "dumbbell"], ["more", "More", "ellipsis"]];
// Each tab is a link, the current one with aria-current="page"; More is a button that says whether
// its sheet is open. The dot says its fact in words.
export const tabbar = (active, badge = true) => `<nav class="tabbar" aria-label="Main">${TABS.map(([k, l, ic]) => {
  const inner = `${icon(ic, 24)}<span class="nav-l">${l}</span>${k === "today" ? `<span class="nav-badge"${badge ? "" : " hidden"}><span class="sr">, lessons waiting</span></span>` : ""}`;
  return k === "more"
    ? `<button type="button" class="nav-link" data-tab="more" aria-expanded="false"${k === active ? " data-active" : ""}>${inner}</button>`
    : `<a href="#${k}" class="nav-link" data-tab="${k}"${k === active ? ' data-active aria-current="page"' : ""}>${inner}</a>`;
}).join("")}</nav>`;
const mrow = (ic, t, to, tag = "") => `<a class="row" data-go="${to}" data-dir="push" style="min-height:52px"><span class="row-ic">${icon(ic, 18)}</span><span class="row-t"><b>${t}${tag}</b></span></a>`;
export const moreSheet = () => `<div class="scrim" data-scrim></div><div class="more" role="dialog" aria-label="More" inert><div class="rows">${mrow("book-text", "Grammar", "grammar")}${mrow("clipboard-check", "Exam", "exam")}${mrow("graduation-cap", "Courses", "courses", beta)}${mrow("messages-square", "Talk", "talk")}${mrow("settings", "Settings", "settings")}</div></div>`;
// A still phone for the before and after rows.
export function still(html, { tab = "today", bare = false, more = false, badge = true, id = "", tall = false, end = false } = {}) {
  return `<div class="app app--phone${tall ? " app--tall" : ""}" inert${bare ? " data-bare" : ""}${more ? " data-more" : ""}${end ? " data-end" : ""}${id ? ` data-still="${id}"` : ""}><section class="view" data-on>${html}</section>${moreSheet()}${tabbar(more ? "more" : tab, badge)}</div>`;
}
// A computer frame: no top row. The sidebar's foot has one line with the sync state, then Collapse
// and Ctrl K. w and h: the window; icons: the 56 px sidebar of icons (700 to 1199 px).
// side: the labelled sidebar resized (180 to 360 px); rz draws its edge while it is dragged.
export function desk(active, html, { badge = "40", bare = false, mode = "", w = 1440, h = 900, icons = false, sync = "Synced 2 minutes ago", side: sideW = 0, rz = false, coarse = false, over = false, tip = "" } = {}) {
  // Computer: coarse draws a touch screen's 44 px icon column; over
  // opens the labelled sidebar over the page under 1200 px; tip draws one icon with keyboard
  // focus and its name as a tooltip. Ctrl K is the command menu, named so.
  const bar = (ic, overlay = false) => {
    const S = (k, l, ic2, extra = "", nm = l) => `<span class="side-link"${k === active ? " data-active" : ""}${ic && k === tip ? " data-focus" : ""}${ic ? ` title="${nm}"` : ""}>${icon(ic2, 18)}<span class="side-l">${l}</span>${extra}${ic && k === tip ? `<span class="side-tip" role="tooltip">${nm}</span>` : ""}</span>`;
    // Today's count is hidden while Today is open: the lesson card says it.
    const bdg = badge && active !== "today" ? `<span class="side-badge"><span aria-hidden="true">${badge}</span><span class="sr">${badge} left today</span></span>` : "";
    const syncEl = ic
      ? `<span class="side-sync side-sync--ic" title="${sync}">${icon(sync.startsWith("Not") ? "refresh-cw-off" : "refresh-cw", 16)}<span class="sr">${sync}</span></span>`
      : `<span class="side-sync">${sync}</span>`;
    // In a low window the links scroll, and Settings and the foot stay (SidebarNav.tsx): the last links are out of sight.
    const exp = ic ? "Expand the sidebar" : "Collapse the sidebar";
    return `<aside class="sidebar${overlay ? " sidebar--over" : ""}"${overlay ? ' aria-label="Sidebar"' : ""}><span class="sidebar-brand">${LOGO}<span class="side-l"><span class="beta-tag">BETA</span></span></span>
  ${S("today", "Today", "lighthouse", bdg)}${S("library", "Library", "book-open")}${S("words", "Words", "languages")}${S("practice", "Practice", "dumbbell")}${S("progress", "Progress", "trending-up")}
  <span class="side-div"></span>${S("grammar", "Grammar", "book-text")}${S("exam", "Exam", "clipboard-check")}${S("courses", "Courses", "graduation-cap", ic ? "" : beta, "Courses (beta)")}${ic && h < 620 ? "" : S("talk", "Talk", "messages-square")}
  <span class="side-sp"></span>${ic && h < 640 ? "" : S("support", "Support", "heart")}${ic && h < 700 ? "" : S("feedback", "Send feedback", "message-square-warning")}${S("settings", "Settings", "settings")}
  ${syncEl}<span class="side-foot"><span title="${exp}" aria-label="${exp}"${ic && over ? ' aria-expanded="true"' : ""}>${icon(ic ? "panel-left-open" : "panel-left", 16)}</span>${ic ? `<span title="Command menu (Ctrl K)" aria-label="Command menu (Ctrl K)">${icon("search", 16)}</span>` : '<span title="Command menu (Ctrl K)" aria-label="Command menu (Ctrl K)">Ctrl K</span>'}<span class="side-th" title="Theme: system">${icon("monitor", 16)}</span></span>${ic || overlay ? "" : `<span class="side-rz" role="separator" aria-orientation="vertical" aria-label="Sidebar width" aria-valuemin="180" aria-valuemax="360" aria-valuenow="${sideW || 232}" tabindex="0"${rz ? " data-drag" : ""}></span>`}</aside>`;
  };
  const overEl = over ? `<div class="side-scrim"></div>${bar(false, true)}` : "";
  return `<div class="app app--desk${bare ? " app--bare" : ""}"${icons ? " data-icons" : ""}${coarse ? " data-coarse" : ""}${h < 600 ? " data-short" : ""}${mode ? ` data-mode="${mode}"` : ""} style="--win-w:${w}px;--win-h:${h}px${sideW ? `;--side-w:${sideW}px` : ""}" inert>${bare ? "" : bar(icons)}<div class="main"><section class="view">${html}</section></div>${overEl}</div>`;
}
