// The vision mock's screens, part 1: helpers, the shell, Today, a lesson, Review, Library, Words,
// Practice, Progress. One learner, Tuesday 15 December, on the way to A2. Numbers of Today follow
// .plan/notes/today/spec.md section 4.1 (native: 48 = 30 cards + 10 new words + 8 grammar; Anki:
// nothing planned; heavy: 80, 19 moved). The drawings come from the map's art.mjs.
import fs from "fs";
import { beam, routeStrip, coastMap, stamp, lighthouse } from "./art.mjs";
import { wordCard } from "./card.mjs";
import { rdPhone } from "./reader.mjs";

/* The round tick beside "Well done", as in the app today (243). */
const WELL = `<svg class="fb-ok" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="18"/><path d="M12 21l6 6 11-13"/></svg>`;

/* ---------- Icons (Lucide, 1.5 stroke), cached so the page builds without the worktree ---------- */
const cache = JSON.parse(fs.readFileSync(new URL("./icons-cache.json", import.meta.url), "utf8"));
export function icon(name, size = 16, cls = "") {
  if (!cache[name]) throw new Error("no icon " + name);
  return `<svg class="m-ic ${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${cache[name]}</svg>`;
}
// Ids for names and descriptions (aria-labelledby, aria-describedby): unique in the whole page.
let UID = 0;
export const uid = (p = "u") => `${p}-${++UID}`;
export const pl = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
export const arrow = icon("arrow-right", 14);
export const go = `<span class="row-go">${icon("arrow-right", 16)}</span>`;
export const chev = `<span class="row-go">${icon("chevron-right", 16)}</span>`;

/* ---------- Parts every screen is built from ---------- */
export function head(title, { back, line, right = "", tag = "" } = {}) {
  return `<header class="page-head">${back ? `<a class="back" data-go="${back[1]}" data-dir="back">${icon("arrow-left", 14)}${back[0]}</a>` : ""}
  <div class="ph-row"><h1 class="page-title">${title}${tag}</h1>${right}</div>${line ? `<p class="ph-line">${line}</p>` : ""}</header>`;
}
export const page = (h, body) => `<div class="page">${h}${body}</div>`;
export const btn = (t, kind = "primary", a = "") => `<a class="k-btn k-btn--${kind}" ${a}>${t}</a>`;
export const link = (t, a = "", sm = false) => `<a class="k-link${sm ? " k-link--sm" : ""}" ${a}>${t} ${arrow}</a>`;
export const row = (t, l = "", { s = "", to = "", dir = "push", ic = "", end = go, a = "" } = {}) =>
  `<a class="row"${to ? ` data-go="${to}" data-dir="${dir}"` : ""} ${a}>${ic ? `<span class="row-ic">${icon(ic, 18)}</span>` : ""}<span class="row-t"><b>${t}</b>${l ? `<span>${l}</span>` : ""}</span>${s ? `<span class="row-s">${s}</span>` : ""}${end}</a>`;
export const sec = (t, body, right = "") => `<section class="sec"><div class="sec-h"><h2 class="k-section-title">${t}</h2>${right}</div>${body}</section>`;
// A switch is named by its setting row, and the whole row is its <label> (element 16, 1.22, 2.7).
// set() fills in the row's ids; a switch outside a row needs its own name (nm).
export const sw = (on, nm = "") => `<button type="button" class="sw" role="switch" aria-checked="${on}" data-sw${nm ? ` aria-label="${nm}"` : ""}></button>`;
export const tabs = (labels, on = 0, cls = "") => `<span class="tabs ${cls}" role="tablist">${labels.map((l, i) => `<button type="button" role="tab" aria-selected="${i === on}">${l}</button>`).join("")}</span>`;
export const set = (label, control = "", hint = "") => {
  // A boxed segment that picks a setting is a radio group named by its row (element 6, 2.7).
  if (control.includes('role="tablist"')) {
    const l = uid("sl");
    const c = control.replace('role="tablist"', `role="radiogroup" aria-labelledby="${l}"`).replace(/role="tab" aria-selected="(true|false)"/g, 'role="radio" aria-checked="$1"');
    return `<div class="set"><div class="set-r"><b id="${l}">${label}</b>${c}</div>${hint ? `<p class="meta">${hint}</p>` : ""}</div>`;
  }
  if (!control.includes("data-sw")) return `<div class="set"><div class="set-r"><b>${label}</b>${control}</div>${hint ? `<p class="meta">${hint}</p>` : ""}</div>`;
  const l = uid("sl"), h = uid("sh");
  const c = control.replace("data-sw", `data-sw aria-labelledby="${l}"${hint ? ` aria-describedby="${h}"` : ""}`);
  return `<label class="set set--sw"><span class="set-r"><b id="${l}">${label}</b>${c}</span>${hint ? `<span class="meta" id="${h}">${hint}</span>` : ""}</label>`;
};
export const field = (ph, { ic = "", label = "", val = "", tall = false, nl = false } = {}) => `${label ? `<label class="lbl">${label}</label>` : ""}<div class="field${tall ? " field--tall" : ""}${val ? " field--val" : ""}">${ic ? icon(ic, 18) : ""}${nl ? `<span class="nl" lang="nl">${val || ph}</span>` : val || ph}</div>`;
export const fold = (t, meta = "") => `<button type="button" class="fold">${icon("chevron-right", 16)}${t}${meta ? ` <span class="meta">${meta}</span>` : ""}</button>`;
export const dialog = (t, body, acts) => { const a = uid("dt"), b = uid("db"); return `<div class="dlg-scrim"></div><div class="dlg" role="alertdialog" aria-modal="true" aria-labelledby="${a}" aria-describedby="${b}"><h2 class="k-section-title" id="${a}">${t}</h2><p id="${b}">${body}</p><div class="dlg-acts">${acts}</div></div>`; };
// A menu sheet is named "Menu of" and what it acts on (2.7): name is the English part, nl the Dutch
// title it shows, so the name keeps its lang="nl" (1.15). A sheet with its own h2 (feedback) passes
// title and no name, and is labeled by that h2.
export const sheet = (html, cls = "", { name = "", title = "", nl = false } = {}) => {
  const a = uid("sn"), b = uid("st");
  const h = title ? `<h2 class="k-section-title${nl ? " sheet-t--nl" : ""}" id="${b}"${nl ? ' lang="nl"' : ""}>${title}</h2>` : "";
  const by = name ? `${a} ${b}` : b;
  return `<div class="dlg-scrim" data-close></div><div class="sheet ${cls}" role="dialog" aria-modal="true" aria-labelledby="${by}">${name ? `<span class="sr" id="${a}">${name}</span>` : ""}${html.replace("@@T", h)}</div>`;
};
export const notice = (t, kind = "") => `<p class="notice ${kind}">${t}</p>`;
export const empty = (ic, t, act = "") => `<div class="empty">${icon(ic, 20)}<p>${t}</p>${act}</div>`;
export const bar = (f, known = false) => `<span class="bar${known ? " bar--known" : ""}"><i style="--f:${f}"></i></span>`;
// Text for a screen reader only (1.24).
export const sr = (t) => `<span class="sr">${t}</span>`;

/* ---------- The week: sunrises ---------- */
const COLS = [10, 30, 50, 70, 90, 110, 130];
// days: [letter, state]; d = counts, f = free day, m = missed, t = today, u = before day one.
export function marks(days, { counted = false, run, to = "progress" } = {}) {
  let out = `<path class="w2-ground" d="M0,18.5 H140"/>`;
  days.forEach(([l, s], i) => {
    const cx = COLS[i], arc = (r) => `M${cx - r},18 A${r},${r} 0 0 1 ${cx + r},18 Z`;
    if (s === "d") out += `<path class="w2-acc" d="${arc(8)}"/>`;
    else if (s === "m") out += `<path class="w2-dark" d="${arc(7.5)}"/>`;
    else if (s === "f") out += `<path class="w2-ink" d="M${cx + 1.5},3 A6,6 0 1 0 ${cx + 1.5},15 A8,8 0 0 1 ${cx + 1.5},3 Z"/>`;
    else if (s === "t") out += `<path class="w2-hollow" d="${arc(7.25)}"/><svg x="${cx - 9}" y="9" width="18" height="9"><path class="w2-acc w2-rise" d="M1,9 A8,8 0 0 1 17,9 Z"/></svg>`;
  });
  // The day letters are HTML text under the suns, so they grow with the text size (1.12).
  const letters = days.map(([l, s], i) => `<i${i === 6 ? " data-t" : ""}>${s === "u" ? "" : l}</i>`).join("");
  // The button's text is its name; the drawing is aria-hidden (1.24).
  const label = run ? `Days in a row: ${run}. Open Progress` : "Open Progress";
  return `<button type="button" class="wk" data-go="${to}" data-dir="push"${counted ? " data-counted" : ""}><span class="wk-d" aria-hidden="true"><svg width="140" height="20" viewBox="0 0 140 20">${out}</svg>${letters}</span><span class="sr">${label}</span></button>`;
}
// One small sun for a calendar cell. Today is a dashed outline (Stage C, Progress, re-review N4):
// the postcard draws a missed day as the hollow half-sun, so the calendar's today must not.
export const sun = (s) => `<svg class="cal-sun" width="18" height="11" viewBox="0 0 18 11" aria-hidden="true">${s === "f" ? `<path class="w2-ink" d="M10.5,0.5 A5,5 0 1 0 10.5,10.5 A6.6,6.6 0 0 1 10.5,0.5 Z"/>` : `<path class="${s === "d" ? "w2-acc" : "cal-today"}" d="M1,10 A8,8 0 0 1 17,10 Z"/>`}</svg>`;

/* ---------- Covers: the app's picture covers, and the typographic one for a text without a picture ---------- */
// art: [sheet, tile] in the app's cover artwork (apps/web/public/cover-artwork*.webp, 4 x 3 tiles).
const SHEETS = ["cover-artwork", "cover-artwork-daily", "cover-artwork-stories"];
// Stage C, Library: the title takes dir="auto" and its own lang (an RTL title reads right to left,
// section 7). A finished text carries the band across its top-left corner (C10, Pavlo 21 Dec); the
// notched ribbon is the reader's bookmark only. rib: true marks a finished text.
export const cov = (t, { art, kind = "", ic = "sparkles", f, rib, lang = "nl" } = {}) => {
  const tt = `<span class="cov-t" lang="${lang}" dir="auto">${t}</span>`, end = `${f != null ? `<i style="--f:${f}"></i>` : ""}${rib ? '<span class="cov-band"></span>' : ""}`;
  return art
    ? `<span class="cov cov--art"><span class="cov-art" style="background-image:url(img/${SHEETS[art[0]]}.webp);--c:${art[1] % 4};--r:${Math.floor(art[1] / 4)}"></span>${tt}${end}</span>`
    : `<span class="cov cov--type"${rib ? " data-fin" : ""}>${tt}<span class="cov-k">${icon(ic, 16)}</span>${end}</span>`;
};
// A text of your own carries its menu button at the cover's top right (element 20, E11): always
// there with a finger, on hover and focus with a mouse. o.menu: the view it opens; o.open: the
// menu is open (its button stays shown); o.pop: the menu is a popover (from 700 px), else a sheet. The link and the button are siblings, so the button is
// never inside the link.
export const book = (t, line, o = {}) => {
  const inner = `${cov(t, o)}${o.k ? `<span class="book-k">${o.k}</span>` : ""}<span class="meta">${line}</span>`;
  if (!o.menu) return `<a class="book" data-go="${o.to || "reader"}" data-dir="push">${inner}</a>`;
  const nm = `Menu of <span lang="${o.lang || "nl"}" dir="auto">${t}</span>`;
  return `<div class="book lib-bk"><a class="lib-open" data-go="${o.to || "reader"}" data-dir="push">${inner}</a><button type="button" class="lib-mb" aria-haspopup="${o.pop ? "menu" : "dialog"}" aria-expanded="${!!o.open}" data-go="${o.menu}" data-dir="sheet">${icon("ellipsis", 16)}<span class="sr">${nm}</span></button></div>`;
};
export const B = {
  koe: { art: [2, 4] }, texel: { art: [0, 5] }, klaas: { art: [2, 2] }, sint: { art: [2, 8] }, markt: { art: [0, 3] }, huis: { art: [1, 9] }, brief: { art: [0, 4] },
  kat: { art: [1, 0] }, bakker: { art: [0, 3] }, rijexamen: { art: [0, 7] }, steen: { art: [2, 1] }, elf: { art: [0, 11] }, stavoren: { art: [0, 8] }, wieven: { art: [2, 2] }, brug: { art: [0, 2] }, fiets: { art: [1, 0] }, rotterdam: { art: [1, 11] }, opdemarkt: { art: [2, 5] },
};

