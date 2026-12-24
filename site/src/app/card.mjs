// The word card, B redo after its fix round (canvas "Word card redesign", rows "B redo"; notes in
// .plan/notes/redesign/word-card-1.md, "B redo" and "Fix round 1"; element 8 in 3-elements.md).
// Three tabs, Word, Sentence and Your card. The peek is the top of the Word tab with no tabs, and
// one footer holds the state and every action, pinned in the peek and on all three tabs.
// Content, layout, type and states follow the canvas boards; the look uses the mock's tokens.
// One sheet holds both heights. data-snap is closed, peek or full; data-tab is word, sentence or
// card; data-st is the word's state (new, added, learning, known).
// Nine text styles: Literata 30/600 (the word), Literata 17 (Dutch you read), Literata 15 italic
// (Dutch you look up), Inter 17 (a meaning), Inter 15 (body), Inter 15/600 (buttons, the active
// tab), Inter 13 (meta), Inter 13/600 (links, the state word), Instrument Sans 17/600 (titles).
import { icon } from "./screens.mjs";

const ci = (w) => `<span class="wc-ci" lang="nl">${w}</span>`;
const wl = (w) => `<a class="wc-ci wc-wl h" lang="nl">${w}</a>`;
const sw = (w) => `<span class="wc-sw">${w}</span>`;
const btn = (l, act, k = "") => `<button type="button" class="wc-btn${k ? " wc-btn--" + k : ""}"${act ? ` data-wc-act="${act}"` : ""}>${l}</button>`;
const run = (words, more = 0) => words.map((w, i) => `<span class="wc-run">${wl(w)}${i < words.length - 1 ? `<span class="wc-dot">,</span>` : more ? ` <button type="button" class="wc-m h wc-plus">+${more}</button>` : ""}</span>`).join(" ");
const gl = (note, topic) => `<div class="wc-gl"><p>${note}</p><p class="wc-gla"><a class="wc-lk h" data-go="grammar-topic" data-dir="push">${topic}</a><button type="button" class="wc-m h wc-hl">${icon("highlighter", 14)}Show in the text</button></p></div>`;
const sec = (title, body, right = "") => `<section class="wc-sec"><div class="wc-sh"><h3>${title}</h3>${right}</div>${body}</section>`;
const ladder = (steps, next) => `<p class="wc-lad">${steps.map(([n, on]) => `<span${on ? " data-on" : ""}>${n}</span>`).join(" ")}</p><p class="wc-m" style="margin-top:2px">${next}</p>`;
const reviews = (rows) => `<ul class="wc-rev">${rows.map(([d, a, i]) => `<li><span>${d}</span><span${a === "Again" ? ' data-again' : ""}>${a}</span><span class="wc-m">${i}</span></li>`).join("")}</ul>`;
// Learn quotes the meaning up to its first comma or semicolon, at most 24 characters, then an
// ellipsis; the full meaning is in its accessible name (3-elements.md element 1, long words).
export const quote = (m) => { let q = m.split(/[,;]/)[0].trim(); if (q.length > 24) q = q.slice(0, 24).replace(/\s+\S*$/, "") + "…"; return q; };
// A Dutch word of more than 16 letters (the article left out) takes the smaller size.
export const isLong = (w) => (w.replace(/^(de|het|een) /, "").match(/\p{L}/gu) || []).length > 16;
// The topic's name holds two Dutch words (1.15).
const DEHET = `${ci("De")} and ${ci("het")}`;
// The forms table's pronouns are Dutch; "past" and "plural" are not (1.15).
const PRON = /^(ik|jij|u|hij|zij|het|wij|jullie|ze)(, (ik|jij|u|hij|zij|het|wij|jullie|ze))*$/;
const LEARN = (C) => `${btn(`Learn “${quote(C.meaning)}”`, "learn", "p").replace("<button ", `<button aria-label="Learn “${C.meaning}”" `)}${btn("I know it", "know", "fit")}`;

