// The drawings of the app that the pages still need: Check the text, the first question, Your devices, Connect and one
// exercise. All other pictures of the app are photos of it (site/shoot-app.mjs).
import fs from "fs";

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
// A switch is named by its setting row, and the whole row is its <label>.
// set() fills in the row's ids; a switch outside a row needs its own name (nm).
export const sw = (on, nm = "") => `<button type="button" class="sw" role="switch" aria-checked="${on}" data-sw${nm ? ` aria-label="${nm}"` : ""}></button>`;
export const tabs = (labels, on = 0, cls = "") => `<span class="tabs ${cls}" role="tablist">${labels.map((l, i) => `<button type="button" role="tab" aria-selected="${i === on}">${l}</button>`).join("")}</span>`;
export const set = (label, control = "", hint = "") => {
  // A boxed segment that picks a setting is a radio group named by its row.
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
// A menu sheet is named "Menu of" and what it acts on: name is the English part, nl the Dutch
// title it shows, so the name keeps its lang="nl". A sheet with its own h2 (feedback) passes
// title and no name, and is labeled by that h2.
export const sheet = (html, cls = "", { name = "", title = "", nl = false } = {}) => {
  const a = uid("sn"), b = uid("st");
  const h = title ? `<h2 class="k-section-title${nl ? " sheet-t--nl" : ""}" id="${b}"${nl ? ' lang="nl"' : ""}>${title}</h2>` : "";
  const by = name ? `${a} ${b}` : b;
  return `<div class="dlg-scrim" data-close></div><div class="sheet ${cls}" role="dialog" aria-modal="true" aria-labelledby="${by}">${name ? `<span class="sr" id="${a}">${name}</span>` : ""}${html.replace("@@T", h)}</div>`;
};
export const notice = (t, kind = "") => `<p class="notice ${kind}">${t}</p>`;
export const bar = (f, known = false) => `<span class="bar${known ? " bar--known" : ""}"><i style="--f:${f}"></i></span>`;

/* ---------- Covers: the app's picture covers, and the typographic one for a text without a picture ---------- */
// art: [sheet, tile] in the app's cover artwork (apps/web/public/cover-artwork*.webp, 4 x 3 tiles).
const SHEETS = ["cover-artwork", "cover-artwork-daily", "cover-artwork-stories"];
// Library: the title takes dir="auto" and its own lang (an RTL title reads right to left,
// section 7). A finished text carries the band across its top-left corner; the
// notched ribbon is the reader's bookmark only. rib: true marks a finished text.
export const cov = (t, { art, kind = "", ic = "sparkles", f, rib, lang = "nl" } = {}) => {
  const tt = `<span class="cov-t" lang="${lang}" dir="auto">${t}</span>`, end = `${f != null ? `<i style="--f:${f}"></i>` : ""}${rib ? '<span class="cov-band"></span>' : ""}`;
  return art
    ? `<span class="cov cov--art"><span class="cov-art" style="background-image:url(img/${SHEETS[art[0]]}.webp);--c:${art[1] % 4};--r:${Math.floor(art[1] / 4)}"></span>${tt}${end}</span>`
    : `<span class="cov cov--type"${rib ? " data-fin" : ""}>${tt}<span class="cov-k">${icon(ic, 16)}</span>${end}</span>`;
};
export const B = {
  koe: { art: [2, 4] }, texel: { art: [0, 5] }, klaas: { art: [2, 2] }, sint: { art: [2, 8] }, markt: { art: [0, 3] }, huis: { art: [1, 9] }, brief: { art: [0, 4] },
  kat: { art: [1, 0] }, bakker: { art: [0, 3] }, rijexamen: { art: [0, 7] }, steen: { art: [2, 1] }, elf: { art: [0, 11] }, stavoren: { art: [0, 8] }, wieven: { art: [2, 2] }, brug: { art: [0, 2] }, fiets: { art: [1, 0] }, rotterdam: { art: [1, 11] }, opdemarkt: { art: [2, 5] },
};

/* ---------- A lesson: no tab bar, one line at the top ---------- */
// met: where the learner met the word ([sentence, title]); none when it has no metIn.
const QS = [
  { w: "de gracht", a: ["the garden", "the canal", "the bridge", "the street"], ok: 1, why: ['<span class="nl" lang="nl">de gracht</span> is the canal. The garden is <span class="nl" lang="nl">de tuin</span>.', '', '<span class="nl" lang="nl">de gracht</span> is the canal. The bridge is <span class="nl" lang="nl">de brug</span>.', '<span class="nl" lang="nl">de gracht</span> is the canal. The street is <span class="nl" lang="nl">de straat</span>.'], met: ["Ze woont in Utrecht, een mooie stad met veel grachten.", "Een dag in Utrecht"] },
  { w: "verhuizen", a: ["to rent", "to move house", "to build", "to sell"], ok: 1, why: ['<span class="nl" lang="nl">verhuizen</span> is to move house. To rent is <span class="nl" lang="nl">huren</span>.', '', '<span class="nl" lang="nl">verhuizen</span> is to move house. To build is <span class="nl" lang="nl">bouwen</span>.', '<span class="nl" lang="nl">verhuizen</span> is to move house. To sell is <span class="nl" lang="nl">verkopen</span>.'], met: ["Mijn buren verhuizen volgende week naar Zwolle.", "Het lege huis"] },
];
// The first day's lesson starts with A new word, and the learner has met nothing yet.
const FQ = { w: "de kat", a: ["the dog", "the cat", "the house", "the street"], ok: 1, why: ['<span class="nl" lang="nl">de kat</span> is the cat. The dog is <span class="nl" lang="nl">de hond</span>.', '', '<span class="nl" lang="nl">de kat</span> is the cat. The house is <span class="nl" lang="nl">het huis</span>.', '<span class="nl" lang="nl">de kat</span> is the cat. The street is <span class="nl" lang="nl">de straat</span>.'] };
const tickSvg = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path pathLength="1" d="M5 12.5l4.5 4.5L19 7.5"/></svg>`;
// The counts of Review and of a lesson, one row under the cross and the bar. Each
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
// A play button is named by what it plays, "Play de gracht": its own hidden
// "Play" and the Dutch word beside it, by aria-labelledby, so the word keeps lang="nl".
export const pw = (tag, w, a = "") => { const b = uid("pl"), t = uid("pw"); return `<button type="button" class="play" id="${b}" aria-labelledby="${b} ${t}">${icon("volume-2", 18)}<span class="sr">Play</span></button><${tag} lang="nl" id="${t}"${a ? " " + a : ""}>${w}</${tag}>`; };
export const metLine = (m) => `Where you met it: <i lang="nl">${m[0]}</i> <span class="fb-met-t" lang="nl">${m[1]}</span>`;
const x18 = icon("x", 18);
const choose = (Q, attrs, answered) => `<div class="q" ${attrs}${Q.met ? ` data-met="${metLine(Q.met).replace(/"/g, "&quot;")}"` : ""}><h2 class="ls-task" tabindex="-1">Choose the meaning</h2>
  <div class="ls-word">${pw("span", Q.w)}</div>
  <div class="choices" role="group" aria-label="Choose the meaning" data-ans="${Q.a[Q.ok]}"${answered ? " data-done" : ""}>${Q.a.map((a, i) => {
    let s = "";
    if (answered) { if (i === Q.ok) s = ' data-s="right"'; else if (answered === "wrong" && i === 0) s = ' data-s="wrong"'; }
    return `<button type="button" class="choice" data-choice="${i === Q.ok ? "ok" : "no"}" data-why="${Q.why[i].replace(/"/g, "&quot;")}" aria-keyshortcuts="${i + 1}"${s}><span class="key" aria-hidden="true">${i + 1}</span>${a}${i === Q.ok ? `<span class="c-tick">${tickSvg}</span>` : `<span class="c-x" aria-hidden="true">${x18}</span>`}</button>`;
  }).join("")}</div></div>`;
// The foot of A new word: Got it, or I know it with Undo as on the word card.
const meetFoot = (go, known = false) => `<div data-meet="new"${known ? " hidden" : ""}><div class="ld-acts ls-two"><button type="button" class="k-btn k-btn--secondary k-btn--lg" data-meet-to="known">I know it</button>${cont("Got it", go).replace(" k-btn--block", "")}</div></div><div data-meet="known"${known ? "" : " hidden"}><div class="ls-known"><span role="status"><span class="wc-sw">Known</span>, marked just now</span><button type="button" class="k-link k-link--sm" data-meet-to="new">${icon("undo-2", 14)}Undo</button></div>${cont("Continue", go)}</div>`;
// answered: undefined | "right" | "wrong" (for the still frames). The main lesson holds the
// normal day's two questions and the first day's two screens; the prototype shows one set.
// rung shows the first rung line on a still; voice: false is a device with no
// Dutch voice: the play button is off, and the line under the top line says it once.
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
// Check carries aria-disabled until there is an answer: off: true for a still with none.
// A choice answers on the tap and has no button: foot: false.
const kind = (task, body, { k = 4, btnT = "Check", note = "", act = "", off = false, foot = true } = {}) => lshell(`<h2 class="ls-task" tabindex="-1">${task}</h2>${body}`, { k, foot: !foot ? "" : `<div class="fb fb--pin" data-on style="background:transparent;border-top:0">${note ? `<p class="meta" style="margin-bottom:10px">${note}</p>` : ""}${act || cont(btnT, `data-go="today" data-dir="unlesson"${off ? ' aria-disabled="true"' : ""}`)}</div>` });