/* ---------- The day ---------- */
const L = (n, step) => ({ n, step });
// A day with more due than the minutes hold: a heavy day, and a day back (weather.mjs).
export const BUSY = {
  lessons: [L(10, 1), L(8, 2), L(10, 1), L(12, 1)],
  what: ["10 cards that are due", "8 grammar exercises", "10 cards that are due", "8 cards that are due and 4 new words from A2"],
  unit: ["words", "exercises", "words", "words"],
  steps: [{ t: "Your words", m: "28 cards and 4 new words", line: "due cards and new A2 words" }, { t: "Separable verbs", m: "Grammar, 8 exercises", line: "today's grammar" }],
  cards: 28,
};
export const DAYS = {
  nat: {
    // 20 minutes a day (Pavlo, 22 Dec): 22 due cards, 10 new words and 8 grammar exercises.
    lessons: [L(10, 1), L(8, 2), L(10, 1), L(12, 1)],
    what: ["10 cards that are due", "8 grammar exercises", "10 cards that are due", "2 cards that are due and 10 new words from A2"],
    unit: ["words", "exercises", "words", "words"],
    steps: [{ t: "Your words", m: "22 cards and 10 new words", line: "due cards and new A2 words" }, { t: "Separable verbs", m: "Grammar, 8 exercises", line: "today's grammar" }],
    week: [["W", "d"], ["T", "d"], ["F", "d"], ["S", "f"], ["S", "d"], ["M", "d"], ["T", "t"]], run: 13, cards: 22,
  },
  // Words in Anki (Pavlo, 22 Dec, decision 197): no lessons, no minutes and no count. Vuurtoren plans
  // nothing, and the words goal is not there. The level started at A2, so A1 has no stamp.
  anki: {
    lessons: [], what: [], unit: [], steps: [], run: 13, anki: true,
    route: { stops: [{ lv: "A1", state: "lit" }, { lv: "A2", state: "next" }, { lv: "B1", state: "later" }, { lv: "B2", state: "later" }], f: 0.62, goals: [["Grammar", "9 of 17 topics"], ["Reading", "2,350 of 5,000 words"]] },
  },
  heavy: {
    // Many cards are due and the day still fits the minutes: about 1 in 10 is new (Pavlo, 22 Dec).
    ...BUSY, run: 13, note: "Your words come back little by little, with only a few new ones at first.",
  },
  // A day back fits the minutes and the lighthouse weathers (Pavlo, 19 and 22 Dec):
  // back1 to back3 are added by weather.mjs.
  first: {
    lessons: [L(10, 1)], what: ["10 new words from A1"], unit: ["words"],
    steps: [{ t: "Your words", m: "10 new words from A1", line: "10 new words from A1" }],
    week: [["", "u"], ["", "u"], ["", "u"], ["", "u"], ["", "u"], ["", "u"], ["T", "t"]], run: 0, to: "On your way to A1",
    route: { stops: [{ lv: "A1", state: "next" }, { lv: "A2", state: "later" }, { lv: "B1", state: "later" }, { lv: "B2", state: "later" }], f: 0.04, goals: [["Words for A1", "0 of 800"], ["Grammar", "0 of 13 topics"], ["Reading", "0 of 2,000 words"]] },
    // Until the first word counts (right on 2 days, S21), the words goal says how many are started.
    started: [["Words for A1", `0 of 800<span class="rg-sep">, </span><span class="rg-more">10 started</span>`], ["Grammar", "0 of 13 topics"], ["Reading", "0 of 2,000 words"]],
  },
  none: { lessons: [], what: [], unit: [], steps: [], run: 13 },
  // Stage C, Today. The learner of the first day (Thursday 10 December, A1) on later days. Their
  // first week counted on 10, 11 and 13 December (the postcard's 3 days and 40 words); the 12th was
  // missed. De kat van iedereen (237 words) is still open on the Monday and finished by the Friday.
  // monfirst: Monday 14 December, day 5, with the postcard of the first week (TD-10).
  monfirst: {
    lessons: [L(10, 1), L(10, 1)], what: ["10 cards that are due", "10 new words from A1"], unit: ["words", "words"],
    steps: [{ t: "Your words", m: "10 cards and 10 new words", line: "due cards and new A1 words" }],
    week: [["T", "u"], ["W", "u"], ["T", "d"], ["F", "d"], ["S", "m"], ["S", "d"], ["M", "t"]], run: 1, cards: 10, to: "On your way to A1",
    tmr: "Tomorrow: 12 words come back, and a new story.",
    route: { stops: [{ lv: "A1", state: "next" }, { lv: "A2", state: "later" }, { lv: "B1", state: "later" }, { lv: "B2", state: "later" }], f: 0.06, goals: [["Words for A1", "12 of 800"], ["Grammar", "0 of 13 topics"], ["Reading", "119 of 2,000 words"]] },
    read: { t: "De kat van iedereen", cov: { art: [1, 0], f: 0.5 }, meta: "<b class='lv'>A1</b> 1 minute left", q: "In onze straat woont een grijze kat.", to: "reader-kat" },
    // No text at 90% known yet, and no mistakes so far this week: Optional is two slips.
    shelf: [], slips: ["metA1", "moreA1"],
  },
  // a1: Friday 18 December, day 9. Today's story is at 90% known; News waits for A2 (TD-26).
  a1: {
    lessons: [L(10, 1), L(6, 2), L(10, 1)], what: ["10 cards that are due", "6 grammar exercises", "10 new words from A1"], unit: ["words", "exercises", "words"],
    steps: [{ t: "Your words", m: "10 cards and 10 new words", line: "due cards and new A1 words" }, { t: "Word order in a main clause", m: "Grammar, 6 exercises", line: "today's grammar" }],
    week: [["S", "m"], ["S", "d"], ["M", "d"], ["T", "d"], ["W", "d"], ["T", "d"], ["F", "t"]], run: 5, cards: 10, to: "On your way to A1",
    route: { stops: [{ lv: "A1", state: "next" }, { lv: "A2", state: "later" }, { lv: "B1", state: "later" }, { lv: "B2", state: "later" }], f: 0.12, goals: [["Words for A1", "52 of 800"], ["Grammar", "1 of 13 topics"], ["Reading", "315 of 2,000 words"]] },
    read: { t: "Klaas Vaak", cov: { art: [2, 2], f: 0.4 }, meta: "<b class='lv'>A1</b> 1 minute left", q: "Het is al laat. Sam ligt in bed, maar hij slaapt niet.", to: "library" },
    shelf: ["storyA1"], slips: ["metA1b", "missA1", "moreA1", "presA1"],
  },
  mon: {
    lessons: [L(10, 1), L(8, 2), L(10, 1), L(12, 1)], what: ["10 cards that are due", "8 grammar exercises", "10 cards that are due", "2 cards that are due and 10 new words from A2"], unit: ["words", "exercises", "words", "words"],
    steps: [{ t: "Your words", m: "22 cards and 10 new words", line: "due cards and new A2 words" }, { t: "Separable verbs", m: "Grammar, 8 exercises", line: "today's grammar" }],
    week: [["T", "d"], ["W", "d"], ["T", "d"], ["F", "d"], ["S", "f"], ["S", "d"], ["M", "t"]], run: 12, cards: 22,
  },
  // nextlv: every word of A2 is started, and its grammar and reading goals are still open: Today
  // offers the next level (Pavlo, 22 Dec). The lesson stays the filled button.
  nextlv: {
    lessons: [L(10, 1), L(8, 2), L(10, 1), L(12, 1)], what: ["10 cards that are due", "8 grammar exercises", "10 cards that are due", "12 cards that are due"], unit: ["words", "exercises", "words", "words"],
    steps: [{ t: "Your words", m: "32 cards", line: "cards that are due" }, { t: "Separable verbs", m: "Grammar, 8 exercises", line: "today's grammar" }], run: 13, cards: 32,
    note: `You have started every A2 word. <a class="inl" data-go="route" data-dir="push">Go on to B1</a>`,
    route: { stops: [{ lv: "A1", state: "lit" }, { lv: "A2", state: "next" }, { lv: "B1", state: "later" }, { lv: "B2", state: "later" }], f: 0.86, goals: [["Words for A2", "1,512 of 1,600"], ["Grammar", "9 of 17 topics"], ["Reading", "3,900 of 5,000 words"]] },
  },
  // common: a learner at A1 who said Not now to the common words and has saved none, so there is
  // nothing to practice: one small link offers the common words again (Pavlo, 22 Dec).
  common: {
    lessons: [], what: [], unit: [], steps: [], run: 0, to: "On your way to A1", ask: "Start with the most common A1 words",
    week: [["", "u"], ["", "u"], ["", "u"], ["", "u"], ["", "u"], ["", "u"], ["S", "t"]],
    route: { stops: [{ lv: "A1", state: "next" }, { lv: "A2", state: "later" }, { lv: "B1", state: "later" }, { lv: "B2", state: "later" }], f: 0.05, goals: [["Words for A1", "0 of 800"], ["Grammar", "0 of 13 topics"], ["Reading", "119 of 2,000 words"]] },
    read: { t: "De kat van iedereen", cov: { art: [1, 0], f: 0.5 }, meta: "<b class='lv'>A1</b> 1 minute left", q: "In onze straat woont een grijze kat.", to: "reader-kat" },
    shelf: [], slips: [],
  },
};
const ROUTE = { stops: [{ lv: "A1", state: "lit" }, { lv: "A2", state: "next" }, { lv: "B1", state: "later" }, { lv: "B2", state: "later" }], f: 0.62, goals: [["Words for A2", "1,202 of 1,600"], ["Grammar", "9 of 17 topics"], ["Reading", "2,350 of 5,000 words"]] };
for (const d of Object.values(DAYS)) {
  d.total = d.lessons.reduce((s, l) => s + l.n, 0); let c = 0; d.cuts = d.lessons.map((l) => (c += l.n));
  d.week ||= DAYS.nat.week; d.route ||= ROUTE; d.to ||= "On your way to A2";
}
export const HALF = { nat: 32, heavy: 28 };
const mins = (n) => Math.max(1, Math.round(n / 2));
const countText = (D, done) => (done ? `<b data-count>${done} of ${D.total}</b> done` : `<b>${D.total}</b> to practice today`);
// What the next lesson holds, from its slot (F4). The card and lesson done use this one line.
export const slotLine = (D, i) => D.what[i];
// "Learn 10 more new words", and the one line under it: added words come back on their own (L15).
const moreBtn = (D, added = false, cls = "k-btn k-btn--secondary k-btn--lg") => `<a class="${cls}" data-sl="btn" data-go="lesson" data-dir="lesson" data-extra>${D.total ? "Learn 10 more new words" : "Learn 10 new words"}</a><p class="lc-hint" data-sl="hint">${added ? MORE_DONE : "They come back in the next days."}</p>`;
// After an extra lesson the line says tomorrow's real number (Pavlo, 22 Dec; proto.js writes it too).
export const MORE_DONE = "Tomorrow: 31 words come back.";

/* The lesson card. Its rows never change place: the title, the line (two lines' room), the one
   button, and the day's count as the last row, 12 px under the button (V3). After a lesson only
   their words change, so nothing moves under the thumb. */
function plate(day, done, dev, { added = false, quiet = false } = {}) {
  const D = DAYS[day];
  if (D.ask) return `<div class="plate"><div class="m-beam" aria-hidden="true">${lighthouse({ lit: true, cls: "bm-lh" })}</div><div class="plate-txt"><h2 class="plate-title">No exercises today</h2><div class="lc-act">${link(D.ask, 'data-go="lesson" data-dir="lesson" data-extra', true)}</div></div></div>`;
  if (!D.total) return `<div class="plate"><div class="m-beam" aria-hidden="true">${lighthouse({ lit: true, cls: "bm-lh" })}</div><div class="plate-txt"><h2 class="plate-title">No exercises today</h2><div class="lc-act lc-act--more">${moreBtn(D)}</div></div></div>`;
  const i = D.cuts.findIndex((c) => done < c), n = D.lessons.length;
  let top;
  if (i < 0) top = `<h2 class="plate-title" data-sl="title">Done for today</h2><p class="lc-line lc-line--one" data-sl="line">${pl(n, "lesson")}, ${D.total / 2} minutes</p><div class="lc-act lc-act--more">${D.note ? "" : moreBtn(D, added)}</div>`;
  else {
    const l = D.lessons[i], inside = done - (i ? D.cuts[i - 1] : 0);
    top = `<h2 class="plate-title" data-sl="title">${D.steps[l.step - 1].t}</h2><p class="lc-line" data-sl="line">Lesson ${i + 1} of ${n}, about ${pl(mins(l.n - inside), "minute")}${inside ? ` left<br>You stopped after ${inside} of ${l.n}` : `<br>${cap1(slotLine(D, i))}`}</p>${D.note ? `<p class="lc-note" data-sl="note">${D.note}</p>` : ""}
    <div class="lc-act"><a class="k-btn k-btn--${quiet ? "secondary" : "primary"} k-btn--lg" data-sl="btn" data-go="lesson" data-dir="lesson">${inside ? "Go on" : "Start lesson"}</a></div>`;
  }
  return `<div class="plate">${beam({ lessons: D.lessons, done, lit: done > 0 })}<div class="plate-txt">${top}<div class="lc-count">${daybtn(D, done, dev)}</div></div>${daylist(D, done)}</div>`;
}
const cap1 = (t) => t.charAt(0).toUpperCase() + t.slice(1);
// The day's count opens the day's steps.
const daybtn = (D, done, dev) => `<button type="button" class="daybtn" data-sl="count" data-daybtn aria-expanded="false"><span>${countText(D, done)}</span>${icon("chevron-down", 16)}</button>`;
function daylist(D, done) {
  const n = D.lessons.length, left = D.lessons.filter((_, k) => done < D.cuts[k]).length;
  const time = done >= D.total ? `${pl(n, "lesson")}, ${D.total / 2} minutes` : done ? `${pl(left, "lesson")} left` : `${pl(n, "lesson")}, about ${mins(D.total)} minutes`;
  const rows = D.steps.map((s, k) => {
    let tot = 0, d = 0, cnt = 0;
    D.lessons.forEach((l, j) => { if (l.step !== k + 1) return; cnt++; tot += l.n; d += Math.max(0, Math.min(l.n, done - (j ? D.cuts[j - 1] : 0))); });
    const m = d >= tot ? (D.unit[D.lessons.findIndex((l) => l.step === k + 1)] === "exercises" ? `${tot} of ${tot} exercises done` : `All ${tot} done`) : d ? `${d} of ${tot} done, ${pl(D.lessons.filter((l, j) => l.step === k + 1 && done < D.cuts[j]).length, "lesson")}` : `${s.m}, ${pl(cnt, "lesson")}`;
    return `<li class="step"${d >= tot ? " data-done" : ""}><span class="step-n">${d >= tot ? icon("check", 13) : k + 1}</span><div><b>${s.t}</b><span>${m}</span></div></li>`;
  }).join("");
  const rev = D.cards && done < D.total ? `<a class="k-link k-link--sm" data-go="review" data-dir="lesson">Review the cards as flashcards ${arrow}</a>` : "";
  return `<div class="daylist"><div><div class="daylist-in"><p class="meta">${time}</p><ol>${rows}</ol>${rev}</div></div></div>`;
}
// Continue reading is an A2 story at A2 (F15); the first day opens De kat van iedereen (L13).
function reading(day, filled) {
  // A day with its own open book (the learner at A1, Stage C).
  const r = DAYS[day].read;
  if (r) return `<section class="sec"><div class="sec-h"><h2 class="k-section-title">Continue reading</h2></div>
  <div class="cr">${cov(r.t, r.cov)}
  <div><h3 class="cr-t" lang="nl">${r.t}</h3><p class="meta">${r.meta}</p>
  <p class="cr-q" lang="nl">${r.q}</p>
  <a class="${filled ? "k-btn k-btn--primary" : "k-link"} cr-go" data-sl="read" data-go="${r.to}" data-dir="push">Continue${filled ? "" : ` ${arrow}`}</a></div></div></section>`;
  const f = day === "first", b = f ? "Start reading" : "Continue", t = f ? "De kat van iedereen" : "De laatste bakker", to = f ? "reader-kat" : "reader-bakker";
  return `<section class="sec"><div class="sec-h"><h2 class="k-section-title">${f ? "Your first story" : "Continue reading"}</h2></div>
  <div class="cr">${cov(t, f ? B.kat : { ...B.bakker, f: 0.55 })}
  <div><h3 class="cr-t" lang="nl">${t}</h3><p class="meta">${f ? "<b class='lv'>A1</b> 2 minutes" : "<b class='lv'>A2</b> 3 minutes left"}</p>
  <p class="cr-q" lang="nl">${f ? "In onze straat woont een grijze kat." : "Al veertig jaar staat hij elke nacht om vier uur op."}</p>
  <a class="${filled ? "k-btn k-btn--primary" : "k-link"} cr-go" data-sl="read" data-go="${to}" data-dir="push">${b}${filled ? "" : ` ${arrow}`}</a></div></div></section>`;
}
const slip = (t, n, body, to = "lesson") => `<a class="slip" data-go="${to}" data-dir="lesson" data-extra><span class="slip-h"><span class="slip-t">${t}</span>${n ? `<span class="slip-n">${n}</span>` : ""}</span>${body}</a>`;
export const SLIP = {
  met: slip("Words you met while reading", 30, `<span class="slip-w" lang="nl">vers, halen, huren</span>`),
  miss: slip("Your mistakes this week", 6, `<span class="slip-w" lang="nl"><u>de afspraak</u>, <u>verhuizen</u>, <u>het gesprek</u></span>`),
  more: slip("More new words", "+10", `<span class="slip-w" lang="nl">de buurman, huren, het plein</span>`),
  // The learner at A1 (Stage C, Today): words met in De kat van iedereen and Klaas Vaak.
  metA1: slip("Words you met while reading", 7, `<span class="slip-w" lang="nl">dik, noemen, de deur</span>`),
  metA1b: slip("Words you met while reading", 12, `<span class="slip-w" lang="nl">slapen, de hoed, spelen</span>`),
  missA1: slip("Your mistakes this week", 3, `<span class="slip-w" lang="nl"><u>de deur</u>, <u>noemen</u>, <u>wonen</u></span>`),
  moreA1: slip("More new words", "+10", `<span class="slip-w" lang="nl">de fiets, het huis, lopen</span>`),
  // The A1 stop's practicable topic, not mastered, with the highest score that is not today's extra.
  presA1: `<a class="slip" data-go="grammar-topic" data-dir="push"><span class="slip-h"><span class="slip-t">The present tense</span></span><span><span class="meta">Grammar, 40% right</span><span class="bar bar--known" style="display:block;margin-top:6px"><i style="--f:.4"></i></span></span></a>`,
  adj: `<a class="slip" data-go="grammar-topic" data-dir="push"><span class="slip-h"><span class="slip-t">Adjective endings (the -e rule)</span></span><span><span class="meta">Grammar, 55% right</span><span class="bar bar--known" style="display:block;margin-top:6px"><i style="--f:.55"></i></span></span></a>`,
};
// The shelf's covers. Each shows only at 90% known or more, and News only from A2 (decision 16).
const SHELF = {
  story: book("Een kat onder de auto", "<b class='lv'>A2</b> 90&nbsp;words, you&nbsp;know&nbsp;96%", { ...B.fiets, k: "Today's story" }),
  utrecht: book("Nieuwe brug in Utrecht", "NU.nl, 120&nbsp;words, you&nbsp;know&nbsp;93%", { ...B.brug, k: "News" }),
  zwolle: book("Meer treinen naar Zwolle", "NOS, 140&nbsp;words, you&nbsp;know&nbsp;91%", { ...B.rotterdam, k: "News" }),
  storyA1: book("De lamp van oma", "<b class='lv'>A1</b> 70&nbsp;words, you&nbsp;know&nbsp;94%", { ...B.huis, k: "Today's story" }),
};
// shelf: the covers that reach 90% known today (an empty list hides the shelf; Optional hides only
// when it has no slip either, section 7).
function optional(day, done, dev = "phone", shelf) {
  const D = DAYS[day], over = done >= D.total;
  // On a computer Optional keeps two slips, so its column ends near the lesson card's (V21).
  const all = D.slips ? D.slips.filter((k) => !(k.startsWith("more") && (over || D.note))).map((k) => SLIP[k]) : [SLIP.met, SLIP.miss, over || D.note ? "" : SLIP.more, SLIP.adj].filter(Boolean);
  const covers = (shelf || D.shelf || ["story", "utrecht", "zwolle"]).map((k) => SHELF[k]).join("");
  // The first day has no Optional: no story yet, and no News below A2 (L2's fixture part).
  if (day === "first" || (!covers && !all.length)) return "";
  // One link to the part used last: the exam, Talk or Grammar (Pavlo, 22 Dec). The sample learner's
  // is the exam. The learners at A1 have used none of them yet.
  const last = D.to === "On your way to A1" ? "" : `<div class="rows" style="margin-top:16px">${row("Exam", '<span class="nl" lang="nl">Lezen</span>', { to: "exam-part" })}</div>`;
  const slips = all.length ? `<div class="slips"${covers ? ' style="margin-top:16px"' : ""}>${(dev === "desk" ? all.slice(0, 2) : all).join("")}</div>` : "";
  return `<section class="sec"><div class="sec-h"><h2 class="k-section-title">Optional</h2></div>${covers ? `<div class="shelf">${covers}</div>` : ""}${slips}${last}</section>`;
}
// The coast: where the level stands. Its lighthouses are unlit here, so the beam stays the day's.
// Its name is its text, with a hidden "Open Progress" at the end (1.24).
export const coast = (r, w = 380) => `<button type="button" class="route-row" data-go="progress" data-dir="push">${routeStrip({ stops: r.stops, width: w, f: r.f })}<span class="route-goals"${r.goals.length === 2 ? " data-two" : ""}>${r.goals.map(([a, b]) => `<span><small>${a}</small>${b}</span>`).join("")}${icon("arrow-right", 16)}</span>${sr("Open Progress")}</button>`;
// The weekly postcard: last week in one card, mounted in the page. It shows on the first Today of
// a new week, and Progress opens it again under Days in a row.
// The weekly postcard. Shown only when the week had a day that counted (V24, S5). first: the
// learner's first week, which starts on their first day (Thursday 10 December): only those days get
// a sun or an outline, and with no sentence read there is no back and no Turn the card.
// nosent (Stage C, TD-31): a week with days that counted and no page read, so no sentence and no
// story finished: the back stays out and Turn the card is hidden.
// o.sheet (Stage C, Progress, PR-16): last week's postcard, mounted in Progress as a closed sheet.
// The link under Days in a row opens it over the page where it is, on the sheet spring with the
// scrim, and it leaves in 200 ms (motion R21); its Close buttons, the scrim and Esc close it, and the
// turn keeps R15's 600 ms. open draws it open (the still). It has no data-pc, so the Today postcard's
// entrance never plays on it. broken (Stage C, PR-02): the week of 7 to 13 December after the broken
// run: 7 to 11 counted, 12 the free day, 13 missed; 5 days, 178 words practiced (learner table).
export const postcard = (open = true, kind = "", o = {}) => {
  const f = kind === "first", one = f || kind === "nosent", br = kind === "broken";
  const x = o.sheet ? "data-pc-sx" : "data-pc-close", tid = o.sheet ? uid("pct") : "";
  const suns = COLS.map((cx, i) => br ? (i === 6 ? `<path class="w2-hollow pc-sun" d="M${cx - 8},18 A8,8 0 0 1 ${cx + 8},18 Z"/>` : i === 5 ? `<path class="w2-ink pc-sun" d="M${cx + 1.5},3 A6,6 0 1 0 ${cx + 1.5},15 A8,8 0 0 1 ${cx + 1.5},3 Z"/>` : `<path class="w2-acc pc-sun" d="M${cx - 8},18 A8,8 0 0 1 ${cx + 8},18 Z"/>`) : f ? (i < 3 ? "" : i === 5 ? `<path class="w2-hollow pc-sun" d="M${cx - 8},18 A8,8 0 0 1 ${cx + 8},18 Z"/>` : `<path class="w2-acc pc-sun" d="M${cx - 8},18 A8,8 0 0 1 ${cx + 8},18 Z"/>`) : (i === 5 ? `<path class="w2-ink pc-sun" d="M${cx + 1.5},3 A6,6 0 1 0 ${cx + 1.5},15 A8,8 0 0 1 ${cx + 1.5},3 Z"/>` : `<path class="w2-acc pc-sun" d="M${cx - 8},18 A8,8 0 0 1 ${cx + 8},18 Z"/>`)).join("");
  const nums = br ? `<li><b>5</b>days that count</li><li><b>178</b>words practiced</li><li><b>1</b>story finished</li>` : f ? `<li><b>3</b>days that count</li><li><b>30</b>words practiced</li>` : one ? `<li><b>6</b>days that count</li><li><b>212</b>words practiced</li>` : `<li><b>6</b>days that count</li><li><b>212</b>words practiced</li><li><b>1</b>story finished</li>`;
  const back = one ? "" : `<div class="pc-face pc-back"><button type="button" class="ls-x pc-x" ${x} aria-label="Close the postcard">${icon("x", 18)}</button><p class="meta">A sentence you read this week</p><p class="pc-q" lang="nl">In het dorp is maar één bakker.</p><p class="meta" lang="nl" style="font-style:italic">De laatste bakker</p><span class="pc-mark" aria-hidden="true">${lighthouse({ lit: false, w: 16 })}<small>14 Dec 2026</small></span>
  <button type="button" class="k-link k-link--sm" data-pc-flip>Turn it back ${arrow}</button></div>`;
  const card = `<section class="pc"${open || o.sheet ? " data-on" : ""}${o.sheet ? "" : ' data-pc aria-label="Your week in Dutch"'}><div class="pc-card" data-pc-card><div class="pc-face pc-front"><button type="button" class="ls-x pc-x" ${x} aria-label="Close the postcard">${icon("x", 18)}</button>
  <h2 class="pc-t"${tid ? ` id="${tid}"` : ""}>Your week in Dutch</h2><p class="meta">${f ? "10 to 13 December" : "7 to 13 December"}</p>
  <svg class="pc-week" width="182" height="26" viewBox="0 0 140 20" aria-hidden="true"><path class="w2-ground" d="M0,18.5 H140"/>${suns}</svg>
  <ul class="pc-nums">${nums}</ul>
  ${one ? "" : `<button type="button" class="k-link k-link--sm" data-pc-flip>Turn the card ${arrow}</button>`}</div>
  ${back}</div></section>`;
  const on = open ? " data-on" : "";
  return o.sheet ? `<div class="dlg-scrim pc-scrim" data-close data-pc-sx${on}></div><div class="pc-sheet" role="dialog" aria-modal="true" aria-labelledby="${tid}"${on}>${card}</div>` : card;
};
/* Stage C, Today: what sits between the page head and the lesson card (today.css).
   upgrade: the line on the first Today after 0.5.0, once per device (decision 31, U21), a notice
   (element 13) with Close. stopped: the phone's sync-stopped line (N26, R17), decided before the first paint.
   In the prototype each choice goes to the Today it leads to. */