export const CARDS = {
  wonen: {
    lemma: "wonen", meaning: "to live",
    form: `${ci("woont")} (present, ${ci("ze")}), verb`, here: "to live, to reside",
    s: "Ze <u>woont</u> in Utrecht, een mooie stad met veel grachten.", en: "She lives in Utrecht, a beautiful city with many canals.",
    meta: `/ˈʋoːnə(n)/, with ${ci("hebben")}, very common, about A1`,
    senses: [
      { g: "to live, to reside", same: "verblijven", ex: ["Ik woon al tien jaar in Utrecht.", "I have lived in Utrecht for ten years."] },
      { g: "to stay, to dwell (somewhere)", ex: ["Hij woonde bij zijn oom.", "He stayed with his uncle."], learn: "to stay" },
    ],
    forms: [["ik", "woon", "present, ik"], ["hij, zij, het", "woont", "present, hij/zij/het", 1], ["past", "woonde", "past, ik/hij/zij", 0, 1], ["perfect", "heeft gewoond", "perfect"]],
    formsAll: [["ik", "woon", "present, ik"], ["jij, u", "woont", "present, jij/u"], ["hij, zij, het", "woont", "present, hij/zij/het", 1], ["wij, jullie, zij", "wonen", "present, plural"], ["past", "woonde", "past, ik/hij/zij"], ["past, plural", "woonden", "past, plural"], ["perfect", "heeft gewoond", "perfect"], ["imperative", "woon", "imperative"]],
    related: [["Family", ["bewonen", "inwonen", "woning", "bewoner", "woonkamer", "samenwonen"], 5], ["Related", ["huis", "adres"]]],
    grammar: [[`${ci("woont")} → ${ci("wonen")}: the stem + -t after ${ci("ze")}.`, "The present tense"], [`Main clause: the subject (${ci("Ze")}) first, then the verb in second place.`, "The verb in second place (V2)"]],
    pairs: ['Ze <span class="wc-pw">woont</span> in Utrecht, een mooie stad met veel grachten.', 'She <span class="wc-pw">lives</span> in Utrecht, a beautiful city with many canals.'],
    parts: [["Ze", "first"], ["woont", "verb", 1], ["in Utrecht, een mooie stad met veel grachten", "middle"]],
    sgrammar: [[`${ci("mooie")} before ${ci("stad")}: -e with a ${ci("de")}-word.`, "Adjective endings (the -e rule)"], [`${ci("grachten")} is the plural of ${ci("gracht")} (-en).`, "Plural nouns (-en and -s)"]],
    sfreq: [[`${ci("Ze")} is the subject: she.`, "Personal pronouns"], [`${ci("woont")}: the stem ${ci("woon")} + -t after ${ci("ze")}.`, "The present tense"]],
    explained: `<section class="wc-sec" data-explained hidden><h3>The word order</h3>
<p style="margin-top:8px">${ci("Ze woont in Utrecht")} is a main clause. The subject ${ci("Ze")} comes first and the verb ${ci("woont")} second.</p>
<p style="margin-top:8px">The rest, ${ci("een mooie stad met veel grachten")}, says more about Utrecht.</p>
<p style="margin-top:16px;font-weight:600">Why is it ${ci("woont")} and not ${ci("wonen")}?</p>
<p style="margin-top:4px">After ${ci("ze")} (she) the verb takes the stem and -t: ${ci("woon")} + t.</p>
<div class="wc-ask"><label><span class="wc-sr">Ask about this sentence</span><input type="text" placeholder="Ask about this sentence"></label><button type="button" class="wc-btn wc-btn--fit">Ask</button></div></section>`,
    card: {
      new: `<p class="wc-one">Your recall and reviews show here once you learn ${ci("wonen")}.</p>`,
      added: `<p class="wc-one">In your decks: Core 2k</p>`,
      learning: `<p class="wc-one">Remembered 72% of the time, in your decks: Core 2k</p>${sec("In practice", ladder([["Understand", 1], ["Build", 1], ["Write", 0]], "Next you write it yourself."))}${sec("Your reviews", reviews([["12 Dec", "Good", "6 days"], ["8 Dec", "Hard", "3 days"], ["7 Dec", "Again", "10 min"]]))}`,
      known: `<p class="wc-one">You marked ${ci("wonen")} as known. Press Learn it again to practice it again.</p>`,
    },
    deck: "Core 2k",
    foot: { new: "Not in your words", added: `${sw("Added")}, new card`, learning: `${sw("Learning")}<span class="only-nat">, due in 6 days</span>`, known: `${sw("Known")}, marked just now` },
  },
  afspraak: {
    art: "de", lemma: "afspraak", meaning: "appointment",
    form: "noun", here: "appointment",
    s: "Ik heb morgen een <u>afspraak</u> bij de dokter.", en: "I have an appointment at the doctor's tomorrow.",
    meta: "/ˈɑf.spraːk/, common, about A2",
    senses: [
      { g: "appointment", ex: ["Ik heb om drie uur een afspraak bij de tandarts.", "I have an appointment at the dentist at three."] },
      { g: "agreement, arrangement", same: "overeenkomst", ex: ["Dat was niet de afspraak.", "That was not the agreement."], learn: "agreement" },
      { g: "date (with someone)" },
    ],
    forms: [["plural", "afspraken", "plural"], ["small", "afspraakje", "small"]], formsAll: null,
    related: [["Base verb", ["afspreken"]], ["Related", ["vergadering", "gesprek"]]],
    grammar: [[`${ci("de afspraak")}: a ${ci("de")}-word. The plural is ${ci("afspraken")}.`, DEHET]],
    pairs: ['Ik heb morgen een <span class="wc-pw">afspraak</span> bij de dokter.', 'I have an <span class="wc-pw">appointment</span> at the doctor\'s tomorrow.'],
    parts: [["Ik", "first"], ["heb", "verb"], ["morgen een afspraak bij de dokter", "middle", 1]],
    sgrammar: [[`${ci("een afspraak")}: ${ci("afspraak")} is a ${ci("de")}-word.`, DEHET]],
    explained: "",
    card: {
      learning: `<p class="wc-one">Remembered 82% of the time, in your decks: Reading</p>${sec("In practice", ladder([["Understand", 1], ["Build", 1], ["Write", 0]], "Next you write it yourself."))}${sec("Your reviews", reviews([["13 Dec", "Good", "5 days"], ["8 Dec", "Hard", "2 days"], ["6 Dec", "Again", "10 min"]]))}`,
      known: `<p class="wc-one">You marked ${ci("afspraak")} as known. Press Learn it again to practice it again.</p>`,
    },
    deck: "Reading",
    foot: { learning: `${sw("Learning")}<span class="only-nat">, due in 2 days</span>`, known: `${sw("Known")}, marked just now` },
  },
  // Stage C, the reader: the word tapped in De koe op de toren on a computer (RD-51, RD-53 to RD-55).
  kroeg: {
    art: "de", lemma: "kroeg", meaning: "pub",
    form: "noun", here: "pub, bar",
    s: "De boer zat in de <u>kroeg</u> en dacht na.", en: "The farmer sat in the pub and thought.",
    meta: "/krux/, common, about A2",
    senses: [
      { g: "pub, bar", same: "café", ex: ["Na het werk gaan ze naar de kroeg.", "After work they go to the pub."] },
    ],
    forms: [["plural", "kroegen", "plural"]], formsAll: null,
    related: [["Related", ["café", "bar", "terras"]]],
    grammar: [[`${ci("de kroeg")}: a ${ci("de")}-word. The plural is ${ci("kroegen")}.`, DEHET]],
    pairs: ['De boer zat in de <span class="wc-pw">kroeg</span> en dacht na.', 'The farmer sat in the <span class="wc-pw">pub</span> and thought.'],
    parts: [["De boer", "first"], ["zat", "verb"], ["in de kroeg", "middle", 1], ["en dacht na", "middle"]],
    sgrammar: [[`${ci("dacht … na")}: ${ci("nadenken")} splits, and ${ci("na")} goes to the end.`, "Separable verbs"]],
    explained: "",
    card: {
      learning: `<p class="wc-one">Remembered 80% of the time, in your decks: Reading</p>${sec("In practice", ladder([["Understand", 1], ["Build", 0], ["Write", 0]], "Next you build a sentence with it."))}${sec("Your reviews", reviews([["13 Dec", "Good", "4 days"], ["10 Dec", "Good", "2 days"]]))}`,
    },
    deck: "Reading",
    foot: { learning: `${sw("Learning")}<span class="only-nat">, due in 2 days</span>` },
  },
  // Stage C, Words: the first word of Sort new words, opened by a tap on the sort card (element 9).
  vergadering: {
    art: "de", lemma: "vergadering", meaning: "meeting",
    form: "noun", here: "meeting",
    s: "De <u>vergadering</u> begint om negen uur.", en: "The meeting starts at nine o'clock.",
    meta: "/vərˈɣaːdərɪŋ/, common, about A2",
    senses: [
      { g: "meeting", ex: ["We hebben elke maandag een vergadering.", "We have a meeting every Monday."] },
      { g: "assembly", same: "bijeenkomst", learn: "assembly" },
    ],
    forms: [["plural", "vergaderingen", "plural"]], formsAll: null,
    related: [["Base verb", ["vergaderen"]], ["Related", ["afspraak", "gesprek"]]],
    grammar: [[`${ci("de vergadering")}: a ${ci("de")}-word, as every word that ends in -ing. The plural is ${ci("vergaderingen")}.`, DEHET]],
    pairs: ['De <span class="wc-pw">vergadering</span> begint om negen uur.', 'The <span class="wc-pw">meeting</span> starts at nine o\'clock.'],
    parts: [["De vergadering", "first", 1], ["begint", "verb"], ["om negen uur", "middle"]],
    sgrammar: [[`Main clause: ${ci("De vergadering")} first, then the verb ${ci("begint")} in second place.`, "The verb in second place (V2)"]],
    explained: "",
    card: {
      new: `<p class="wc-one">Your recall and reviews show here once you learn ${ci("vergadering")}.</p>`,
      added: `<p class="wc-one">In your decks: Reading</p>`,
      known: `<p class="wc-one">You marked ${ci("vergadering")} as known. Press Learn it again to practice it again.</p>`,
    },
    deck: "Reading",
    foot: { new: "Not in your words", added: `${sw("Added")}, new card`, known: `${sw("Known")}, marked just now` },
  },
};
// The prototype reads the states each card has.
for (const C of Object.values(CARDS)) { C.note = Object.fromEntries(Object.keys(C.foot).map((k) => [k, k])); C.chip = {}; }

const TABS = [["word", "Word"], ["sentence", "Sentence"], ["card", "Your card"]];
// The headword names the card's dialog, and "Play" with the headword names its play button (1.15, 2.7).
const head = (C, id) => `<div class="wc-head"><h2 class="wc-hw wc-w${isLong(C.lemma) ? " wc-hw--long" : ""}" lang="nl" id="${id}-hw">${C.art ? `<span class="wc-art">${C.art}</span> ` : ""}<span data-saved>${C.lemma}</span></h2><button type="button" class="wc-play" id="${id}-pl" aria-labelledby="${id}-pl ${id}-hw">${icon("volume-2", 18)}<span class="wc-sr">Play</span></button></div>`;
const formsTable = (rows, said) => `<table class="wc-ft"><tbody>${rows.map(([l, f, w, here, tapped], i) => `<tr${i % 2 ? "" : ' class="z"'}${here ? " data-here" : ""}><th class="wc-m"${PRON.test(l) ? ' lang="nl" data-nl' : ""}>${l}</th><td><button type="button" class="wc-nl" lang="nl" data-form="${f} | ${w}"${tapped ? ' aria-pressed="true"' : ""}>${f}</button></td></tr>${tapped && said ? `<tr${i % 2 ? "" : ' class="z"'} data-said><td></td><td class="wc-m">${ci(f)}, ${w.replace(/\b(ik|jij|hij|zij|het|wij|jullie|ze)\b/g, (p) => ci(p))}</td></tr>` : ""}`).join("")}</tbody></table>`;