// With words in Anki, one line and one button stand where the lessons and the words goal would be,
// the same on Today, Your route, Progress and Settings (Pavlo, 22 Dec, decision 197). The button is
// outlined: Continue is Today's filled one. It opens the import, which is not drawn yet.
export const moveWords = (x = "") => `<div class="mv">${x}<div><p>Your words are in Anki. Move them to Vuurtoren to get daily lessons and the words goal.</p>${btn("Move my words", "secondary")}</div></div>`;
const TOP = {
  upgrade: () => `<div class="notice td-note" role="status"><span>Your book is under Continue reading, and all your texts are in Library.</span><button type="button" class="icon-b td-x" data-td-leave="today" aria-label="Close">${icon("x", 18)}</button></div>`,
  // minutes: the line for people who used New words a day (Pavlo, 22 Dec), once after the update.
  minutes: () => `<div class="notice td-note" role="status"><span>Vuurtoren now asks for minutes a day in place of new words a day. Yours is set to 20 minutes. You can change it in <a class="inl" data-go="settings-words" data-dir="push">Settings → Cards and new words</a>.</span><button type="button" class="icon-b td-x" data-td-leave="today" aria-label="Close">${icon("x", 18)}</button></div>`,
  stopped: () => `<div class="notice sync-stop" role="status"><span>Sync stopped at 10:42. What you do is saved on this phone.</span><a class="k-link k-link--sm" data-go="settings-devices-stopped" data-dir="push">Open Your devices</a></div>`,
};
/* The skeleton (E13 Loading): an existing learner's first open of 0.5.0, while the projections
   rebuild past the 300 ms budget. It is built from the page's own parts (the head, the plate, the
   beam's chrome, the cover, the coast, the goals), with a bar where each text will be, so every
   box keeps the height it has on the page and nothing moves when the content replaces it. The
   upgrade line needs no data, so on that open it shows above the skeleton as real text. */
const sk = (w, h, x = "") => `<span class="sk" style="width:${w};height:${h}px${x ? ";" + x : ""}"></span>`;
const skt = (w) => `<span class="sk sk-t" style="width:${w}"></span>`;
function skeleton(dev, top = "") {
  const hd = head("Today", { line: skt("132px"), right: `<span class="sk-wk" aria-hidden="true">${sk("140px", 34)}</span>` });
  const card = `<div class="plate" aria-hidden="true">${beam({ lessons: [L(10, 1)], done: 0, lit: false })}<div class="plate-txt"><h2 class="plate-title">${skt("62%")}</h2><p class="lc-line">${skt("88%")}<br>${skt("54%")}</p><div class="lc-act"><span class="k-btn k-btn--lg sk-b">Start lesson</span></div><div class="lc-count"><span class="daybtn">${skt("170px")}</span></div></div></div>`;
  const rd = `<section class="sec" aria-hidden="true"><div class="sec-h"><h2 class="k-section-title">${skt("140px")}</h2></div><div class="cr"><span class="cov sk-c"></span><div><h3 class="cr-t">${skt("70%")}</h3><p class="meta">${skt("40%")}</p><p class="cr-q">${skt("100%")}<br>${skt("62%")}</p><span class="k-link cr-go">${skt("80px")}</span></div></div></section>`;
  // The goals as bars over placeholder text of the usual length, so they wrap where the real ones do.
  const goals = `<span class="route-goals">${[["Words for A0", "0,000 of 0,000"], ["Grammar", "0 of 00 topics"], ["Reading", "0,000 of 0,000 words"]].map(([a, b]) => `<span><small><span class="sk-w">${a}</span></small><span class="sk-w">${b}</span></span>`).join("")}<span></span></span>`;
  const rt = `<section class="sec" aria-hidden="true"><div class="route-row">${routeStrip({ stops: DAYS.nat.route.stops, width: dev === "desk" ? 700 : 380, f: 0 })}${goals}</div></section>`;
  const body = dev === "desk" ? `<div class="dk-today"><div>${top}${card}${rd}${rt}</div><div></div></div>` : top + card + rd + rt;
  return `<div class="page td-skel" aria-busy="true"><span class="sr" role="status">Loading Today</span>${hd}${body}</div>`;
}
// o.readfirst (Pavlo, 22 Dec): 14 days of reading without a lesson, so the book comes first and has
// the filled button, until the next finished lesson. o.added: Learn 10 more was used today.
// o.top: a line from TOP above the lesson card. o.shelf: the covers at 90% known today, in place
// of the day's own. o.skel: the skeleton in place of the page.
export function today(day, done, dev = "phone", pc = false, o = {}) {
  if (o.skel) return skeleton(dev, o.top ? TOP[o.top]() : "");
  const D = DAYS[day], over = done >= D.total, counted = !!D.total && done >= D.cuts[0]; // a day with nothing done does not count (Pavlo, 22 Dec)
  const wk = marks(D.week, { counted, run: D.run });
  const right = wk; // the run of days is on Progress, on a computer as on a phone
  const hd = head("Today", { line: D.to, right });
  const route = D.started && done ? { ...D.route, goals: D.started } : D.route;
  const rt = `<section class="sec">${coast(route, dev === "desk" ? 700 : 380)}</section>`;
  const top = o.top ? TOP[o.top]() : "";
  // Words in Anki: the book comes first, then the lighthouse with the line and the button.
  const work = D.anki ? `<div class="td-first">${reading(day, true)}<section class="sec">${moveWords(lighthouse({ lit: false, w: 44 }))}</section></div>` : o.readfirst ? `<div class="td-first">${reading(day, true)}${plate(day, done, dev, { quiet: true })}</div>` : plate(day, done, dev, o);
  const book2 = o.readfirst || D.anki ? "" : reading(day, over);
  if (dev === "desk") return `<div class="page">${hd}<div class="dk-today"><div>${top}${work}${book2}${rt}</div><div>${optional(day, done, dev, o.shelf).replace('class="sec"', 'class="sec" style="margin-top:0"')}</div></div></div>`;
  // The postcard sits in the page, between the head and the lesson card, on the Monday only.
  // Day 1 to 7: what tomorrow holds, under the card once the day is done (V22, M6).
  const tmr = (day === "first" || D.tmr) && over ? `<p class="meta tmr">${D.tmr || "Tomorrow: 8 words come back, and a new story."}</p>` : "";
  const card = typeof pc === "string" ? postcard(true, pc) : pc ? postcard() : "";
  return `<div class="page">${hd}${top}${card}${work}${tmr}${book2}${rt}${optional(day, done, dev, o.shelf)}</div>`;
}