function wordPane(C) {
  const senses = `<ol class="wc-senses">${C.senses.map((s, i) => `<li><span class="wc-m wc-k">${i + 1}</span><p class="wc-gl1">${s.g}</p>${s.same ? `<p class="wc-m">Same meaning ${wl(s.same)}</p>` : ""}${s.ex ? `<p class="wc-ci wc-ex" lang="nl">${s.ex[0]}</p><p class="wc-m">${s.ex[1]}</p>` : ""}${s.learn ? `<p style="margin-top:6px"><button type="button" class="wc-lk h">Learn “${s.learn}”</button></p>` : ""}</li>`).join("")}</ol>`;
  const forms = `<div class="wc-forms">${formsTable(C.forms, true)}${C.formsAll ? formsTable(C.formsAll, false).replace('class="wc-ft"', 'class="wc-ft wc-ft--all"') : ""}</div>`;
  const rel = `<dl class="wc-rel">${C.related.map(([l, ws, more]) => `<dt class="wc-m">${l}</dt><dd>${run(ws, more)}</dd>`).join("")}</dl>`;
  const gram = C.grammar.map(([n, t]) => gl(n, t)).join("") + `<button type="button" class="wc-m wc-more h">${icon("chevron-right", 14)}More about this word</button>`;
  return `<p class="wc-m wc-form">${C.form}</p><p class="wc-gl1 wc-mean">${C.here}</p>
  <button type="button" class="wc-sent" data-wc-tab="sentence"><span class="wc-nl" lang="nl">${C.s}</span><span class="wc-m wc-en">${C.en}</span><span class="wc-sr">Open the Sentence tab</span></button>
  <div data-full><div class="wc-dict"><p class="wc-m">${C.meta}</p>${senses}</div>${sec("Forms", forms, C.formsAll ? `<button type="button" class="wc-lk h" data-forms-all>All forms</button>` : "")}${sec("Related words", rel)}${sec("Grammar", gram)}</div>`;
}
// Stage C, the reader (G17): with freq, "Grammar in this sentence" lists the frequent topics last
// and muted, which the reader's marks leave out (personal pronouns, the present tense).
function sentencePane(C, freq = false) {
  const parts = `<p class="wc-m" style="margin-bottom:8px">Main clause</p><div class="wc-parts" lang="nl">${C.parts.map(([w, k, on]) => `<button type="button" class="wc-part"${on ? " data-on" : ""}><span class="wc-nl">${w}</span><span class="wc-m">${k}</span></button>`).join("")}</div>
<p class="wc-m" style="margin-top:10px">Tap a word to see more.</p><p class="wc-m" style="margin-top:4px">This structure may be wrong.</p>`;
  return `<div class="wc-tap"><p class="wc-nl" lang="nl">${C.pairs[0]}</p><p class="wc-tap-en">${C.pairs[1]}</p></div>
  ${sec("Structure", parts, `<button type="button" class="wc-tog h" aria-pressed="false" data-wc-types>Word types</button>`)}${sec("Grammar in this sentence", C.sgrammar.map(([n, t]) => gl(n, t)).join("") + (freq && C.sfreq ? `<div class="wc-freq"><p class="wc-m">Common in every text</p>${C.sfreq.map(([n, t]) => gl(n, t)).join("")}</div>` : ""))}
  <p style="margin-top:20px"><button type="button" class="wc-txt h" data-wc-explain>Explain this sentence</button></p>${C.explained}`;
}
const cardPane = (C) => Object.entries(C.card).map(([st, h]) => `<div class="wc-for" data-for="${st}">${h}</div>`).join("");
const DETAILS = () => `<button type="button" class="wc-m wc-details h" data-wc-snap="full">Word details ${icon("chevron-up", 14)}</button>`;
// The word did not load (T42, Stage C WD-24 and WD-25): the loading shape is gone, and the line and
// Try again stand where "Loading the word" and the buttons were. The footer keeps its place.
export const FAILED = "This word didn't load because there is no connection. Press Try again.";
// The footer keeps every state's cell (hidden), so it reserves the same height as the loaded card's
// (I1). Try again turns the card back to loading: "Loading the word" and the buttons disabled.
const failedFoot = (C) => footer(C).replace('<i class="wc-frule"></i>', `<i class="wc-frule"></i><div class="wc-for" data-for="failed"><p class="wc-fail" role="status">${FAILED}</p><div class="wc-acts">${btn("Try again", "retry", "p")}</div></div><div class="wc-for" data-for="loading"><div class="wc-st"><span class="wc-m" role="status">Loading the word</span></div><div class="wc-acts"><button type="button" class="wc-btn wc-btn--p" disabled>Try again</button></div></div>`);
// The loading shape under the word: the form line, the meaning and the sentence's two lines.
const SKEL = `<div class="wc-skel" aria-hidden="true"><span class="sk" style="width:46%"></span><span class="sk" style="width:58%;height:18px"></span><span class="sk" style="width:92%;height:18px"></span><span class="sk" style="width:70%;height:18px"></span></div>`;
function footer(C) {
  const acts = { new: LEARN(C), added: btn("Undo", "undo"), learning: btn("I know it", "know"), known: btn("Undo", "undo") };
  const deck = `<button type="button" class="wc-m wc-deck h"><span>New cards go to <span class="wc-ink">${C.deck}</span></span>${icon("chevron-down", 14)}</button>`;
  return `<div class="wc-foot"><i class="wc-frule"></i>${Object.entries(C.foot).map(([st, line]) => `<div class="wc-for" data-for="${st}"><div class="wc-st"><span class="wc-m" role="status">${line}</span>${DETAILS()}</div><div class="wc-acts">${acts[st]}</div>${st === "new" ? deck : ""}</div>`).join("")}</div>`;
}