/* ---------- A lesson: no tab bar, one line at the top ---------- */
// met: where the learner met the word ([sentence, title]); none when it has no metIn (L1).
const QS = [
  { w: "de gracht", a: ["the garden", "the canal", "the bridge", "the street"], ok: 1, why: ['<span class="nl" lang="nl">de gracht</span> is the canal. The garden is <span class="nl" lang="nl">de tuin</span>.', '', '<span class="nl" lang="nl">de gracht</span> is the canal. The bridge is <span class="nl" lang="nl">de brug</span>.', '<span class="nl" lang="nl">de gracht</span> is the canal. The street is <span class="nl" lang="nl">de straat</span>.'], met: ["Ze woont in Utrecht, een mooie stad met veel grachten.", "Een dag in Utrecht"] },
  { w: "verhuizen", a: ["to rent", "to move house", "to build", "to sell"], ok: 1, why: ['<span class="nl" lang="nl">verhuizen</span> is to move house. To rent is <span class="nl" lang="nl">huren</span>.', '', '<span class="nl" lang="nl">verhuizen</span> is to move house. To build is <span class="nl" lang="nl">bouwen</span>.', '<span class="nl" lang="nl">verhuizen</span> is to move house. To sell is <span class="nl" lang="nl">verkopen</span>.'], met: ["Mijn buren verhuizen volgende week naar Zwolle.", "Het lege huis"] },
];
// The first day's lesson starts with A new word, and the learner has met nothing yet (L12).
const FQ = { w: "de kat", a: ["the dog", "the cat", "the house", "the street"], ok: 1, why: ['<span class="nl" lang="nl">de kat</span> is the cat. The dog is <span class="nl" lang="nl">de hond</span>.', '', '<span class="nl" lang="nl">de kat</span> is the cat. The house is <span class="nl" lang="nl">het huis</span>.', '<span class="nl" lang="nl">de kat</span> is the cat. The street is <span class="nl" lang="nl">de straat</span>.'] };
const tickSvg = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path pathLength="1" d="M5 12.5l4.5 4.5L19 7.5"/></svg>`;
// The counts of Review and of a lesson, one row under the cross and the bar (Pavlo, 22 Dec). Each
// has its own place: answered at the left, where the bar fills, to go at the right, where it is
// still empty, and to retry between them. A count of 0 is left out and its place stays empty.
const NF0 = new Intl.NumberFormat("en-US");
export const nums = (done, retry, left, one = "card", other = "cards") => {
  const c = (k, v, l) => `<span class="rv-n rv-n--${k}" data-rv-n="${k}"${v ? "" : " data-zero"}><b>${NF0.format(v)}</b> <span>${l}</span></span>`;
  return `<div class="rv-nums" role="status">${c("done", done, "answered")}${c("retry", retry, "to retry")}${c("left", left, `${left === 1 ? one : other} to go`)}</div>`;
};
// k: the exercise on the screen; it counts as answered once its result shows. of: a mock exam says
// its place ("Text 1 of 5") and has no counts, since nothing comes back there.
export const lshell = (body, { k = 9, n = 10, foot = "", x = "today", cls = "", right = "", of = "" } = {}) => {
  const res = (foot.match(/data-fb="(right|wrong)" data-on/) || [])[1], done = k - (res ? 0 : 1), miss = res === "wrong" ? 1 : 0;
  return `<div class="ls"><div class="ls-top"><button type="button" class="ls-x" data-go="${x}" data-dir="unlesson" aria-label="Close the lesson">${icon("x", 20)}</button>
  <div class="ls-bar" role="progressbar" aria-label="This lesson" aria-valuemin="0" aria-valuenow="${k}" aria-valuemax="${n}" aria-valuetext="${k} of ${n}"><i style="--f:${(done / (n + miss)).toFixed(3)}"></i></div>${of ? `<span class="meta" data-kn>${of}${k} of ${n}</span>` : ""}${right}</div>${of ? "" : nums(done, miss, n - done, "exercise", "exercises")}<div class="ls-body${cls ? " " + cls : ""}">${body}</div></div>${foot}`;
};
const cont = (t = "Continue", a = "data-next") => `<button type="button" class="k-btn k-btn--primary k-btn--lg k-btn--block" ${a} aria-keyshortcuts="Enter">${t} <span class="key" aria-hidden="true">Enter</span></button>`;
// A play button is named by what it plays, "Play de gracht" (element 19, 2.7): its own hidden
// "Play" and the Dutch word beside it, by aria-labelledby, so the word keeps lang="nl" (1.15).
export const pw = (tag, w, a = "") => { const b = uid("pl"), t = uid("pw"); return `<button type="button" class="play" id="${b}" aria-labelledby="${b} ${t}">${icon("volume-2", 18)}<span class="sr">Play</span></button><${tag} lang="nl" id="${t}"${a ? " " + a : ""}>${w}</${tag}>`; };
// Write what you hear plays a sentence the learner has not seen.
export const play = `<button type="button" class="play" aria-label="Play the sentence">${icon("volume-2", 18)}</button>`;
export const metLine = (m) => `Where you met it: <i lang="nl">${m[0]}</i> <span class="fb-met-t" lang="nl">${m[1]}</span>`;
const x18 = icon("x", 18);
const choose = (Q, attrs, answered) => `<div class="q" ${attrs}${Q.met ? ` data-met="${metLine(Q.met).replace(/"/g, "&quot;")}"` : ""}><h2 class="ls-task" tabindex="-1">Choose the meaning</h2>
  <div class="ls-word">${pw("span", Q.w)}</div>
  <div class="choices" role="group" aria-label="Choose the meaning" data-ans="${Q.a[Q.ok]}"${answered ? " data-done" : ""}>${Q.a.map((a, i) => {
    let s = "";
    if (answered) { if (i === Q.ok) s = ' data-s="right"'; else if (answered === "wrong" && i === 0) s = ' data-s="wrong"'; }
    return `<button type="button" class="choice" data-choice="${i === Q.ok ? "ok" : "no"}" data-why="${Q.why[i].replace(/"/g, "&quot;")}" aria-keyshortcuts="${i + 1}"${s}><span class="key" aria-hidden="true">${i + 1}</span>${a}${i === Q.ok ? `<span class="c-tick">${tickSvg}</span>` : `<span class="c-x" aria-hidden="true">${x18}</span>`}</button>`;
  }).join("")}</div></div>`;
// The foot of A new word: Got it, or I know it with Undo as on the word card (Pavlo, 22 Dec).
const meetFoot = (go, known = false) => `<div data-meet="new"${known ? " hidden" : ""}><div class="ld-acts ls-two"><button type="button" class="k-btn k-btn--secondary k-btn--lg" data-meet-to="known">I know it</button>${cont("Got it", go).replace(" k-btn--block", "")}</div></div><div data-meet="known"${known ? "" : " hidden"}><div class="ls-known"><span role="status"><span class="wc-sw">Known</span>, marked just now</span><button type="button" class="k-link k-link--sm" data-meet-to="new">${icon("undo-2", 14)}Undo</button></div>${cont("Continue", go)}</div>`;
// answered: undefined | "right" | "wrong" (for the still frames). The main lesson holds the
// normal day's two questions and the first day's two screens; the prototype shows one set.
// Stage C: rung shows the first rung line (R2, T24) on a still; voice: false is a device with no
// Dutch voice (LS-20): the play button is off, and the line under the top line says it once.
// at: 1 shows the lesson's other word first (a resumed lesson, LS-22).
export function lesson({ k = 9, n = 10, answered, rung = false, voice = true, at = 0 } = {}) {
  let main = QS.map((Q, qi) => choose(Q, `data-q="${qi}" data-set="main"${qi !== at ? " hidden" : ""}`, qi === at && answered)).join("");
  // No voice: the item shows no speaker, and it is the lesson's other word, so the stills do not
  // show de gracht at three places of one lesson.
  if (!voice) main = QS.map((Q, qi) => choose(Q, `data-q="${qi}" data-set="main"${qi ? "" : " hidden"}`)).join("").replace(/<button type="button" class="play"[^]*?<\/button>/g, "");
  const first = `<div class="q" data-q="0" data-set="first" hidden><h2 class="ls-task" tabindex="-1">A new word</h2><div class="ls-word">${pw("span", "de kat")}</div><p style="font-size:20px">the cat</p><p class="cr-q" lang="nl" style="margin-top:16px !important">In onze straat woont een grijze kat.</p><p class="meta">A grey cat lives in our street.</p></div>` + choose(FQ, 'data-q="1" data-set="first" hidden');
  const met = (on) => `<p class="fb-met" data-met-out${on ? "" : " hidden"}>${on ? metLine(QS[0].met) : ""}</p>`;
  const fbRight = `<div class="fb" data-fb="right"${answered === "right" ? " data-on" : ""}><p class="fb-h" role="status">${WELL}Well done</p><p class="fb-rung" data-rung${rung ? "" : " hidden"}><span class="rung"><i data-on></i><i data-on></i><i></i><i></i></span><span><b lang="nl">de gracht</b> moves up to Build, so next you use it in sentences.</span></p>${met(answered === "right")}${cont()}</div>`;
  const fbWrong = `<div class="fb" data-fb="wrong"${answered === "wrong" ? " data-on" : ""}><p class="fb-h" role="status" data-wrong-out>Not quite. The answer is ${QS[0].a[QS[0].ok]}.</p><p class="fb-x" data-why-out>${QS[0].why[0]}</p><p class="fb-back">${icon("rotate-ccw", 13)}This word comes back at the end of the lesson.</p>${met(answered === "wrong")}${cont()}</div>`;
  const fbMeet = `<div class="fb fb--still" data-fb="meet">${meetFoot("data-next")}</div>`;
  const nv = voice ? "" : `<p class="meta ls-note" role="status">This device has no Dutch voice, so the listening exercises are left out of this lesson.</p>`;
  return lshell(nv + main + first, { k, n, foot: fbRight + fbWrong + fbMeet });
}
// The other kinds of exercise, one still each. They share the lesson's one line and one filled button.
// Check carries aria-disabled until there is an answer (element 11): off: true for a still with none.
// A choice answers on the tap and has no button (decision 21): foot: false.
const kind = (task, body, { k = 4, btnT = "Check", note = "", act = "", off = false, foot = true } = {}) => lshell(`<h2 class="ls-task" tabindex="-1">${task}</h2>${body}`, { k, foot: !foot ? "" : `<div class="fb fb--pin" data-on style="background:transparent;border-top:0">${note ? `<p class="meta" style="margin-bottom:10px">${note}</p>` : ""}${act || cont(btnT, `data-go="today" data-dir="unlesson"${off ? ' aria-disabled="true"' : ""}`)}</div>` });
const tile = (t, st = "") => `<span class="tile"${st ? ` data-s="${st}"` : ""} lang="nl">${t}</span>`;
export const KINDS = {
  meet: ["A new word", () => kind("A new word", `<div class="ls-word">${pw("span", "de buurman")}</div><p style="font-size:20px">the neighbor</p><p class="cr-q" lang="nl" style="margin-top:16px !important">De buurman helpt ons met de verhuizing.</p><p class="meta">The neighbor helps us with the move.</p>`, { k: 1, act: meetFoot('data-go="today" data-dir="unlesson"') })],
  meetknown: ["A new word you know already", () => KINDS.meet[1]().replace('data-meet="new"', 'data-meet="new" hidden').replace('data-meet="known" hidden', 'data-meet="known"')],
  dehet: ["de or het", () => kind('<span class="nl" lang="nl">de</span> or <span class="nl" lang="nl">het</span>?', `<div class="ls-word"><span class="nl" lang="nl">… gesprek</span></div><div class="choices choices--2"><button type="button" class="choice" data-go="today" data-dir="unlesson" aria-keyshortcuts="1"><span class="key" aria-hidden="true">1</span><span class="nl" lang="nl">de</span></button><button type="button" class="choice" data-go="today" data-dir="unlesson" aria-keyshortcuts="2"><span class="key" aria-hidden="true">2</span><span class="nl" lang="nl">het</span></button></div>`, { k: 3, foot: false })],
  pairs: ["Match the pairs", () => kind("Match the pairs", `<div class="pairs">${[["de toren", "to climb"], ["klimmen", "the farmer"], ["de boer", "the tower"], ["het dorp", "the village"]].map(([a, b], i) => `<button type="button" class="choice"${i === 0 ? ' data-s="right"' : ""}><span lang="nl">${a}</span><span class="sr">, Dutch</span></button><button type="button" class="choice"${i === 2 ? ' data-s="right"' : ""}>${b}<span class="sr">, English</span></button>`).join("")}</div>`, { k: 2, btnT: "Continue", note: "This warm-up is not counted.", off: true })],
  order: ["Put the words in order", () => kind("Put the words in order", `<p class="meta">We are moving house next month.</p><div class="built">${tile("Wij")}${tile("verhuizen")}${tile("volgende")}<span class="tile tile--slot"></span></div><div class="pool">${tile("maand")}${tile("", "gone")}${tile("huis")}${tile("", "gone")}${tile("", "gone")}</div>`, { k: 6 })],
  fill: ["Fill in the missing word", () => kind("Fill in the missing word", `<p class="cr-q" lang="nl" style="font-size:20px">Ik heb morgen een <span class="blank" role="textbox" aria-label="The missing word">afspr</span> bij de dokter.</p><p class="meta">I have an appointment at the doctor's tomorrow.</p><a class="k-link k-link--sm" style="margin-top:8px">Show a hint ${arrow}</a>`, { k: 7 })],
  listen: ["Write what you hear", () => kind("Write what you hear", `<div class="ls-word">${play}<span class="meta" style="font:400 16px var(--font-ui)">Press the speaker to hear it again.</span></div>${field("Write the Dutch sentence", { tall: true }).replace('class="field', 'role="textbox" aria-multiline="true" aria-label="The Dutch sentence" class="field')}`, { k: 8, off: true })],
  say: ["Say this sentence", () => kind("Say this sentence", `<p class="cr-q" lang="nl" style="font-size:20px">Mag ik een afspraak maken?</p><p class="meta">May I make an appointment?</p>`, { k: 9, act: speak() })],
  // Stage C: the topic cloze (0.4.8, G18), a Choose kind of a topic session.
  cloze: ["Choose the missing word", () => cloze()],
};
// Hold to speak and Skip. With no microphone, Hold to speak is off and the note under the task
// names the cause, so it is the button's reason (element 11); Skip stays live.
function speak(why = "") {
  const id = why ? uid("mic") : "";
  return `${why ? `<p class="meta" id="${id}" style="margin-bottom:10px">${why}</p>` : ""}<button type="button" class="k-btn k-btn--primary k-btn--lg k-btn--block"${why ? ` aria-disabled="true" aria-describedby="${id}"` : ""}>${icon("mic", 18)}Hold to speak</button><a class="k-link" data-go="lesson" data-dir="next" style="display:block;width:max-content;margin:12px auto 0">Skip</a>`;
}

/* ---------- Stage C, the lesson: the topic cloze, a topic session's result sheet, the edge states ---------- */
// The topic cloze (topicCloze.ts): a hit sentence with its blanked word, its own English shown
// before the answer, and three or four words of the topic's family. A choice answers on the tap.
// The chosen word fills the blank as the choice turns green or red (lesson.css, motion G18).
// A topic session counts for the topic only (C16): its result sheet shows the sentence's note in
// place of Where you met it, and a miss never says the word comes back.
const CLOZE = {
  numbers: { k: 2, n: 5, pre: "Zij woont op de ", post: " verdieping.", en: "She lives on the second floor.", a: ["eerste", "tweede", "derde", "vijfde"], ok: 1, no: 2, note: '<span class="nl" lang="nl">«tweede»</span> is an ordinal number, like “first” or “second”.' },
  // The longest approved note (G21), from the dates-and-time detector.
  evening: { k: 4, n: 5, pre: "'s Maandags werk ik 's ", post: " in de bibliotheek.", en: "On Mondays I work in the library in the evening.", a: ["ochtends", "middags", "avonds", "nachts"], ok: 2, no: 1, note: '<span class="nl" lang="nl">«\'s\u00a0avonds»</span> means “in the evening”. <span class="nl" lang="nl">«\'s\u00a0maandags»</span> means “on Mondays”.' },
};
const topicSheet = (state, title, note) => `<div class="fb" data-fb="${state}" data-on><p class="fb-h" role="status">${state === "right" ? WELL : ""}<span>${title}</span></p><p class="fb-x fb-note">${note}</p>${cont()}</div>`;
export function cloze({ t = "numbers", answered, cls = "" } = {}) {
  // The blank is as wide as the longest choice, so filling it never reflows the sentence.
  const C = CLOZE[t], pick = answered === "wrong" ? C.no : C.ok, lz = Math.max(...C.a.map((a) => a.length));
  const blank = answered
    ? `<span class="lz-blank" data-s="${answered}" style="--lz:${lz}ch"><span class="lz-w">${C.a[pick]}</span></span>`
    : `<span class="lz-blank" role="img" aria-label="blank" style="--lz:${lz}ch"></span>`;
  const ch = C.a.map((a, i) => {
    let s = "";
    if (answered) { if (i === C.ok) s = ' data-s="right"'; else if (i === pick) s = ' data-s="wrong"'; }
    return `<button type="button" class="choice choice--nl" data-choice="${i === C.ok ? "ok" : "no"}" aria-keyshortcuts="${i + 1}"${s}><span class="key" aria-hidden="true">${i + 1}</span><span lang="nl">${a}</span>${i === C.ok ? `<span class="c-tick">${tickSvg}</span>` : `<span class="c-x" aria-hidden="true">${x18}</span>`}</button>`;
  }).join("");
  const body = `<h2 class="ls-task" tabindex="-1">Choose the missing word</h2><p class="cr-q lz-s" lang="nl">${C.pre}${blank}${C.post}</p><p class="meta lz-en">${C.en}</p>
  <div class="choices" role="group" aria-label="Choose the missing word"${answered ? " data-done" : ""}>${ch}</div>`;
  const foot = !answered ? "" : answered === "right" ? topicSheet("right", "Well done", C.note) : topicSheet("wrong", `Not quite. The answer is <span class="nl" lang="nl">${C.a[C.ok]}</span>.`, C.note);
  return lshell(body, { k: C.k, n: C.n, foot, cls });
}
// A topic session's result sheet on another kind (C16): Put the words in order in The verb
// bracket, missed. The tiles have glided into order and the two that were wrong keep their edge.
export function topicOrder() {
  const W = ["Morgen", "bel", "ik", "mijn", "moeder", "op"];
  const built = W.map((w, i) => tile(w, i === 1 || i === 2 ? "wrong" : "")).join("");
  const body = `<h2 class="ls-task" tabindex="-1">Put the words in order</h2><p class="meta">Tomorrow I will call my mother.</p><div class="built">${built}</div><div class="pool">${W.map(() => tile("", "gone")).join("")}</div>`;
  const sheet = `<div class="fb" data-fb="wrong" data-on><p class="fb-h" role="status"><span>Not quite. The answer is <span class="nl" lang="nl">Morgen bel ik mijn moeder op.</span></span></p><p class="fb-x fb-note"><span class="nl" lang="nl">«bel»…«op»</span> is one verb: <span class="nl" lang="nl">«opbellen»</span>, with the particle split off.</p>${cont()}</div>`;
  return lshell(body, { k: 3, n: 5, foot: sheet });
}
// Fill in the missing word with the phone's keyboard open (section 7): the pinned bar sits on the
// keyboard (bottom: env(keyboard-inset-height)), and the field stays in view above it.
const KB = [["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"], ["a", "s", "d", "f", "g", "h", "j", "k", "l"], ["@arrow-up", "z", "x", "c", "v", "b", "n", "m", "@arrow-left"], ["?123", ",", " ", ".", "@check"]];
const kbKey = (k) => k[0] === "@" ? `<span class="kbd-f">${icon(k.slice(1), 20)}</span>` : k === " " ? `<span class="kbd-sp">Nederlands</span>` : k.length > 1 ? `<span class="kbd-f">${k}</span>` : `<span>${k}</span>`;
const keyboard = () => `<div class="kbd" aria-hidden="true">${KB.map((r, i) => `<div class="kbd-r kbd-r${i}">${r.map(kbKey).join("")}</div>`).join("")}</div>`;
export function fillKeyboard() {
  return KINDS.fill[1]().replace('class="blank" role="textbox"', 'class="blank" data-focus role="textbox"').replace(">afspr</span>", '>afspr<i class="caret"></i></span>') + keyboard();
}
// Say this sentence when it cannot listen. One line per cause, each ending "You can skip this one."
export const NOMIC = {
  // Permission refused: one line per platform, each with its own way to allow it (LS-T1).
  phone: "Vuurtoren is not allowed to use the microphone. Allow it in Settings → Apps → Vuurtoren → Permissions → Microphone. You can skip this one.",
  desktop: "Vuurtoren is not allowed to use the microphone. Allow it in your computer's settings, under Privacy and security → Microphone. You can skip this one.",
  linux: "Vuurtoren cannot use the microphone. Check in your computer's sound settings that the microphone is connected and turned on. You can skip this one.",
  browser: "Vuurtoren is not allowed to use the microphone. Press the icon to the left of the web address, then allow Microphone. You can skip this one.",
  none: "No microphone was found on this device. You can skip this one.",
  stt: "This device cannot turn speech into text. You can skip this one.",
  server: "Speaking needs the server that prepares texts. You can skip this one.",
};
export const sayOff = (why = "phone") => kind("Say this sentence", `<p class="cr-q" lang="nl" style="font-size:20px">Mag ik een afspraak maken?</p><p class="meta">May I make an appointment?</p>`, { k: 9, act: speak(NOMIC[why]) });