// id: a key of CARDS. snap: "closed" | "peek" | "full". tab: "word" | "sentence" | "card".
// side: the computer's panel (no handle, no peek).
// Each card on the page gets its own ids, so every tab names its pane and every pane its tab.
let uid = 0;
// w: the form that was tapped, which the failed card shows as its word (nothing else is known).
export function wordCard(id, { snap = "full", tab = "word", st, side = false, w = "", freq = false } = {}) {
  const C = CARDS[id], u = `wc${++uid}`;
  st ||= C.foot.new ? "new" : "learning";
  const failed = st === "failed";
  // Tabs: one tab stop (the chosen one), arrows, Home and End move between them (1.16).
  const tabs = `<div class="wc-tabs" role="tablist" aria-label="Details">${TABS.map(([k, l]) => `<button type="button" role="tab" id="${u}-t-${k}" aria-controls="${u}-p-${k}" aria-selected="${k === tab}" tabindex="${k === tab ? 0 : -1}" data-wc-tab="${k}">${l}</button>`).join("")}<i class="wc-rule"></i></div>`;
  // A pane that is not chosen is inert at rest, so Tab and a screen reader stay in the chosen one.
  // Failed: the card keeps its parts for the prototype, and words.css shows only the head (with the
  // tapped form, since nothing else is known) and, while it loads again, the loading shape.
  const H = failed && w ? { ...C, lemma: w, art: "" } : C;
  const panes = `<div class="wc-track">${TABS.map(([k]) => `<div class="wc-pane" data-pane="${k}" role="tabpanel" id="${u}-p-${k}" aria-labelledby="${u}-t-${k}"${k === tab ? "" : " inert"}>${head(H, `${u}-${k}`)}${k === "word" ? (failed ? SKEL : "") + wordPane(C) : k === "sentence" ? sentencePane(C, freq) : cardPane(C)}</div>`).join("")}</div>`;
  const drag = side ? "" : `<div class="wc-drag" data-wc-drag><button type="button" class="wc-grab" data-wc-grab aria-label="${snap === "full" ? "Show less" : "Show more"}"><i></i></button><button type="button" class="wc-x" data-wc-snap="closed" aria-label="Close">${icon("x", 18)}</button></div>`;
  const sheet = `<div class="${side ? "wc wc--side" : "sheet wc"}" role="${side ? "region" : "dialog"}" aria-labelledby="${u}-word-hw" data-wc="${id}" data-snap="${side ? "full" : snap}" data-tab="${tab}" data-st="${st}">${drag}<div class="wc-body"><div class="wc-in">${tabs}${panes}</div></div>${failed ? failedFoot(C) : footer(C)}</div>`;
  return side ? sheet : `<div class="wc-scrim" data-wc-scrim></div>${sheet}`;
}
// The footer in each state of a word, for the list under the drawings (the canvas board "the
// footer, every state").
export const CARD_STATES = [
  ["Not in your words", "Learn “to live” and I know it, with “New cards go to Core 2k” under them. With no meaning found, Add to my words."],
  ["Right after Learn or Add", "“Added, new card” and Undo, for a few seconds."],
  ["Right after I know it", "“Known, marked just now” and Undo, for a few seconds."],
  ["A new card, no meaning chosen", "“New card”, Learn wonen and I know it."],
  ["A suspended card", "“Suspended”, Turn the card on and learn next and I know it."],
  ["While a request runs", "The buttons are disabled."],
  ["Learning or in review", "“Learning, due in 6 days” and I know it."],
  ["Marked known by you", "“Known, marked by you” and Learn it again."],
  ["Studied as meanings", "“You study “to live” and “to stay””, with no button. Your card has one block per meaning."],
  ["Ignored earlier", "“Ignored” and Stop ignoring."],
  ["Its state was set by hand", "“Known, set by hand” and Follow your practice here (Follow your Anki card, with Anki)."],
  ["Met in an earlier text, no card yet", "“Met while reading”, Learn “to live” and I know it."],
  ["With Anki", "“Not in Anki” and Add to Anki. When Anki is not reachable, the reason in the state line and the buttons disabled."],
  ["The word's card cannot be read", "“Card not available”, the buttons disabled."],
  ["Opened from another word's card", "← opendoen above the word goes back one word."],
  ["The word did not load", "“Loading the word”, then “This word didn't load because there is no connection. Press Try again.” and Try again."],
];