/* ---------- Lesson done ---------- */
export function lessonDone(day, i) {
  const D = DAYS[day], n = D.lessons.length, m = D.lessons[i].n, d = D.cuts[i], last = i === n - 1;
  const line = last ? `Done for today, ${pl(n, "lesson")}, ${D.total / 2} minutes` : `Next is lesson ${i + 2}, with ${slotLine(D, i + 1)}.`;
  const acts = last
    ? `<div class="ld-acts"><a class="k-btn k-btn--secondary k-btn--lg" data-go="today" data-dir="unlesson">Back to Today</a><a class="k-btn k-btn--primary k-btn--lg" data-go="${day === "first" ? "reader-kat" : "reader-bakker"}" data-dir="push">${day === "first" ? "Start reading" : "Continue reading"}</a></div>`
    : `<div class="ld-acts"><a class="k-btn k-btn--secondary k-btn--lg" data-go="today" data-dir="unlesson">Stop here</a><a class="k-btn k-btn--primary k-btn--lg" data-go="lesson" data-dir="next">Next lesson</a></div>`;
  // The lesson that makes the day count says so, once a day (Pavlo, 22 Dec), when more lessons wait.
  const can = !i && !last ? `<p class="ph-line ld-count">Today counts, even if you stop here.</p>` : "";
  const week1 = day === "first" || day === "monfirst";
  return `<div class="ld"><h1 class="page-title">Lesson ${i + 1} of ${n} is done</h1>${can}
  <div class="ld-nums"><div><b data-up="${m}">${m}</b><span>${D.unit[i] === "words" ? "words practiced" : "exercises done"}</span></div><div><b data-up="${m - 1}">${m - 1}</b><span>right the first time</span></div></div>
  <p>${line}</p>${last && day === "first" ? `<p class="meta tmr">Tomorrow: 8 words come back, and a new story.</p>` : ""}${acts}
  <div class="rows">${row("See these words in Words", "", { to: "words", dir: "tab" })}${last ? row("Talk about these words", "", { to: "talk-chat" }) : ""}${week1 ? row("Change my level", "", { to: "settings-words" }) : ""}</div></div>`;
}

/* ---------- Review (the cards as flashcards; native mode) ---------- */
// n: the cards due when Review opens (WD-23 draws 400). The count reads "400 cards to go", one and
// other forms, with Intl.NumberFormat; the card and its buttons keep their places.
const nf = new Intl.NumberFormat("en-US");
export const toGo = (n, one = "card", other = "cards") => `${nf.format(n)} ${n === 1 ? one : other} to go`;
// The day's deck: 22 due cards and 10 new words, as the Words row says (I2).
// The answer keeps the question's top (N9): on the phone the still places the card as rvPlace()
// does (rv-kept in words.css, the front's top measured at 412 x 915).
// kept: the still of the answer on a phone (WD-16). An unseen copy of the question is centered as
// the front's card was, and the card hangs from its top, so the question stays where it stood at
// every width (N9), as rvPlace() does in the prototype.
export function review(state = "q", { n = 32, kept = false, done = 1, retry = 0 } = {}) {
  if (state === "none") return page(head("Review", { back: ["Words", "words"] }), `<p class="lone">No cards are due now. The next one is due at 15:40.</p>${btn("Back to Words", "primary", 'data-go="words" data-dir="back"')}`);
  const a = state === "a";
  // The app's swipe (Review.tsx, useSwipe.ts): left Again, down Hard, right Good, up Easy. Each
  // button carries the arrow of its swipe; the right arrow sits after Good.
  // With a mouse the grade shows its key, 1 to 4, in place of the arrow (V17).
  const ans = (t, iv, dir, ic, cls = "") => { const k = ["left", "down", "right", "up"].indexOf(dir) + 1; return `<button type="button" class="rv-b ${cls}" data-rv-b="${dir}" aria-keyshortcuts="${k}"><b><span class="key" aria-hidden="true">${k}</span>${dir === "right" ? t + icon(ic, 16) : icon(ic, 16) + t}</b><span>${iv}</span></button>`; };
  return `<div class="ls"><div class="ls-top"><button type="button" class="ls-x" data-go="today" data-dir="unlesson" aria-label="Close Review">${icon("x", 20)}</button><div class="ls-bar"><i style="--f:${a ? +(done / (n + retry)).toFixed(4) : 0}"></i></div><button type="button" class="k-link k-link--sm rv-undo" data-rv-undo aria-keyshortcuts="Z"${a ? "" : ' aria-disabled="true"'}>${icon("undo-2", 14)}Undo <span class="key" aria-hidden="true">Z</span></button></div>
  ${nums(a ? done : 0, a ? retry : 0, n - (a ? done : 0))}
  <div class="ls-body ls-body--low" data-rv-zone>${kept && a ? `<div class="rv-hold"><div class="rv-card rv-qcopy" aria-hidden="true"><div class="ls-word" style="margin:0"><span class="play">${icon("volume-2", 18)}</span><span lang="nl">de afspraak</span></div><p class="cr-q" lang="nl">Ik heb morgen een <u>afspraak</u> bij de dokter.</p></div>` : ""}<div class="rv-card" data-rv tabindex="-1"><div class="ls-word" style="margin:0">${pw("span", "de afspraak", "data-rv-w")}</div><div class="rv-fs"><button type="button" class="play play--sm" aria-label="Play the sentence">${icon("volume-2", 16)}</button><p class="cr-q" lang="nl" data-rv-s>Ik heb morgen een <u>afspraak</u> bij de dokter.</p></div>${a ? `<div class="rv-ans"><p style="font-size:20px" data-rv-m>the appointment</p><p class="meta" data-rv-e>I have an appointment at the doctor's tomorrow.</p><div class="rv-from" data-rv-from><p class="meta">From your texts: <span lang="nl">Een dag in Utrecht</span></p><div class="rv-fs"><button type="button" class="play play--sm" aria-label="Play the sentence">${icon("volume-2", 16)}</button><p class="cr-q" lang="nl">Ze maakt een <u>afspraak</u> met haar zus.</p></div></div></div>` : ""}</div>${kept && a ? "</div>" : ""}</div></div>
  <div class="fb fb--pin" data-on style="background:transparent;border-top:0">${a ? `<div class="rv-bs" role="group" aria-label="How well did you know it?">${ans("Again", "today", "left", "arrow-left", "rv-b--again")}${ans("Hard", "2 days", "down", "arrow-down")}${ans("Good", "5 days", "right", "arrow-right")}${ans("Easy", "11 days", "up", "arrow-up")}</div>` : `<a class="k-btn k-btn--primary k-btn--lg k-btn--block" data-go="review-a" aria-keyshortcuts="Space">Show answer <span class="key" aria-hidden="true">Space</span></a>`}</div>`;
}

/* ---------- Library ---------- */
// The head's Add text is hidden while the learner has no texts and when the server is away (1.8).
const libHead = (away) => head("Library", { right: away ? "" : `<a class="k-btn k-btn--secondary" data-go="add-paste" data-dir="push">${icon("plus", 16)}Add text</a>` });
// The Update card and the Support card (decision 27, section 3): under Library's head, never on
// Today, and one at a time by support.ts's rule. The lines are the shipped UpdateCard and
// SupportCard, restyled (LB-T1), in element 13's notice look. Download is filled, since updating is
// the learner's next step; Support is outlined (review I2). When both are due the Update card shows
// first, and the Support card waits until the next app start after it is closed (review I3).
// Its buttons close it, so in the prototype they go to Library.
const libCard = (kind) => {
  const h = uid("lc");
  const shut = 'data-go="library" data-dir="tab"';
  if (kind === "support") return `<aside class="upd lib-card" aria-labelledby="${h}">${icon("heart", 18)}<div class="lib-card-t"><h2 class="upd-t" id="${h}">Vuurtoren is made by one person.</h2><p class="meta">If it helps you, you can support it.</p></div><div class="upd-a"><a class="k-btn k-btn--secondary" ${shut}>Support</a><a class="k-btn k-btn--ghost" ${shut}>Not now</a><a class="k-btn k-btn--ghost" ${shut}>Don't ask again</a></div></aside>`;
  return `<aside class="upd lib-card" aria-labelledby="${h}">${icon("arrow-down-to-line", 18)}<div class="lib-card-t"><h2 class="upd-t" id="${h}">Vuurtoren 0.5.1 is out.</h2><p class="meta">You have 0.5.0.</p><ul class="upd-n" aria-label="What’s new"><li>Review shows the keys on a computer.</li></ul></div><div class="upd-a"><a class="k-btn k-btn--primary" ${shut}>Download</a><a class="k-btn k-btn--ghost" ${shut}>Not now</a></div></aside>`;
};
// A text's menu (element 18): a menu sheet below 700 px (LB-04), a popover at the cover's menu
// button from 700 px (LB-18). The same five rows in the same order.
const MENU = [["Edit details", "pencil"], ["Change the cover", "image"], ["Move to a shelf", "folder"], ["Words from this text", "languages", "text-words"], ["Delete this text", "trash-2", "library-delete"]];
const libPop = (t) => `<div class="lib-pop" role="menu" aria-label="Menu of ${t}">${MENU.map(([l, ic, to], i) => `<a class="lib-pi${i ? "" : " lib-pi--on"}" role="menuitem"${to ? ` data-go="${to}" data-dir="push"` : ""}>${icon(ic, 16)}${l}</a>`).join("")}</div>`;
// The query of LB-16, a search in Library with no match (E13, LB-T2).
const LIB_Q = "verhuizen";
export function library(dev = "phone", state = "") {
  const desk = dev === "desk";
  if (state === "empty" || state === "empty-alone") return page(libHead(true), `${sec("Stories for you", `<div class="shelf">${book("De kat van iedereen", "2 minutes", B.kat)}${book("Klaas Vaak", "5 minutes", B.klaas)}${book("Sint Maarten", "4 minutes", B.sint)}${desk ? book("Een brief voor opa", "3 minutes", B.brief) + book("Een lamp voor Sam", "2 minutes", B.huis) + book("Het oude kasteel", "5 minutes", B.koe) : ""}</div>`, `<span class="meta"><b class='lv'>A1</b> 10 stories</span>`).replace('class="sec"', 'class="sec" style="margin-top:0"')}${sec("Your texts", `<p class="lone">${state === "empty-alone" ? "You have no texts of your own yet. On a phone you add them through your computer or a server." : "You have no texts of your own yet. Add a web page, a PDF, a photo of a page or a pasted text."}</p>${btn(`${icon("plus", 16)}Add text`, "primary", `data-go="${state === "empty-alone" ? "add-alone" : "add-paste"}" data-dir="push"`)}`)}`);
  // LB-14 (C10): the finished state also finishes De laatste bakker (a warm picture) and Unit 4 ·
  // Werk (a text of your own, typographic, with its menu button), so the band is seen on each kind.
  const fin = state === "finished";
  const stories = `<section class="sec" style="margin-top:0"><div class="sec-h"><h2 class="k-section-title">Stories for you</h2><span class="meta"><b class='lv'>A2</b> 10 stories</span></div>
  <div class="shelf">${fin ? book("De laatste bakker", "Finished", { ...B.bakker, rib: true, to: "reader-bakker" }) : book("De laatste bakker", "3 minutes left", { ...B.bakker, f: 0.55, to: "reader-bakker" })}${book("De vuurtoren van Texel", "Finished", { ...B.texel, rib: true, to: "library-bookmark" })}${book("Het rijexamen", "5 minutes", B.rijexamen)}${book("De steenhouwer", "4 minutes", B.steen)}${desk ? book("De Elfstedentocht", "6 minutes", B.elf) + book("Het vrouwtje van Stavoren", "5 minutes", B.stavoren) + book("De witte wieven", "4 minutes", B.wieven) : ""}</div>
  ${fold("Other levels", "A1, B1, B2")}</section>`;
  const tooled = state === "tools" || state === "nomatch";
  const chips = `<div class="chips"><button type="button" class="fchip" aria-pressed="true">All shelves</button><button type="button" class="fchip" aria-pressed="false">Also reading <span class="meta">${state === "titles" ? 4 : 1}</span></button><button type="button" class="fchip" aria-pressed="false" title="De Opmaat"><span class="fchip-t nl" lang="nl">De Opmaat</span> <span class="meta">3</span></button><button type="button" class="fchip" aria-pressed="false">News <span class="meta">2</span></button><button type="button" class="fchip fchip--add">${icon("plus", 14)}New shelf</button></div>`;
  // Search, sort and select sits at the end of Your texts' title row, so it is in view on a phone too.
  const find = `<button type="button" class="icon-b lib-find" aria-label="Search, sort and select" aria-expanded="${tooled}" data-go="${tooled ? "library" : "library-tools"}" data-dir="tab">${icon("search", 18)}</button>`;
  // The tools under the chip row (V9, R4), as Read has them at origin/main. LB-16 holds a query.
  const q = state === "nomatch" ? `<div class="field field--val wd-q">${icon("search", 18)}<span lang="nl">${LIB_Q}</span></div>` : field("Title, author, note", { ic: "search" });
  const tools = tooled ? `<div class="lib-tools"><span class="tabs" role="tablist"><button type="button" role="tab" aria-selected="true">Shelves</button><button type="button" role="tab" aria-selected="false">All texts</button></span>${q}<div class="lib-tr"><span class="lbl" style="margin:0">Sort</span><span class="field field--val tw-sel" style="width:auto"><span>Last opened</span>${icon("chevron-down", 16)}</span><span class="lbl" style="margin:0">Source</span><span class="field field--val tw-sel" style="width:auto"><span>All</span>${icon("chevron-down", 16)}</span></div><a class="k-link k-link--sm">Select texts</a></div>` : "";
  const shelf = (t, books) => `<div style="margin-top:22px"><div class="sec-h"><h3 class="k-section-title${t === "De Opmaat" ? ' nl" lang="nl"' : '"'}>${t}</h3>${t === "Also reading" ? "" : `<button type="button" class="row-go" data-go="library-shelf" style="border:0;background:none;width:44px;height:32px;justify-content:end">${icon("ellipsis", 18)}${sr(`Menu of ${t === "De Opmaat" ? '<span class="nl" lang="nl">De Opmaat</span>' : t}`)}</button>`}</div><div class="shelf">${books}</div></div>`;
  const adding = state === "adding" ? `<a class="row" data-go="add-preparing" data-dir="push" style="border-top:1px solid var(--hairline)"><span class="spin"></span><span class="row-t"><b class="nl" lang="nl">Het weer van morgen</b><span>This text is being added. You can go on reading.</span></span>${go}</a>` : "";
  // Every cover of your own texts has its menu button (element 20). On a computer the menu of
  // Unit 3: Wonen is open as a popover at its button (LB-18).
  const pop = desk && state === "menu", M = { menu: "library-menu", pop: desk };
  const wonen = (o = {}) => book("Unit 3: Wonen", "2 new words", { kind: "apricot", ic: "graduation-cap", f: 0.7, ...M, ...o });
  // LB-15: a long Dutch title on a typographic and a picture cover, and a right-to-left title.
  // The app breaks them by hyphens: auto with lang="nl"; the soft hyphens stand in for that here,
  // since the Chromium the shots are taken in has no Dutch hyphenation.
  const also = state === "titles"
    ? book("Ar&shy;beids&shy;on&shy;ge&shy;schikt&shy;heids&shy;ver&shy;ze&shy;ke&shy;ring", "12 new words", { ic: "file-text", f: 0.2, ...M }) + book("حكايات من هولندا", "6 new words", { ic: "clipboard", f: 0.4, lang: "ar", ...M }) + book("Ge&shy;meen&shy;te&shy;raads&shy;ver&shy;kie&shy;zin&shy;gen in Rotterdam", "9 new words", { ...B.rotterdam, f: 0.5, ...M }) + wonen()
    : pop ? wonen({ open: true }).replace(/<\/div>$/, `${libPop("Unit 3: Wonen")}</div>`) : wonen({ open: state === "menu" });
  const none = `<div class="wd-none lib-none" role="status">${empty("search-x", `No text matches “<span lang="nl">${LIB_Q}</span>”.`, `<a class="k-link k-link--sm" data-go="library" data-dir="tab">Clear the search</a>`)}</div>`;
  const shelves = state === "nomatch" ? none : `
  ${shelf("Also reading", also)}
  ${shelf("De Opmaat", book("Unit 4: Werk", fin ? "Finished" : "2 new words", { kind: "apricot", ic: "graduation-cap", rib: fin, ...M }) + wonen() + book("Het weer", "3 new words", { kind: "apricot", ic: "file-text", ...M }))}
  ${shelf("News", book("Nieuwe brug in Rotterdam", "9 new words", { ...B.rotterdam, ...M }) + book("Op de markt", "3 new words", { ...B.opdemarkt, ...M }))}
  ${shelf("To read", book("Briefje van de buren", "4 new words", { ic: "image", ...M }) + book("Een dag in Utrecht", "4 new words", { ic: "clipboard", to: "reader-utrecht", ...M }))}`;
  const texts = `<section class="sec"><div class="sec-h"><h2 class="k-section-title">Your texts</h2>${find}</div>${chips}${tools}${adding}${shelves}</section>`;
  const earlier = `<section class="sec"><div style="border-top:1px solid var(--hairline)">${fold("Stories and news from earlier days")}</div></section>`;
  const away = state === "away" ? notice("Your server cannot be reached right now. What you read and practice is saved on this phone and syncs when it is back. You can add texts again then.") : "";
  const over = state === "menu" && !desk ? sheet(`@@T<div class="rows" style="margin-top:8px">${MENU.map(([l, ic, to]) => row(l, "", { ic, end: "", ...(to ? { to } : {}) })).join("")}</div>`, "lib-sheet", { name: "Menu of", title: "Unit 3: Wonen", nl: true })
    : state === "shelf" ? sheet(`@@T<div class="rows" style="margin-top:8px">${row("Rename", "", { ic: "pencil", end: "" })}${row("Delete shelf", "", { ic: "trash-2", end: "" })}</div>`, "", { name: "Menu of", title: "News" })
    : state === "delete" ? dialog("Delete this text?", "“<span class=\"nl\" lang=\"nl\">Unit 3: Wonen</span>” leaves your Library. The words you saved from it stay in Words.", `${btn("Cancel", "ghost", 'data-go="library" data-dir="back"')}${btn("Delete", "danger", 'data-go="library" data-dir="back"')}`) : "";
  const card = state === "update" || state === "support" ? libCard(state) : "";
  return page(libHead(state === "away"), `${away}${card}${stories}${texts}${earlier}`) + over;
}
// LB-14 (C10): De vuurtoren van Texel, finished, opened again on its bookmarked page. The
// Reader area's bar and scrub line (RD-03, RD-13), with this book's title and page.
export function libBookmark() {
  const body = `<h3 class="rx-h" lang="nl">Het licht</h3><p lang="nl">De vuurtoren staat aan de noordkant van het eiland. Hij is rood en hij is veertig meter hoog.</p><p lang="nl">Elke avond gaat het licht aan. Het licht draait rond, en de schepen op zee zien het van ver.</p><p lang="nl">Vroeger woonde er een man in de toren. Elke nacht klom hij de trap op en keek hij naar de zee.</p>`;
  return rdPhone({ bm: true, title: "De vuurtoren van Texel", body, ft: { page: 3, of: 6, ticks: [3], tip: "Page 3 of 6, bookmark" } });
}

/* ---------- The reader: the approved mock ---------- */
// which: "koe" (the open book) or "utrecht" (the text the word card is shown on). card: the word
// card's state, { snap, tab, st }.
export function reader(which = "koe", card = null) {
  // Bars down, as 0.4.7 ships it (M9): only ⋯ and the bookmark float where the bar has them, the
  // bookmark right of ⋯, and on a phone "‹ Library" and the text's title float at the left. The bars-up bar is the Reader area's.
  const top = (t) => `<div class="rd-top"><span class="rd-left"><a class="rd-back" data-go="library" data-dir="back"><span aria-hidden="true">‹</span> Library</a><span class="rd-title" lang="nl">${t}</span></span><span class="rd-float"><button type="button" class="rd-more" aria-label="Reading controls">${icon("ellipsis", 18)}</button><button type="button" class="rd-rib" aria-label="Bookmark this page" aria-pressed="false"><svg width="14" height="24" viewBox="0 0 14 24" aria-hidden="true"><path d="M.75 .75H13.25V22.5L7 18.4L.75 22.5Z"/></svg></button></span></div>`;
  const mock = `<a class="k-link" href="reader-mock.html" target="_blank" rel="noopener">Open the reader mock ${arrow}</a>`;
  if (which === "utrecht") return `<div class="rd">${top("Een dag in Utrecht")}
  <p lang="nl">Ik bel mijn zus op. Ze <button type="button" class="rd-w" data-wc-open="peek"${card && card.snap !== "closed" ? " data-sel" : ""}>woont</button> in Utrecht, een mooie stad met veel <u>grachten</u>.</p>
  <p lang="nl">Vandaag staat zij vroeg op omdat de <u>trein</u> om acht uur <u>vertrekt</u>. Ze neemt een boek mee, want de <u>reis</u> duurt lang.</p>
  <div class="rd-note">Tap <b lang="nl">woont</b> to open its word card. Drag it up and down, and at full swipe sideways between its tabs.<br>${mock}</div>
  <div class="rd-foot"><span>1 of 1</span><span>1 min left</span></div></div>${wordCard("wonen", card || { snap: "closed" })}`;
  // The stories Today opens: the one you are reading at A2, and the first day's first story.
  if (which === "bakker") return `<div class="rd">${top("De laatste bakker")}
  <p lang="nl">In het dorp is maar één bakker. Hij heet Toon en hij is zesenzestig. Al veertig jaar staat hij elke nacht om vier uur <u>op</u>.</p>
  <p lang="nl">Om zeven uur is er <u>vers</u> brood voor het hele dorp. De mensen komen het <u>halen</u> op weg naar hun werk.</p>
  <div class="rd-note">${mock}</div>
  <div class="rd-foot"><span>2 of 5</span><span>3 min left</span></div></div>`;
  if (which === "kat") return `<div class="rd">${top("De kat van iedereen")}<h2 lang="nl">De kat van iedereen</h2>
  <p lang="nl">In onze straat woont een grijze kat. Hij is groot en dik. Ik noem hem Moos.</p>
  <p lang="nl">Elke avond om zes uur zit hij voor mijn <u>deur</u>. Hij krijgt een beetje eten. Dan gaat hij weer weg.</p>
  <div class="rd-note">${mock}</div>
  <div class="rd-foot"><span>Page 1 of 3</span><span>2 min left</span></div></div>`;
  // The reader at rest (RD-01): the Reader area's frame, bars down as 0.4.7 ships it (reader.mjs).
  return rdPhone({ bars: "down" });
}

/* ---------- Words ---------- */
const W = [["de afspraak", "the appointment", "Learning", "A2"], ["verhuizen", "to move house", "Learning", "A2"], ["de gracht", "the canal", "Learning", "A2"], ["het gesprek", "the conversation", "Learning", "A2"], ["de buurman", "the neighbor", "New", "A1"], ["huren", "to rent", "Met while reading", "A2"], ["de toren", "the tower", "Known", "A1"], ["klimmen", "to climb", "Known", "A2"]];
// The sample learner's words: 1,953 known and 419 learning, as Settings says (F6).
const FILTERS = [["All", "2,435"], ["Met while reading", 30], ["New", 32], ["Learning", 419], ["Known", "1,953"], ["Ignored", 1]];
// The state chip: Learning takes the learn tone, never amber (1.10).
export const chipOf = (s) => `<span class="chip${s === "Learning" ? " chip--learn" : ""}">${s}</span>`;
// The words goal has its own name; "know" stays on the level bands (1.5, F2).
// g: the goal, its count, the bar and the met line; the A1 learner's (Stage C, WD-22) is the second.
const GOAL = ["Words for A2", "1,202 of 1,600", 0.75, "30 met while reading"];
const goalRow = (desk, g = GOAL) => `<a class="lvl${desk ? " lvl--desk" : ""}" data-go="progress" data-dir="push" style="display:grid;padding-top:0"><span class="lvl-l"><span>${g[0]}</span><b>${g[1]}</b></span>${bar(g[2], true)}<span class="meta">${g[3]}</span></a>`;
// mode: "nat" (the cards live in Vuurtoren) or "anki". card: the word card's state. select: the
// list with a box per word and the bar for the chosen words.
// stopped: the phone's sync-stopped line, on every tab page and never in the reader or a lesson (V7, R17).
// o.empty (Stage C, WD-20 to WD-22): "all" is the empty page (no words at all); "search" and
// "filter" put one sentence in the list's place, and the field and the chips stay (element 13).
// The filter frame is the learner at A1 on Monday 14 December, who has no known words yet.
export const EMPTY = {
  all: "You have no words yet. A word appears here when you tap it in a text or practice it in a lesson.",
  search: (q) => `No word matches “<span lang="nl">${q}</span>”.`,
  filter: "You have no known words.",
};
// Saved words that wait for a lesson: 3 of the 10 new ones a day are for the level's own words, so
// the lessons take 7 (Pavlo, 22 Dec). With Anki the saved words are in Anki.
const WAIT = `<p class="meta" style="margin:12px 0 0 !important">32 saved words wait for a lesson. Your lessons take 7 a day, the newest first.</p>`;
export function words(mode = "nat", card = null, select = false, stopped = false, o = {}) {
  if (o.empty === "all") return page(head("Words"), `<p class="lone">${EMPTY.all}</p>${btn("Check your level", "primary", 'data-go="words-stack" data-dir="push"')}`);
  const a1 = o.empty === "filter", q = o.empty === "search" ? "fietsenmaker" : "";
  const line = mode === "anki" ? "You study your cards in Anki. Words you add go to your Anki deck." : "";
  const rev = mode === "nat" ? row("Review", a1 ? "10 cards and 10 new words" : "22 cards and 10 new words", { to: "review", dir: "lesson" }) : "";
  const wr = ([w, m, s], i) => `<a class="wrow" data-wc-open="full">${select ? `<span class="box"${i === 4 || i === 5 ? " data-on" : ""}>${i === 4 || i === 5 ? icon("check", 13) : ""}</span>` : ""}<b lang="nl">${w}</b><span>${m}</span>${chipOf(s)}</a>`;
  const selbar = select ? `<div class="selbar"><span><b>2 words</b> to add</span><span style="display:flex;gap:8px"><a class="k-btn k-btn--ghost" data-go="words" data-dir="tab">Cancel</a><a class="k-btn k-btn--primary" data-go="words" data-dir="tab"><span class="only-nat">Add to my words</span><span class="only-anki">Add to Anki</span></a></span></div>` : "";
  const stop = stopped ? `<div class="notice sync-stop"><span>Sync stopped at 10:42. What you do is saved on this phone.</span><a class="k-link k-link--sm" data-go="settings-devices-stopped" data-dir="push">Open Your devices</a></div>` : "";
  const bands = BANDS.map(([l, n, of]) => `<div class="wd-band"><span>${l}</span><span class="bar bar--known"><i style="--f:${(n / of).toFixed(3)}"></i></span><span>${n} of ${of}</span></div>`).join("");
  const on = a1 ? 4 : 0;
  // An empty list: a 20 px muted icon, the sentence and one quiet way back to every word.
  const none = q ? empty("search-x", EMPTY.search(q), `<a class="k-link k-link--sm" data-go="words" data-dir="tab">Clear the search</a>`)
    : a1 ? empty("list-filter", EMPTY.filter, `<a class="k-link k-link--sm" data-go="words" data-dir="tab">Show all words</a>`) : "";
  const list = none ? `<div class="wd-none" role="status">${none}</div>`
    : `<div class="sec-h list-h"><span class="meta">2,435 words</span><span class="list-acts">${select ? "" : `<a class="k-link k-link--sm" data-go="words-select" data-dir="tab">Select words</a>`}<button type="button" class="icon-b" aria-label="Menu of the word list">${icon("ellipsis", 18)}</button></span></div>
  <div class="rows"${select ? " data-select" : ""}>${W.map(wr).join("")}</div>`;
  // The A1 learner's levels: no known words yet, so the fold is left out with the list.
  const lv = a1 ? "" : `<section class="sec"><button type="button" class="fold" data-fold aria-expanded="false">${icon("chevron-right", 16)}Levels <span class="meta">1,953 known in 10 bands</span></button><div class="folded"><div style="padding-top:8px">${bands}</div></div></section>`;
  return page(head("Words", { line }), `${stop}${mode === "anki" ? "" : goalRow(false, a1 ? ["Words for A1", "12 of 800", 0.015, "7 met while reading"] : GOAL)}
  ${rev}${mode === "anki" ? "" : row("Sort new words", a1 ? "763 new words to sort" : "486 new words to sort", { to: "words-stack" })}
  ${mode === "nat" && !a1 ? WAIT : ""}<div style="margin:20px 0 12px">${q ? `<div class="field field--val wd-q">${icon("search", 18)}<span lang="nl">${q}</span></div>` : field("Search your words", { ic: "search" })}</div>
  <div class="chips"${on ? " data-scrolled" : ""}>${FILTERS.map(([f], i) => `<button type="button" class="fchip" aria-pressed="${i === on}">${f}</button>`).join("")}</div>
  <div class="rows" style="margin-top:10px">${row("Check your level", "Mark the words you know already, many at once.", { to: "words-stack" })}</div>
  ${list}
  ${lv}`) + selbar + (o.empty ? "" : wordCard("afspraak", card || { snap: "closed" }));
}
// Words on a computer, with the app's three columns: the filters with their counts, the levels and
// the texts; the list with a box per word; the word's card beside the list.
// The bands count known words and add up to the 1,953 known.
const BANDS = [["<b class='lv'>A1</b> 1 to 500", 486, 500], ["<b class='lv'>A1</b> 501 to 1,000", 452, 500], ["<b class='lv'>A2</b> 1,001 to 1,500", 352, 500], ["<b class='lv'>A2</b> 1,501 to 2,000", 247, 500], ["<b class='lv'>B1</b> 2,001 to 2,500", 196, 500], ["<b class='lv'>B1</b> 2,501 to 3,000", 112, 500], ["<b class='lv'>B1</b> 3,001 to 3,500", 58, 500], ["<b class='lv'>B2</b> 3,501 to 4,000", 28, 500], ["<b class='lv'>B2</b> 4,001 to 4,500", 15, 500], ["<b class='lv'>B2</b> 4,501 to 4,930", 7, 430]];
const TEXTS = [["De verloren fiets", 3], ["Briefje van de buren", 4], ["Nieuwe brug in Rotterdam", 9], ["Unit 3: Wonen", 2], ["Unit 4: Werk", 2], ["Een dag in Utrecht", 4]];
// failed: the card in the panel did not load (WD-25). empty: no words at all (WD-27), the empty
// page of element 13 in the main column, with no columns.
// sheet (CP-05): under 760 px of content Words has one column, and the chosen word's card opens
// as the phone's sheet over the page; the side panel is not drawn.
export function wordsDesk({ tip = false, failed = false, empty = false, sheet = false } = {}) {
  if (empty) return `<div class="page wd wd--empty">${head("Words")}<p class="lone">${EMPTY.all}</p>${btn("Check your level", "primary", 'data-go="words-stack" data-dir="push"')}</div>`;
  const C = wordCard("afspraak", { side: true, ...(failed ? { st: "failed" } : {}) });
  const flt = FILTERS.map(([f, n], i) => `<button type="button" class="wd-f"${i === 0 ? " data-on" : ""}><span>${f}</span><span>${n}</span></button>`).join("");
  const bands = BANDS.map(([l, n, of]) => `<div class="wd-band"><span>${l}</span><span class="bar bar--known"><i style="--f:${(n / of).toFixed(3)}"></i></span><span>${n} of ${of}</span></div>`).join("");
  const texts = TEXTS.map(([t, n]) => `<button type="button" class="wd-f"><span lang="nl">${t}</span><span>${n}</span></button>`).join("");
  // From 760 to 1099 px of content (V1): the filters are a chip row with their counts, and Levels and From texts are two folds.
  const chips = `<div class="chips wd-chips">${FILTERS.map(([f, n], i) => `<button type="button" class="fchip" aria-pressed="${i === 0}">${f} <span class="meta">${n}</span></button>`).join("")}</div>`;
  const fold = (t, m) => `<button type="button" class="fold" data-fold aria-expanded="false">${icon("chevron-right", 16)}${t} <span class="meta">${m}</span></button>`;
  const mid = `<div class="wd-mid">${chips}${fold("Levels", "1,953 known in 10 bands")}${fold("From texts", "6 texts")}</div>`;
  const list = W.concat([["de reis", "the journey", "Learning", "A2"], ["vertrekken", "to depart", "Met while reading", "A2"], ["de trein", "the train", "Known", "A1"], ["meenemen", "to take along", "New", "A2"], ["de stad", "the city", "Known", "A1"], ["de zus", "the sister", "Known", "A1"]]).map(([w, m, s, lv], i) => `<div class="wd-row"${i === 0 && sheet !== "closed" ? " data-on" : ""}><span class="box"></span><span class="wd-w"><b lang="nl">${w}</b><span>${m}</span></span><span class="meta">${lv}</span>${chipOf(s)}</div>`).join("");
  // J and K move the chosen word up and down the list while focus is in the list or the word panel
  // (V29, C20; review 10, I8: a one-letter key that is always on fails WCAG 2.1.4).
  const nb = (ic, t, k) => `<button type="button" class="icon-b" aria-label="${t}" aria-keyshortcuts="${k}" title="${t} (${k})">${icon(ic, 16)}</button>`;
  return `<div class="page wd">${head("Words")}<div class="wd-grid">
  <aside class="wd-side">${goalRow(true)}
  <div class="wd-go">${row("Review", "22 cards and 10 new words")}${row("Sort new words", "486 new words to sort")}${WAIT}</div>
  <div class="wd-wide"><h2 class="k-section-title wd-h">Your words</h2>${flt}
  <div class="sec-h wd-h"><h2 class="k-section-title">Levels</h2>${link("Check your level", "", true)}</div>${bands}
  <h2 class="k-section-title wd-h">From texts</h2>${texts}</div>${mid}</aside>
  <div class="wd-list"><div class="wd-top">${field("Search all words or meanings", { ic: "search" })}<span class="k-btn k-btn--secondary">Columns</span></div><div class="sec-h" style="margin:14px 0 6px"><h2 class="k-section-title">All words</h2><span class="meta">2,435 words</span></div><div class="rows">${list}</div></div>
  <div class="wd-card"><div class="wd-nav"><span class="meta">All words, 1 of 2,435</span><span class="wd-chev">${nb("chevron-up", "Previous word", "K")}${nb("chevron-down", "Next word", "J")}${tip ? `<span class="tip" aria-hidden="true">Next word (J)</span>` : ""}</span></div>${sheet ? "" : C}</div></div></div>${sheet ? wordCard("afspraak", { snap: sheet === "closed" ? "closed" : "full" }) : ""}`;
}
const STACK0 = ["de vergadering", "the meeting", "De <u>vergadering</u> begint om negen uur."];
// done (WD-26, R17): the last card is sorted. "All new words are sorted." stands where the cards
// were, the two answers are dimmed and off, the count is 0 and Undo still steps back.
// desk (WD-28): the same page beside the sidebar, the card and its answers at most 440 px, centered.
export function wordStack({ done = false, desk = false } = {}) {
  // The card is centered between the head and the two answers; the answers and Undo stay at the bottom, where the thumb is.
  const off = done ? ' aria-disabled="true"' : "";
  return `<div class="page page--stack${desk ? " page--stack-desk" : ""}"${done ? " data-done" : ""}>${head("Sort new words", { back: ["Words", "words"], line: "Say which words you know already, so they are not taught again. Swipe right for “I\u00a0know\u00a0it”, left for “Keep\u00a0learning”." })}<div class="stack-zone"><div class="stack"><p class="stack-done" data-stack-done${done ? ' role="status"' : " hidden"}>All new words are sorted.</p><div class="stack-card stack-card--under" data-under${done ? " hidden" : ""}></div><div class="stack-card" data-stack${done ? " hidden" : ""}><span class="stack-say stack-say--l" aria-hidden="true">Keep learning</span><span class="stack-say stack-say--r" aria-hidden="true">I know it</span><span class="chip">A2</span><span class="stack-w">${pw("b", STACK0[0])}</span><span class="meta" data-m>${STACK0[1]}</span><p class="cr-q stack-s" lang="nl" data-s>${STACK0[2]}</p><span class="meta"><span class="only-nat">Not in your words</span><span class="only-anki">Not in Anki</span></span></div></div>
  <div class="ld-acts" style="margin:20px 0 10px"><a class="k-btn k-btn--secondary k-btn--lg" data-stack-b="-1" aria-keyshortcuts="ArrowLeft"${off}>${icon("arrow-left", 16)}Keep learning</a><a class="k-btn k-btn--secondary k-btn--lg" data-stack-b="1" aria-keyshortcuts="ArrowRight"${off}>I know it${icon("arrow-right", 16)}</a></div>
  <div class="lc-act" style="justify-content:space-between;margin-top:0"><a class="k-link k-link--sm" data-undo>${icon("undo-2", 14)}Undo</a><span class="meta" data-stack-line><span data-stack-n data-n="${done ? 0 : 486}">${toGo(done ? 0 : 486, "word", "words")}</span></span></div></div></div>${wordCard("vergadering", { snap: "closed" })}`;
}
export function textWords(err = false, menu = false) {
  // An error page: the error is the title, one sentence, the filled way back (1.8).
  if (err) return page(head("This text was not found", { back: ["Library", "library"] }), `<p class="lone">It may have been deleted.</p>${btn("Back to Library", "primary", 'data-go="library" data-dir="back"')}`);
  const both = (n, a) => `<span class="only-nat">${n}</span><span class="only-anki">${a}</span>`;
  const sel = (t) => `<span class="field field--val tw-sel"><span>${t}</span>${icon("chevron-down", 16)}</span>`;
  const r = (w, m, st, s, act) => `<div class="tw"><div class="tw-h"><b lang="nl">${w}</b><span class="chip">${st}</span></div><span class="meta">${m}</span><p class="cr-q" lang="nl">${s}</p>${sel(act)}</div>`;
  // The head's menu holds what you can do with the whole text; the bar at the bottom holds the deck and Apply.
  const more = `<a class="ph-more" data-go="text-words-menu" data-dir="sheet" aria-label="Menu of Words from this text">${icon("ellipsis", 20)}</a>`;
  const sh = menu ? sheet(`@@T<div class="rows" style="margin-top:8px">${row("Talk about it", "", { ic: "messages-square", to: "talk-chat" })}${row("Practice these words", "", { ic: "dumbbell", to: "lesson", dir: "lesson", a: " data-extra" })}${row("Open in Words", "", { ic: "languages", to: "words", dir: "tab" })}</div>`, "", { name: "Menu of", title: "Words from this text" }) : "";
  return page(head("Words from this text", { back: ['<span class="nl" lang="nl">Een dag in Utrecht</span>', "reader-utrecht"], line: "Choose what to do with each word, then press Apply.", right: more }), `
  <div class="rows" style="margin:0 0 18px">${r("gracht", "the canal", both("Not in your words", "Not in Anki"), "Ze woont in Utrecht, een mooie stad met veel <u>grachten</u>.", both("Add to my words", "Add to Anki"))}${r("vertrekken", "to depart", both("Not in your words", "Not in Anki"), "Vandaag staat zij vroeg op omdat de trein om acht uur <u>vertrekt</u>.", both("Add to my words", "Add to Anki"))}${r("meenemen", "to take along", both("In your words: new", "In Anki: new"), "Ze <u>neemt</u> een boek <u>mee</u>, want de reis duurt lang.", both("Learn next", "Learn next in Anki"))}${r("de reis", "the journey", both("In your words: suspended", "In Anki: suspended"), "Ze neemt een boek mee, want de <u>reis</u> duurt lang.", "Turn the card on and learn next")}${r("Utrecht", "a city", both("Not in your words", "Not in Anki"), "Ze woont in <u>Utrecht</u>, een mooie stad met veel grachten.", "Skip")}</div>`) + `<div class="selbar tw-bar"><div class="set-r"><span class="meta">New cards go to</span>${sel("Reading")}</div>${btn("Apply 4 actions", "primary k-btn--lg k-btn--block", 'data-go="reader-utrecht" data-dir="back"')}</div>${sh}`;
}

/* ---------- Practice: by choice ---------- */
// weak (Stage C, MR-50 and MR-51, G22): the weak topic's slip shows only when its session would
// have its five exercises. "checking": an invisible copy holds its place, so nothing under it moves
// when the answer comes; "gone": the topic is not ready, and the slips after it close the gap.
export function practice(open = false, weak = "") {
  const g = (t, lk, to, body) => sec(t, body, lk ? link(lk, `data-go="${to}" data-dir="tab"`, true) : "");
  const gs = (t, st, f, hold = false) => `<a class="slip${hold ? " slip--wait" : ""}"${hold ? ' aria-hidden="true" tabindex="-1"' : ""} data-go="grammar-topic" data-dir="push" style="min-height:92px"><span class="slip-h"><span class="slip-t">${t}</span></span><span><span class="meta">${st}</span>${f ? `<span class="bar bar--known" style="display:block;margin-top:6px"><i style="--f:${f}"></i></span>` : ""}</span></a>`;
  const ex = (t, to) => `<a class="row" data-go="${to}" data-dir="lesson" style="min-height:52px"><span class="row-t"><b>${t}</b></span>${go}</a>`;
  const opts = `<section class="sec"><button type="button" class="fold fold--sub" data-fold aria-expanded="${open}">${icon("chevron-right", 16)}Practice options <span class="meta">These are the exercises a lesson uses.</span></button><div class="folded"${open ? " data-open" : ""}><div><div class="rows" style="border-top:0">${set("Choose the meaning", sw(true), "You see the Dutch word and choose its meaning.")}${set("Write the Dutch word", sw(true), "You see the meaning and write the Dutch word.")}${set("Verb and word forms", sw(true))}${set('<span class="nl" lang="nl">de</span> or <span class="nl" lang="nl">het</span>', sw(true))}${set("Listening", sw(true))}${set("Use AI for extra practice sentences", sw(false), "This needs your AI key. Add it in Settings → AI settings.")}</div><p class="meta" style="margin-top:10px">Sound and movement are in ${`<a class="inl" data-go="settings-words" data-dir="push">Settings → Cards and new words</a>`}.</p></div></div></section>`;
  return page(head("Practice", { line: `Practice anything you like here.<span class="only-nat"> Your lessons for today are on Today.</span>` }), `<a class="row only-nat" data-go="today" data-dir="tab" style="border-top:0;padding-top:0"><span class="row-ic">${icon("lighthouse", 20)}</span><span class="row-t"><b data-today-line>40 to practice today</b><span>Open Today</span></span>${go}</a>
  ${g("Words", "All your words", "words", `<div class="only-nat"><div class="slips">${SLIP.more}${SLIP.miss}${SLIP.met}</div></div><div class="only-anki"><div class="slips">${SLIP.miss}${SLIP.met}</div></div>`)}
  ${g("Grammar", "All grammar topics", "grammar", `<div class="slips">${gs("Separable verbs", "69% right", 0.69)}${gs("The perfect tense", "64% right", 0.64)}${gs("Subordinate clauses", "Not practiced yet")}</div>${weak === "gone" ? "" : `<div class="slips slips--weak">${gs("Adjective endings (the -e rule)", "3 misses this week, 55% right", 0.55, weak === "checking")}</div>`}`)}
  ${g("Exercises", "", "", `<div class="rows">${ex('<span class="nl" lang="nl">de</span> or <span class="nl" lang="nl">het</span>?', "l-dehet")}${ex("Put the words in order", "l-order")}${ex("Fill in the missing word", "l-fill")}${ex("Write what you hear", "l-listen")}${ex("Say this sentence", "l-say")}</div>`)}
  ${g("Games", "", "", `<div class="slips"><a class="slip" data-go="l-pairs" data-dir="lesson" style="min-height:72px"><span class="slip-t">Match the pairs</span></a></div>`)}${opts}`);
}

/* ---------- Progress, the route, the check ---------- */
// Twelve Monday-to-Sunday weeks, from 28 September. This week is Monday 14 and Tuesday 15 December
// so far: Monday's 30 cards and 18 exercises, today's not yet counted (F7). A normal day is
// 22 cards, 10 new words and 8 grammar exercises; on Monday 30 cards were reviewed. With words in Anki
// no day is planned, so the practice weeks are the exercises they start themselves (learner table).
const WEEKS = {
  reviews: [126, 138, 152, 160, 147, 171, 176, 158, 181, 188, 184, 30],
  practice: [72, 84, 90, 96, 88, 102, 108, 96, 108, 108, 102, 18],
  practiceAnki: [24, 30, 28, 36, 30, 40, 36, 32, 44, 40, 38, 6],
  reading: [9, 9, 6, 12, 7, 9, 13, 20, 17, 17, 18, 3],
  // After a broken run, Sunday 13 December was missed, so the eleventh week (7 to 13 December) is
  // Sunday's day of work less: 30 cards, 18 practice items and 3 pages (learner table).
  reviewsBroken: [126, 138, 152, 160, 147, 171, 176, 158, 181, 188, 154, 30],
  practiceBroken: [72, 84, 90, 96, 88, 102, 108, 96, 108, 108, 84, 18],
  readingBroken: [9, 9, 6, 12, 7, 9, 13, 20, 17, 17, 15, 3],
  // Of the cards added since 28 September, the ones you know today, by the end of each week. The
  // cards added this week are not known yet, so the last week adds none (learner table).
  known: [62, 124, 185, 245, 303, 358, 410, 452, 487, 514, 533, 533],
};
const fmtN = (n) => n.toLocaleString("en-US");
// Each chart says its numbers in one hidden sentence (1.24); its axis labels do not wrap (E21).
// The twelve weeks start on Monday 28 September, so the twelfth is this week so far: it is drawn
// as a dashed outline, the mock's mark for what is not finished, and its label says so (review
// I4). The bars are an ink tint; green stays for known words and mastered grammar (review M6).
// d = null: an empty chart on the first day (E13). It keeps its title and a dashed plot with no
// bars, so nothing grows (I1 plays only with data, motion I15).
const chart = (t, d, unit, cls = "") => {
  if (!d) return `<div class="chart chart--empty ${cls}"><h3 class="chart-t">${t}</h3><div class="chart-b" aria-hidden="true"></div></div>`;
  const mx = Math.max(...d), sum = d.reduce((a, b) => a + b, 0), past = d.slice(0, -1), last = d[d.length - 1];
  return `<div class="chart ${cls}"><h3 class="chart-t">${t}</h3><p class="sr">${t} for 12 weeks, from ${fmtN(Math.min(...past))} to ${fmtN(Math.max(...past))} ${unit}; this week so far ${last}.</p><div class="chart-b" data-chart aria-hidden="true">${d.map((v, i) => `<i style="--h:${(v / mx).toFixed(3)}"${i === d.length - 1 ? " data-now" : ""}></i>`).join("")}</div><p class="chart-x" aria-hidden="true"><span>28 Sep</span><span>${fmtN(sum)} in 12 weeks</span><span>This week so far: ${last}</span></p></div>`; };
// Cards added since 28 September that you know today (review C4): a zero baseline, one point at
// the start and one at the end of each of the twelve weeks, and the series' own end value.
const knownChart = () => {
  const d = [0, ...WEEKS.known], mx = 533, pts = d.map((v, i) => `${((i * 300) / 12).toFixed(1)} ${(96 - (v / mx) * 86).toFixed(1)}`);
  return `<div class="chart"><h3 class="chart-t">Cards added in the last 12 weeks that you know today</h3><p class="sr">From 28 September, 533 of the cards added are known today.</p><svg class="chart-l" viewBox="0 0 300 96" preserveAspectRatio="none" aria-hidden="true"><path class="cl-a" d="M0 96L${pts.join("L")}V96Z"/><path class="cl-l" pathLength="1" d="M${pts.join("L")}"/></svg><p class="chart-x" aria-hidden="true"><span>28 Sep</span><span>Today: 533</span></p></div>`;
};
const MONTH = (d, i) => (i === 0 ? "30 November" : `${d} December`);
// The empty charts' one line (E13, texts page PR-T1).
const FIRST_WEEK = "Your first week shows here as you study.";
const LETTERS = ["M", "T", "W", "T", "F", "S", "S"].map((l) => `<span class="cal-l">${l}</span>`).join("");
// kind: "" the sample learner on Tuesday 15 December; "broken" (or true) after a broken run: 2 to 11
// December counted, 12 December was the free day, 13 December was missed and Monday 14 December
// counted, so the run is 1 and the big number is the 11 days that counted this month (V23, S4,
// learner table); "anki" the words live in Anki: only Grammar and Reading are goals, with the line and
// the button in place of the words goal; no words by skill, no Reviews per week, and no stamp, since
// a level is not marked as reached (decision 197); "first" the learner at A1 on their first day, Thursday 10
// December, before the first lesson: every chart is empty, the calendar and its key show today
// only, and no postcard link (E12, section 5). With no day counted yet the big number hides (a zero
// row hides, section 7) and the title says what the calendar holds. "pc" and "broken-pc": the same
// page with last week's postcard open over it (PR-16).
// Last week's postcard is mounted in the page as a sheet, closed: the link under Days in a row
// opens it over the page where it is, so the scroll and the focus stay (R21, review I3).
export function progress(kind = "") {
  if (kind === true) kind = "broken";
  const pcOpen = kind.endsWith("pc"); if (pcOpen) kind = kind.replace(/-?pc$/, "");
  // "off" (Pavlo, 22 Dec): Days in a row is off in Settings, so the days that counted this month show
  // and the calendar has no free day.
  const off = kind === "off", broken = off || kind === "broken", first = kind === "first", anki = kind === "anki";
  const goal = (l, n, of, f) => `<div class="goal"><span>${l}</span><b>${n}</b><span>${of}</span><span class="bar bar--known" style="display:block"><i style="--f:${f}"></i></span></div>`;
  // The ladder has no signal icons: the bar shows the level (V18). Its "this week" lines come from
  // the time each word reached its rung (word_rung, learner table). On the first day the rows keep
  // their 0 and have no bar, since the plate above already draws the empty goals (review M3).
  const lad = (name, on, n, f, wk) => `<div class="lad"><span>${name}${wk ? `<small>${wk} this week</small>` : ""}</span>${f == null ? `<span class="meta">With AI</span><span></span>` : `${first ? "<span></span>" : bar(f, true)}<b>${n}</b>`}</div>`;
  const cal = [];
  // 30 November was that week's free day and 1 December was missed, so the run of 13 starts on
  // 2 December. Saturday 12 December is the free day of the week the postcard shows. On the first
  // day, Thursday 10 December, the days before it are no days of the learner's, so only today has
  // a mark.
  const NAME = { d: "a day that counts", f: "your free day", t: "today", "": "" };
  [30, ...Array.from({ length: 31 }, (_, i) => i + 1)].forEach((d, i) => {
    const day = i === 0 ? 0 : d;
    const s = first ? (day === 10 ? "t" : "") : i === 0 || day === 12 ? (off ? "" : "f") : broken ? ((day >= 2 && day <= 11) || day === 14 ? "d" : day === 15 ? "t" : "") : day >= 2 && day <= 14 ? "d" : day === 15 ? "t" : "";
    cal.push(`<span${s === "t" ? " data-t" : ""}>${s ? sun(s) : ""}<small aria-hidden="true">${d}</small><span class="sr">${MONTH(d, i)}${NAME[s] ? ", " + NAME[s] : ""}</span></span>`);
  });
  // A2: 17 squares, 9 mastered (one of them new since the last visit, R11). A1 on the first day:
  // 13 squares, none practiced yet, so the key keeps only Not practiced yet (a zero row hides).
  const gb = (first ? [..."nnnnnnnnnnnnn"] : [..."mmmmmmmmm", ..."pppppp", ..."nn"]).map((s, i) => `<i data-s="${s}"${!first && i === 8 ? " data-new" : ""}></i>`).join("");
  const gkey = first ? `<span><i class="sw-k" data-k="n"></i>Not practiced yet 13</span>` : `<span><i class="sw-k" data-k="m"></i>Mastered 9</span><span><i class="sw-k" data-k="p"></i>In progress 6</span><span><i class="sw-k" data-k="n"></i>Not practiced yet 2</span>`;
  const added = first
    ? `<div class="chart chart--empty"><h3 class="chart-t">Cards added in the last 12 weeks that you know today</h3><p class="chart-none">${FIRST_WEEK}</p><div class="chart-b" aria-hidden="true"></div></div>`
    : knownChart();
  const r = first ? DAYS.first.route : ROUTE;
  const plate = anki
    ? `<div class="plate" style="padding-bottom:20px"><div class="sec-h" style="margin-bottom:6px;flex-wrap:wrap"><h2 class="plate-title">${DAYS.anki.to}</h2>${link("Your route", 'data-go="route" data-dir="push"', true)}</div>
  <div class="route-row" data-route>${routeStrip({ stops: DAYS.anki.route.stops, width: 340, f: DAYS.anki.route.f })}</div>
  <div class="goals" data-two>${goal("Grammar", "9", "of 17 topics", 0.53)}${goal("Reading", "2,350", "of 5,000 words", 0.47)}</div>
  ${moveWords()}
  <div class="stamps"><span class="stamp-slot">A1</span><span class="stamp-slot">A2</span><span class="stamp-slot">B1</span><span class="stamp-slot">B2</span></div></div>`
    : first
    ? `<div class="plate" style="padding-bottom:20px"><div class="sec-h" style="margin-bottom:6px;flex-wrap:wrap"><h2 class="plate-title">${DAYS.first.to}</h2>${link("Your route", 'data-go="route" data-dir="push"', true)}</div>
  <div class="route-row" data-route>${routeStrip({ stops: r.stops, width: 340, f: r.f })}</div>
  <div class="goals">${goal("Words for A1", "0", "of 800", 0)}${goal("Grammar", "0", "of 13 topics", 0)}${goal("Reading", "0", "of 2,000 words", 0)}</div>
  <p class="goal-next">You have 800 A1 words left to understand.</p>
  <div class="stamps"><span class="stamp-slot">A1</span><span class="stamp-slot">A2</span><span class="stamp-slot">B1</span><span class="stamp-slot">B2</span></div></div>`
    : `<div class="plate" style="padding-bottom:20px"><div class="sec-h" style="margin-bottom:6px;flex-wrap:wrap"><h2 class="plate-title">${DAYS.nat.to}</h2>${link("Your route", 'data-go="route" data-dir="push"', true)}</div>
  <div class="route-row" data-route>${routeStrip({ stops: ROUTE.stops, width: 340, f: ROUTE.f })}</div>
  <div class="goals">${goal("Words for A2", "1,202", "of 1,600", 0.75)}${goal("Grammar", "9", "of 17 topics", 0.53)}${goal("Reading", "2,350", "of 5,000 words", 0.47)}</div>
  <p class="goal-next">398 to go: 250 A1 words to build, 148 A2 words to understand.</p>${link("Practice building A1 words", 'data-go="lesson" data-dir="lesson" data-extra', true)}
  <div class="stamps">${stamp({ lv: "A1", name: "Westkapelle", date: "2 NOV 2026", size: 68 })}<span class="stamp-slot">A2</span><span class="stamp-slot">B1</span><span class="stamp-slot">B2</span></div></div>`;
  const ladder = first
    ? `${lad("Understand", 1, "0", 0)}${lad("Build", 2, "0", 0)}${lad("Write", 3, "0", 0)}${lad("Use", 4)}`
    : `${lad("Understand", 1, "2,104", 0.864, "+14")}${lad("Build", 2, "904", 0.371, "+9")}${lad("Write", 3, "236", 0.097, "+3")}${lad("Use", 4)}`;
  // Days in a row keeps one place on a computer, the top of the right column (review M4).
  const days = first
    ? sec("Days that counted in December", `<div class="cal">${LETTERS}${cal.join("")}</div><p class="keyline"><span>${sun("t")} Today</span></p>`)
    : sec(broken ? "Days that counted in December" : "Days in a row", `<p class="cal-h">${broken ? 11 : 13}<small>days</small></p><div class="cal" style="margin-top:12px">${LETTERS}${cal.join("")}</div><p class="keyline"><span>${sun("d")} A day that counts</span>${off ? "" : `<span>${sun("f")} Your free day</span>`}<span>${sun("t")} Today</span></p><button type="button" class="k-link k-link--sm" data-pc-sheet aria-haspopup="dialog">Last week's postcard ${arrow}</button>`);
  // With Anki the Reviews chart is left out, not drawn empty (spec 4.7). On the first day the
  // three charts sit under one line, said once for the section (E13, texts page PR-T1).
  const weeks = first
    ? sec("Each week", `<p class="chart-none">${FIRST_WEEK}</p><div class="charts">${chart("Reviews per week", null, "cards")}${chart("Practice per week", null, "practice items")}${chart("Reading per week", null, "pages")}</div>`)
    : sec("Each week", `<div class="charts">${anki ? "" : chart("Reviews per week", broken ? WEEKS.reviewsBroken : WEEKS.reviews, "cards", "only-nat")}${chart("Practice per week", anki ? WEEKS.practiceAnki : broken ? WEEKS.practiceBroken : WEEKS.practice, "practice items")}${chart("Reading per week", broken ? WEEKS.readingBroken : WEEKS.reading, "pages")}</div>`);
  const hd = head("Progress", { back: ["Today", "today"] });
  const body = `${plate}
  ${anki ? "" : sec("Words", `<div class="ladder rows">${ladder}</div>${added}`, link("All your words", 'data-go="words" data-dir="tab"', true))}
  ${days.replace('<section class="sec">', '<section class="sec sec--days">')}
  ${weeks}
  ${sec(first ? "Grammar at A1" : "Grammar at A2", `<div class="gboard">${gb}</div><p class="keyline">${gkey}</p>`, link("All topics", 'data-go="grammar" data-dir="push"', true))}
  ${first ? "" : sec("Reading", `<div class="shelf">${book("De vuurtoren van Texel", "Finished", { ...B.texel, rib: true })}${book("De laatste bakker", "3 minutes left", { ...B.bakker, f: 0.55, to: "reader-bakker" })}</div>`)}`;
  return page(hd, body) + (first ? "" : postcard(pcOpen, broken ? "broken" : "", { sheet: true }));
}
// The route's stops, south to north (art.mjs STOPS), with the line under each.
// kind: "" the sample learner on the way to A2; "end" the route's end: B2 reached, every
// lighthouse lit and no next stop, so the map has no "you are here" (section 5, PR-T2); "b1" a
// learner placed at B1 on 7 December 2026 (S39): A1 and A2 read "You started at a higher level.", their lighthouses lit,
// since a learner placed at B1 knows them (ruling 2). "desk": the sample learner on a computer, the
// map and the stops side by side (section 6).
// A stamped stop carries its stamp at the end of its row (review I5). The check's link is in no row
// here: it shows on a stop only once its three goals are done (S40, ruling 5). The dates are the
// learner table's (A2 stamped 9 February 2027, B1 14 September 2027, B2 3 June 2028, each by its
// check); on the route's end it is 2028, so only B2's date has no year (PR-T5).
// "done": the sample learner on 1 February 2027, when A2's three goals are done (S36, S38): A2 is
// lit, the check is open from its row, B1 is open, and the learner stays at A2 until the check or
// Go on (spec 4.8's stop-done). The check's pages go back here.
export function route(kind = "") {
  const end = kind === "end", b1 = kind === "b1", desk = kind.endsWith("desk"), anki = kind.startsWith("anki"), done = kind === "done";
  const states = end ? [{ state: "lit" }, { state: "lit" }, { state: "lit" }, { state: "lit" }]
    : done ? [{ state: "lit" }, { state: "lit" }, { state: "next" }, { state: "later" }]
    : b1 ? [{ state: "lit" }, { state: "lit" }, { state: "next" }, { state: "later" }]
    : [{ state: "lit" }, { state: "next" }, { state: "later" }, { state: "later" }];
  const w = desk ? 560 : 380;
  const m = coastMap({ width: w, states, f: end ? 1 : b1 ? 0.18 : done ? 0 : 0.62, labels: "full" });
  const st = (lv, name, date) => `<span class="stop-st">${stamp({ lv, name, date, size: 52 })}<span class="sr">Stamped</span></span>`;
  const stop = (lv, name, line, a = "", act = "") => `<div class="stop"${a}><span class="stop-lv">${lv}</span><span class="row-t"><b lang="nl" style="font-weight:500">${name}</b><span>${line}</span></span>${act}</div>`;
  // About how long each goal still takes, from the learner's own pace after 8 weeks (Pavlo, 22 Dec).
  // Words in Anki: Grammar and Reading only, and the line with the button in place of the words goal.
  const times = anki ? `<div class="rt"><ul><li><span>Grammar<small>9 of 17 topics</small></span><b>about 1 to 2 months</b></li><li><span>Reading<small>2,350 of 5,000 words</small></span><b>about 1 month</b></li></ul><p>This is an estimate.</p>${moveWords()}</div>` : `<div class="rt"><ul><li><span>Words for A2<small>1,202 of 1,600</small></span><b>about 2 to 4 months</b></li><li><span>Grammar<small>9 of 17 topics</small></span><b>about 1 to 2 months</b></li><li><span>Reading<small>2,350 of 5,000 words</small></span><b>about 1 month</b></li></ul><p>At your pace so far, you reach the A2 goals in about 2 to 4 months. This is an estimate.</p></div>`;
  const rows = done
    ? `${stop("A1", "Westkapelle", "You reached it on 2 November 2026.", "", st("A1", "Westkapelle", "2 NOV 2026"))}${stop("A2", "Scheveningen", "Its goals are done, and you can take the check.", " data-next", link("The A2 check", 'data-go="check" data-dir="push"', true))}${stop("B1", "Egmond aan Zee", "It is open to you now.")}${stop("B2", "Terschelling", "It comes after B1.")}`
    : end
    ? `${stop("A1", "Westkapelle", "You reached it on 2 November 2026.", "", st("A1", "Westkapelle", "2 NOV 2026"))}${stop("A2", "Scheveningen", "You reached it on 9 February 2027.", "", st("A2", "Scheveningen", "9 FEB 2027"))}${stop("B1", "Egmond aan Zee", "You reached it on 14 September 2027.", "", st("B1", "Egmond aan Zee", "14 SEP 2027"))}${stop("B2", "Terschelling", "You reached it on 3 June.", "", st("B2", "Terschelling", "3 JUN 2028"))}`
    : b1
      ? `${stop("A1", "Westkapelle", "You started at a higher level.", " data-skip")}${stop("A2", "Scheveningen", "You started at a higher level.", " data-skip")}${stop("B1", "Egmond aan Zee", "You are on your way here.", " data-next")}${stop("B2", "Terschelling", "It comes after B1.")}`
      : `${anki ? stop("A1", "Westkapelle", "You started at a higher level.", " data-skip") : stop("A1", "Westkapelle", "You reached it on 2 November.", "", st("A1", "Westkapelle", "2 NOV 2026"))}${stop("A2", "Scheveningen", "You are on your way here.", " data-next")}${times}${stop("B1", "Egmond aan Zee", "It comes after A2.")}${stop("B2", "Terschelling", "It comes after B1.")}`;
  // The sea names are Dutch (1.23, 1.15). At the route's end B2's beam reaches past the map's top,
  // so the map shows 12 px more sea above (review M11).
  let map = m.svg.replace(/<text class="cm-water"/g, '<text class="cm-water" lang="nl"');
  if (end) map = map.replace(`viewBox="0 0 ${w} ${m.height}" width="${w}" height="${m.height}"`, `viewBox="0 -12 ${w} ${m.height + 12}" width="${w}" height="${m.height + 12}"`);
  const hd = head("Your route", { back: ["Progress", "progress"], line: end ? "You reached B2." : "Your route has four lighthouses on the Dutch coast, from A1 to B2." });
  if (desk) return page(hd, `<div class="route-dk">${map}<div class="rows">${rows}</div></div>`);
  return page(hd, `${map}
  <div class="rows" style="margin-top:16px">${rows}</div>`);
}
// The check's Reading part: one text of 120 to 170 words with its five questions on one page, under
// the check's own head line (S40, spec 4.9, review I6). The frame shows the first question
// answered. Listening and Words and grammar keep the lesson's one-question card.
const CK_TEXT = "Café De Haven staat aan de haven van Harlingen. Het café is open van acht uur 's ochtends tot zes uur 's avonds. In de ochtend komen veel vissers voor een kop koffie. Ze zitten graag aan het raam, want dan zien ze de boten. Op zaterdag is het café heel druk, omdat er dan markt is op het plein. Op zondag is er om drie uur muziek. Dan speelt een band uit Leeuwarden oude Nederlandse liedjes. De eigenaar heet Anna. Zij bakt elke dag zelf appeltaart. Een stuk taart kost drie euro en koffie kost twee euro vijftig. Kinderen krijgen een gratis glas limonade bij hun pannenkoek. In de winter is het café op maandag dicht. Dan gaat Anna met haar hond naar het strand.";
const CK_Q = [
  ["When is there music?", ["Every day at eight", "On Sunday at three", "On Saturday at six"], 1],
  ["Why is the café busy on Saturday?", ["There is a market on the square", "A band plays", "The fishermen have a day off"]],
  ["Who bakes the apple pie?", ["Anna", "The fishermen", "A baker from Leeuwarden"]],
  ["What do children get with a pancake?", ["A piece of pie", "A free glass of lemonade", "A cup of coffee"]],
  ["When is the café closed?", ["On Sundays", "On Mondays in winter", "On Saturdays"]],
];
export function check(state = "start") {
  if (state === "start") return page(head("The A2 check", { back: ["Your route", "route-done"], line: "The check is optional. It stamps A2 when you pass." }), `<div class="rows" style="border-top:0">${row("Reading", "A short text and 5 questions", { end: "" })}${row("Listening", "5 questions", { end: "" })}${row("Words and grammar", "5 questions", { end: "" })}</div><p class="meta" style="margin:14px 0 18px">The check has 15 questions and takes about 20 minutes. You can stop and go on later. The check is a guide to your level, not an official certificate.</p>${btn("Start the check", "primary k-btn--lg", 'data-go="check-q" data-dir="lesson"')}`);
  if (state === "q") {
    const qs = CK_Q.map(([q, cs, on], i) => { const id = uid("lvq"); return `<div class="lvc-q" role="radiogroup" aria-labelledby="${id}"><h3 id="${id}" class="lvc-qt">${i + 1}. ${q}</h3><div class="choices">${cs.map((c, j) => `<button type="button" class="choice" role="radio" aria-checked="${j === on}">${c}</button>`).join("")}</div></div>`; }).join("");
    const foot = `<div class="fb fb--pin lvc-foot" data-on style="border-top:0"><p class="meta" style="margin-bottom:10px">1 of 5 answered</p><button type="button" class="k-btn k-btn--primary k-btn--lg k-btn--block" data-go="check-pass" data-dir="next" aria-disabled="true">Go on to Listening</button></div>`;
    return `<div class="ls lvc"><p class="lvc-head"><b>The A2 check</b><span class="meta">Reading, 5 questions</span></p><div class="ls-top"><button type="button" class="ls-x" data-go="route-done" data-dir="unlesson" aria-label="Close the check">${icon("x", 20)}</button><div class="ls-bar" role="progressbar" aria-label="The A2 check" aria-valuemin="0" aria-valuenow="1" aria-valuemax="15" aria-valuetext="1 of 15"><i style="--f:0"></i></div><span class="meta" data-kn>1 of 15</span></div><div class="ls-body lvc-body"><h2 class="ls-task" tabindex="-1">Read the text and answer the five questions.</h2><p class="lvc-text" lang="nl">${CK_TEXT}</p>${qs}</div></div>${foot}`;
  }
  if (state === "pass") return `<div class="ld" style="text-align:center"><div data-stamp style="display:inline-block;margin:8px 0 18px">${stamp({ lv: "A2", name: "Scheveningen", date: "9 FEB 2027", size: 150 })}</div><h1 class="page-title">A2 is stamped</h1><p style="margin:14px 0 22px !important">You got 13 of 15 questions right. Your route goes on to B1, Egmond aan Zee.</p>${btn("Back to your route", "primary k-btn--lg", 'data-go="route" data-dir="back"')}</div>`;
  return `<div class="ld"><h1 class="page-title">Not yet</h1><p style="margin:14px 0 8px !important">You got 9 of 15 questions right, and the check needs 12. Listening was the hardest part.</p><p class="meta">You can take the check again tomorrow.</p><div class="ld-acts lvc-acts">${btn("Back to your route", "secondary k-btn--lg", 'data-go="route-done" data-dir="back"')}${btn("Practice listening", "primary k-btn--lg", 'data-go="l-listen" data-dir="lesson"')}</div></div>`;
}
