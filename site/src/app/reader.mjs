// Stage C, area 4: the reader (.plan/notes/redesign/stage-c/04-reader.md). The screens 0.4.7 ships,
// restyled in the mock's look, and the word card in place. Same items, same order, same states as
// the reference shots in notes/redesign/reference-0.4.x/; only the look changes. The Book page turn
// is never drawn here. Frames RD-01 to RD-58; phone frames are stills (P), computer frames DESK
// lines (D). Reading themes: data-rtheme on the reading column only (.rx-page on a phone, .rx-main on
// a computer), as 0.4.7 keeps the bar, the menus and the word card in the app theme (reader.css).
import { icon, uid } from "./screens.mjs";
import { wordCard } from "./card.mjs";

/* ---------- Small parts ---------- */
const ib = (ic, name, a = "") => `<button type="button" class="rx-ib" aria-label="${name}"${a}>${icon(ic, 20)}</button>`;
// The bookmark: the notched ribbon of 0.4.7, outlined or filled (C10: never called a ribbon).
const RIB = `<svg width="14" height="24" viewBox="0 0 14 24" aria-hidden="true"><path d="M.75 .75H13.25V22.5L7 18.4L.75 22.5Z"/></svg>`;
const rib = (on) => `<button type="button" class="rd-rib rx-rib" aria-label="${on ? "Remove the bookmark" : "Bookmark this page"}" aria-pressed="${on}"${on ? " data-on" : ""}>${RIB}</button>`;
const hl = (t, c, o = {}) => `<mark class="rx-hl" data-c="${c}"${o.held ? " data-held" : ""}>${t}</mark>${o.note ? noteMark() : ""}`;
// The note mark of a highlight that has a note (0.4.7: over the highlight's top right corner, no
// width in the line, so it moves no word and no page break; 44 px to tap).
const noteMark = () => `<button type="button" class="rx-nm" aria-label="Open the note">${icon("sticky-note", 12)}</button>`;
const sel = (t) => `<span class="rx-sel"><i class="rx-hd rx-hd--a" aria-hidden="true"></i>${t}<i class="rx-hd rx-hd--b" aria-hidden="true"></i></span>`;
// The word marks of 0.4.7: a word to learn (tint and line), a new word (tint and a thin line) and a
// learning word (a dotted line).
const WL = { natte: "new" };
const u = (t) => `<u${WL[t] ? ` data-l="${WL[t]}"` : ""}>${t}</u>`;
const lw = (t) => `<u data-l="learning">${t}</u>`;
const kb = (k) => `<kbd class="rx-kbd">${k}</kbd>`;
const sw = (on, nm) => `<button type="button" class="sw" role="switch" aria-checked="${on}" aria-label="${nm}"></button>`;
const seg = (opts, on, nm, sws) => `<span class="tabs rx-seg" role="radiogroup" aria-label="${nm}">${opts.map((o, i) => `<button type="button" role="radio" aria-checked="${i === on}">${sws ? `<i class="rx-swt" data-t="${o.toLowerCase()}"></i>` : ""}${o}</button>`).join("")}</span>`;

/* ---------- The text: De koe op de toren, page 4 of 7 ---------- */
// T38 ("hoe de koe daarboven kwam") is in it; RD-T3 asks a Dutch reader.
const P = {
  h1: "De regen",
  p1: `Toen begon het te regenen. De mensen gingen naar huis, maar de koe bleef op de ${u("toren")} staan.`,
  p2: `Niemand in het dorp wist hoe de koe daarboven kwam. De boer zat in de ${u("kroeg")} en dacht na. Hoe krijg je een koe van een toren?`,
  p3: `De ${lw("bakker")} kwam binnen met een ${u("natte")} jas. „Ik heb een plan”, zei hij. „Morgen bak ik het grootste brood van het dorp.”`,
  h2: "Een plan van de bakker",
  p4: `De volgende ochtend rook het hele dorp naar brood. De bakker zette een grote ${u("mand")} op het ${lw("plein")} en wachtte.`,
  p5: `Om acht uur kwamen de kinderen met hun fietsen. Iedereen wilde zien wat de koe zou doen.`,
};
// The headings of the text and the page each starts on (Book).
const HEADS = [["Een ochtend in het dorp", 1], ["De boer", 2], ["De brandweer", 3], ["De regen", 4], ["Een plan van de bakker", 4], ["Naar beneden", 6], ["Weer thuis", 7]];

// The learner's highlights on this page (C9: their own colors, on the reading surface only).
const H5 = (t) => t
  .replace("dacht na", hl("dacht na", "yellow", { note: true }))
  .replace("Hoe krijg je een koe van een toren?", hl("Hoe krijg je een koe van een toren?", "green"))
  .replace(`met een ${u("natte")} jas`, hl(`met een ${u("natte")} jas`, "blue", { note: true }))
  .replace("het grootste brood", hl("het grootste brood", "pink", { note: true }));

// mode: book | scroll. rmode: read | cloze | gloss | side. f: a function over each paragraph's html.
function text({ f = (x) => x, fade = -1, rmode = "read", lead = true, more = true } = {}) {
  const para = (k, i) => {
    let h = f(P[k], k);
    if (rmode === "cloze") h = h.replace(`de ${u("kroeg")}`, `de <span class="rx-blank" aria-label="Blank">&nbsp;</span>`).replace(`${u("mand")}`, `<span class="rx-blank" aria-label="Blank">&nbsp;</span>`);
    if (rmode === "gloss") h = h.replace(u("toren"), gloss(u("toren"), "tower")).replace(u("kroeg"), gloss(u("kroeg"), "pub")).replace(u("natte"), gloss(u("natte"), "wet")).replace(u("mand"), gloss(u("mand"), "basket"));
    return pp(h, `${fade >= 0 && fade !== i ? " data-fade" : ""}${fade === i ? " data-here" : ""}`);
  };
  if (rmode === "side") return SBS(f);
  return `${lead ? `<h3 class="rx-h" lang="nl">${P.h1}</h3>` : ""}${["p1", "p2", "p3"].map(para).join("")}${more ? `<h3 class="rx-h" lang="nl"${fade >= 0 ? " data-fade" : ""}>${P.h2}</h3>${["p4", "p5"].map((k, i) => para(k, i + 3)).join("")}` : ""}`;
}
// A paragraph; a bar that opens on its words comes first, in a wrapper the bar is placed in
// (a <div> cannot sit inside a <p>).
export function pp(h, attrs = "") {
  const i = h.lastIndexOf("<!--/pop-->");
  if (i < 0) return `<p lang="nl"${attrs}>${h}</p>`;
  return `<div class="rx-pp">${h.slice(0, i)}<p lang="nl"${attrs}>${h.slice(i + 11)}</p></div>`;
}
const gloss = (w, en) => `<span class="rx-gl">${w}<span class="rx-gle" lang="en">${en}</span></span>`;
// Side by side: each Dutch sentence with its English under it; a highlight stays on the Dutch.
const SENT = [
  ["Toen begon het te regenen.", "Then it began to rain."],
  [`De mensen gingen naar huis, maar de koe bleef op de ${u("toren")} staan.`, "The people went home, but the cow stayed on the tower."],
  ["Niemand in het dorp wist hoe de koe daarboven kwam.", "Nobody in the village knew how the cow got up there."],
  [`De boer zat in de ${u("kroeg")} en dacht na.`, "The farmer sat in the pub and thought."],
  ["Hoe krijg je een koe van een toren?", "How do you get a cow off a tower?"],
  [`De ${lw("bakker")} kwam binnen met een ${u("natte")} jas.`, "The baker came in with a wet coat."],
];
// As 0.4.7: the word marks stay on the Dutch, and a play button follows each sentence.
const play = () => `<button type="button" class="rx-play" aria-label="Play the sentence">${icon("volume-2", 14)}</button>`;
const sbRow = (nl, en, f = (x) => x) => `<p class="rx-sb"><span lang="nl">${f(nl)}</span> ${play()}<span class="rx-sbe">${en}</span></p>`;
const SBS = (f) => `<h3 class="rx-h" lang="nl">${P.h1}</h3>${SENT.map(([nl, en]) => sbRow(nl, en, f)).join("")}`;

/* ---------- The bar ---------- */
// Bars up on a phone (M9, C1): back with the title, the mode menu, Contents, Aa, ⋯ and the bookmark
// at the far right. A phone has no focus mode (Pavlo, 22 Dec, decision 201).
const MODES = { read: "Read", cloze: "Cloze", gloss: "Gloss", side: "Side by side" };
function barUp({ bm = false, rmode = "read", title = "De koe op de toren", open = "" } = {}) {
  const on = (k) => (open === k ? ' aria-expanded="true" data-open' : ' aria-expanded="false"');
  return `<header class="rx-bar" role="toolbar" aria-label="Reader">
  <a class="rx-back" data-go="library" data-dir="back" aria-label="Back to Library">${icon("chevron-left", 20)}<span class="rx-tt" lang="nl" dir="auto">${title}</span></a>
  <button type="button" class="rx-mode" aria-haspopup="menu"${on("mode")}>${MODES[rmode]}${icon("chevron-down", 14)}</button>
  ${ib("table-of-contents", "Contents", on("contents"))}<button type="button" class="rx-ib rx-aa" aria-label="Reading controls"${on("aa")}>Aa</button>${ib("ellipsis", "More reading options", ` aria-haspopup="true"${on("more")}`)}${rib(bm)}</header>`;
}
// Bars down (M9, as screens.mjs reader() draws it): only ⋯ and the bookmark float, the bookmark
// right of ⋯; "‹ Library" and the title float at the left in small gray.
const barDown = ({ bm = false, title = "De koe op de toren" } = {}) => `<div class="rd-top rx-down"><span class="rd-left"><a class="rd-back" data-go="library" data-dir="back"><span aria-hidden="true">‹</span> Library</a><span class="rd-title" lang="nl" dir="auto">${title}</span></span><span class="rd-float"><button type="button" class="rd-more" aria-label="More reading options">${icon("ellipsis", 18)}</button>${rib(bm)}</span></div>`;

/* ---------- The foot ---------- */
// Book, bars up: the scrub line with the place and the bookmarks' ticks; bars down: the place only.
function foot({ mode = "book", bars = "up", page = 4, of = 7, left = "3 min left", ticks = [2, 4], tip = "" } = {}) {
  if (mode === "scroll") return `<footer class="rx-foot rx-foot--scroll"><span>57% read, ${left}</span></footer>`;
  if (bars === "down") return `<footer class="rx-foot rx-foot--down"><span>${page} of ${of}</span><span>${left}</span></footer>`;
  const x = (n) => ((n - 1) / (of - 1)) * 100;
  return `<footer class="rx-foot"><div class="rx-scrub" role="slider" aria-label="Page" aria-valuemin="1" aria-valuemax="${of}" aria-valuenow="${page}" aria-valuetext="Page ${page} of ${of}"><i class="rx-track"></i>${ticks.map((t) => `<i class="rx-tick" style="left:${x(t)}%"></i>`).join("")}<i class="rx-dot" style="left:${x(page)}%"></i>${tip ? `<span class="rx-tip" style="left:${x(page)}%">${tip}</span>` : ""}</div><div class="rx-place"><span>Page ${page} of ${of}</span><span>${left}</span></div></footer>`;
}

/* ---------- The reader, phone ---------- */
// o: bars, bm, mode, rmode, body (html), over (layers on top), chip, foot options.
// The reading column (.rx-page: the text and its foot, and the floats when the bars are down) is
// the one part that takes a reading theme; the bar, the chip and every layer keep the app theme.
export function rdPhone(o = {}) {
  const { bars = "up", mode = "book", rmode = "read", bm = false, over = "", chip = "", ft = {}, body, open = "", w360 = false, title } = o;
  const b = body ?? text({ rmode });
  const page = `<div class="rx-body">${b}</div>${foot({ mode, bars, ...ft })}`;
  const inner = bars === "up" ? page : `${barDown({ bm, title })}${page}`;
  return `<div class="rd rx" data-mode="${mode}" data-rmode="${rmode}" data-bars="${bars}"${w360 ? " data-w360" : ""}>${bars === "up" ? barUp({ bm, rmode, open, title }) : ""}<div class="rx-page">${inner}</div>${chip}${over}</div>`;
}
// Focus mode (G13), on a computer only (decision 201): no bar and no floats; its two quiet buttons fade in at the top right (F4).
// "Back to Library" as decided (T32, W18).
const FOCUS = `<div class="rx-focus"><a class="rx-q" data-go="library" data-dir="back">Back to Library</a><button type="button" class="rx-q">Leave focus mode</button></div>`;

/* ---------- Layers ---------- */
// The selection bar and the highlight bar (element 18, C13): in the reading theme, 360 px on a
// phone with the five 44 px swatches on their own row, one row of 440 px on a computer. It opens
// above the words when it fits there with its note pane, else under them, and keeps that side.
const SW = ["yellow", "green", "blue", "pink", "purple"];
const swatches = (on) => `<div class="rx-sws" role="radiogroup" aria-label="Highlight color">${SW.map((c) => `<button type="button" class="rx-swb" role="radio" aria-checked="${c === on}" aria-label="${c[0].toUpperCase() + c.slice(1)}"><i data-c="${c}"></i></button>`).join("")}</div>`;
// at: "above" | "below"; line: the line the words start (above) or end (below) on, counted in the paragraph.
export function selBar({ at = "above", line = 0, kind = "sel", color = "", tr = "", note = "", one = false, x = 0, edit = false } = {}) {
  const acts = kind === "sel"
    ? `<button type="button" class="rx-act">${icon("pencil", 16)}Note</button><button type="button" class="rx-act"${tr ? ' aria-pressed="true"' : ' aria-pressed="false"'}>${icon("languages", 16)}Translate</button>`
    : `<button type="button" class="rx-act">${icon("pencil", 16)}${edit ? "Edit note" : "Note"}</button><button type="button" class="rx-act rx-act--ic" aria-label="Remove the highlight">${icon("trash-2", 16)}</button>`;
  const pane = tr === "none" ? `<div class="rx-pane"><p class="rx-none">No translation for this sentence.</p></div>`
    : tr ? `<div class="rx-pane"><p class="rx-en">${tr}</p><p class="rx-hint">Tap an English word to color its Dutch word in the text.</p></div>`
    : note ? `<div class="rx-pane rx-pane--note">${note}</div>` : "";
  const pos = at === "above" ? `bottom:calc(100% - ${line} * var(--lh) + 8px)` : `top:calc(${line + 1} * var(--lh) + 8px)`;
  // The pane is always under the row, on either side of the words (0.4.7, SelectionBar.tsx).
  const inner = `${one ? "" : swatches(color)}<div class="rx-acts">${one ? swatches(color) : ""}${acts}</div>${pane}`;
  return `<div class="rx-pop rx-bar2${one ? " rx-bar2--one" : ""}" role="toolbar" aria-label="${kind === "sel" ? "Selection" : "Highlight"}" data-at="${at}" style="${pos}${x ? `;left:${x}px` : ""}">${inner}</div><!--/pop-->`;
}
// The note pane (G8): the field, Cancel and Save. dir="auto" on the note.
// A long note scrolls inside a field of fixed height, so the bar never grows over its words (I18).
const notePane = (val = "") => `<label class="rx-nf"><span class="sr">Note</span><span class="rx-ta" dir="auto"${val ? "" : " data-ph"}><span class="rx-tai">${val || "Write a note"}<i class="caret"></i></span></span></label><div class="rx-nb"><button type="button" class="k-btn k-btn--ghost">Cancel</button><button type="button" class="k-btn k-btn--primary">Save</button></div>`;
const LONG = "nadenken is a separable verb: dacht … na. Ask Marieke whether “Hoe krijg je” is a question with inversion, like “Toen begon het”, and why it is “de kroeg” and not “het kroeg”. Look up “daarboven” and “erboven” too.";

// The keyboard of a phone over the page (G8, G10; section 7: the pinned bar sits on it).
const KB = [["q", "w", "e", "r", "t", "y", "u", "i", "o", "p"], ["a", "s", "d", "f", "g", "h", "j", "k", "l"], ["⇧", "z", "x", "c", "v", "b", "n", "m", "⌫"], ["123", "space", "↵"]];
const keyboard = () => `<div class="kbd rx-kb" aria-hidden="true">${KB.map((r, i) => `<div class="kbd-r kbd-r${i}">${r.map((k) => `<span${k.length > 1 ? ` class="${k === "space" ? "kbd-sp" : "kbd-f"}"` : ""}>${k === "space" ? "spatie" : k}</span>`).join("")}</div>`).join("")}</div>`;

// The toast (element 17, C11): 16 px above the bottom edge, above the page bar when it shows.
const toast = (t, act) => `<div class="rx-toast" role="status">${t}<button type="button" class="k-btn k-btn--ghost">${act}</button></div>`;

/* ---------- Contents, Highlights and Search (G2, G9, G10, G11) ---------- */
// One panel: on a phone a sheet (element 7's look), on a computer the 330 px column (C12).
// The page shows in Book only (G2, 0.4.7); Scroll has no pages.
const crow = (t, pg, { here = false, scroll = false } = {}) => `<a class="rx-crow"${here ? ' aria-current="location"' : ""}><span class="rx-ct" lang="nl" dir="auto">${t}</span>${here ? `<span class="rx-cm">You are here</span>` : scroll ? "" : `<span class="rx-cm">Page ${pg}</span>`}</a>`;
const brow = (t, pg, scroll) => `<a class="rx-crow rx-crow--bm"><span class="rx-bmi">${RIB}</span><span class="rx-ct" lang="nl" dir="auto">${t}</span>${scroll ? "" : `<span class="rx-cm">Page ${pg}</span>`}</a>`;
function contentsList({ bms = false, scroll = false, here = 3 } = {}) {
  return HEADS.map(([t, pg], i) => {
    let r = crow(t, pg, { here: i === here, scroll });
    if (bms && i === 1) r += brow("De boer riep haar naam, maar de koe…", 2, scroll);
    if (bms && i === 3) r += brow("De regen", 4, scroll);
    return r;
  }).join("");
}
// One note on "dacht na" in every frame (N9): the long one RD-29 edits.
const HLS = [
  ["De boer", [["riep haar naam", "purple", ""]]],
  ["De regen", [["dacht na", "yellow", LONG], ["Hoe krijg je een koe van een toren?", "green", ""], ["met een natte jas", "blue", "nat → natte, before a de-word."], ["het grootste brood", "pink", "Ask Marieke about -ste."]]],
];
const hrow = ([t, c, n]) => `<a class="rx-hrow"><span class="rx-ht" lang="nl" dir="auto"><mark class="rx-hl" data-c="${c}">${t}</mark></span>${n ? `<span class="rx-hn" dir="auto">${icon("pencil", 14)}<span>${n}</span></span>` : ""}</a>`;
// Export as PR 6 has it: the button beside the count, at the top of the tab; with no highlights its
// line takes the count's place, before the disabled button.
const exportRow = (count) => {
  const id = uid("rxe");
  return `<div class="rx-htools">${count ? `<p class="rx-hcount">${count}</p>` : `<p class="rx-hcount" id="${id}">You have no highlights to export.</p>`}<button type="button" class="k-btn k-btn--secondary rx-expb"${count ? "" : ` disabled aria-describedby="${id}"`}>${icon("download", 16)}Export</button></div>`;
};
function hlList({ notfound = false, many = false } = {}) {
  if (many) {
    const rows = Array.from({ length: 14 }, (_, i) => hrow([["regen", "kroeg", "toren", "plan", "brood", "mand", "fiets"][i % 7], SW[i % 5], i % 4 === 1 ? "Look it up." : ""])).join("");
    return `${exportRow("You have 200 highlights, and 50 of them have a note.")}<h4 class="rx-gh" lang="nl">De regen</h4>${rows}`;
  }
  const lost = notfound ? `<h4 class="rx-gh">These words are no longer in the text.</h4>${hrow(["Een zin die niet meer in de tekst staat.", "pink", ""])}${hrow(["de oude molen", "blue", "Was in the first version of the text."])}` : "";
  return `${exportRow(`You have ${notfound ? 7 : 5} highlights, and ${notfound ? 4 : 3} of them have a note.`)}${HLS.map(([g, rs]) => `<h4 class="rx-gh" lang="nl">${g}</h4>${rs.map(hrow).join("")}`).join("")}${lost}`;
}
// In text order, as search.ts sorts them; the hit you are at is the first on this page.
const SR = [["Een ochtend in het dorp", 1, "Op een ochtend stond ze op de <b>toren</b> van de kerk en keek…"], ["De brandweer", 3, "De mannen klommen naar boven, maar de koe wilde niet van de <b>toren</b>…"], ["De regen", 4, "Toen begon het te regenen. De mensen gingen naar huis, maar de koe bleef op de <b>toren</b> staan.", true], ["De regen", 4, "Hoe krijg je een koe van een <b>toren</b>?"], ["Naar beneden", 6, "…en de koe kwam langzaam van de <b>toren</b> naar beneden."]];
// Search marks only the letters that match ("tor" in "toren").
const searchRes = (q) => {
  let last = "";
  return `<p class="rx-sum">“<span lang="nl">${q}</span>” is in this text ${SR.length} times.</p>${SR.map(([g, pg, s, cur]) => { const h = g !== last ? `<h4 class="rx-gh" lang="nl">${g}</h4>` : ""; last = g; const [w] = s.match(/<b>(.*?)<\/b>/).slice(1); return `${h}<a class="rx-srow"${cur ? ' aria-current="true"' : ""}><span class="rx-st" lang="nl">${s.replace(`<b>${w}</b>`, `<mark class="rx-m">${w.slice(0, q.length)}</mark>${w.slice(q.length)}`)}</span><span class="rx-cm">Page ${pg}</span></a>`; }).join("")}`;
};
// tab: contents | highlights. q: the search's text (null: no search yet).
function panel({ caret = false, tab = "contents", q = null, bms = false, scroll = false, empty = false, hlEmpty = false, notfound = false, many = false, none = false, side = false } = {}) {
  const fieldH = `<div class="field rx-sf${q ? " field--val" : ""}" role="search">${icon("search", 18)}<span class="rx-sq"${q ? "" : " data-ph"}>${q || "Search this text"}${caret ? `<i class="caret"></i>` : ""}</span>${q ? `<button type="button" class="rx-ib rx-ib--sm" aria-label="Clear the search">${icon("x", 16)}</button>` : ""}</div>`;
  const top = `<div class="rx-ptop">${fieldH}<button type="button" class="rx-ib" aria-label="Close" data-close>${icon("x", 20)}</button></div>`;
  let body;
  if (q !== null && q !== "") body = none ? `<p class="rx-lone">“<span lang="nl">${q}</span>” is not in this text.</p>` : searchRes(q);
  else {
    const n = many ? 200 : notfound ? 7 : hlEmpty || empty ? 0 : 5;
    const tabs = `<div class="rx-tabs" role="tablist"><button type="button" role="tab" aria-selected="${tab === "contents"}">Contents</button><button type="button" role="tab" aria-selected="${tab === "highlights"}">Highlights${n ? ` <span class="rx-n">${n}</span>` : ""}</button></div>`;
    const inner = tab === "contents"
      ? (empty ? `<p class="rx-lone">This text has no headings or bookmarks.</p>` : contentsList({ bms, scroll }))
      : (hlEmpty ? `${exportRow("")}<p class="rx-lone">Press and hold a word to highlight it or to add a note.</p>` : hlList({ notfound, many }));
    body = tabs + `<div class="rx-plist">${inner}</div>`;
  }
  // The grip is decoration (0.4.7, ContentsPanel.tsx): the sheet has no drag (F20).
  return `<div class="rx-panel${side ? " rx-panel--side" : ""}" id="${uid("rxc")}">${side ? "" : `<div class="rx-grab" aria-hidden="true"></div>`}${top}${body}</div>`;
}
const sheetOf = (inner, cls = "") => `<div class="dlg-scrim rx-scrim" data-close></div><div class="sheet rx-sheet ${cls}" role="dialog" aria-modal="true" aria-label="Contents">${inner}</div>`;

/* ---------- The "…" popover and the Show grammar picker (C3, G12) ---------- */
const mitem = (t, x = "") => `<button type="button" role="menuitem" class="rx-mi"><span>${t}</span>${x}</button>`;
function moreMenu({ cloze = false, keys = false } = {}) {
  // The share known, then the text's levels line when it has one (0.4.7, ReaderMenu.tsx).
  return `<div class="rx-msum"><p>94% of this text known</p><p>A1 words, A2 grammar, 233 words</p></div><div role="menu" aria-label="More reading options">
  <button type="button" role="menuitem" class="rx-mi" aria-label="Show grammar: off. Choose"><span>Show grammar</span><span class="rx-mv">Off${icon("chevron-right", 14)}</span></button>
  ${keys ? mitem("Focus mode", kb("F")) : ""}${cloze ? mitem("Show answers") : ""}${mitem("Simplify this part")}${mitem("Words from this text")}${mitem("Edit details…")}${mitem("Mark as not read")}${keys ? `<hr class="rx-msep">${mitem("Keyboard shortcuts", kb("?"))}` : ""}</div>`;
}
const T_SUG = [["Separable verbs", "<b class='lv'>A2</b> 2"], ["The verb bracket (two verbs, two places)", "<b class='lv'>A2</b> 1"], ["Inversion", "<b class='lv'>A2</b> 2"], ["Subordinate clauses (verb at the end)", "<b class='lv'>A2</b> 1"], ["The present tense", "<b class='lv'>A1</b> 3"], ["Personal pronouns", "<b class='lv'>A1</b> 6"]];
const T_ALL = [["Plural nouns (-en and -s)", "<b class='lv'>A1</b> 2"], ["The verb in second place (V2)", "<b class='lv'>A1</b> 9"], ["Questions with a question word", "<b class='lv'>A1</b> 1"], ["The simple past", "<b class='lv'>A2</b> 11"], ["Adjective endings (the -e rule)", "<b class='lv'>A2</b> 2"], ["Separable verbs", "<b class='lv'>A2</b> 2"], ["The verb bracket (two verbs, two places)", "<b class='lv'>A2</b> 1"], ["Inversion", "<b class='lv'>A2</b> 2"], ["Subordinate clauses (verb at the end)", "<b class='lv'>A2</b> 1"], ["The superlative (-st)", "<b class='lv'>A2</b> 1"]];
const trow = ([t, m], freq) => `<button type="button" role="option" class="rx-tr"${freq ? " data-freq" : ""}><span>${t}</span><span class="rx-cm">${m}</span></button>`;
function picker({ full = false } = {}) {
  // Suggested lists the frequent topics last (G12): the present tense and personal pronouns.
  const list = full ? `<h4 class="rx-gh">In this text</h4>${T_ALL.map((r) => trow(r)).join("")}`
    : `<h4 class="rx-gh">Suggested</h4>${T_SUG.map((r, i) => trow(r, i >= 4)).join("")}<h4 class="rx-gh">In this text</h4>${T_ALL.slice(0, 2).map((r) => trow(r)).join("")}`;
  return `<button type="button" class="rx-pback">${icon("chevron-left", 16)}Show grammar</button><div class="field rx-tf">${icon("search", 16)}<span data-ph>Search topics</span></div><div class="rx-tl${full ? " rx-tl--down" : ""}" role="listbox" aria-label="Grammar topics">${list}</div>`;
}
const pop = (inner, cls = "") => `<div class="rx-pop rx-menu ${cls}">${inner}</div>`;

// The Show grammar chip as shipped (decision 36): the topic as a button that changes it, "2/4"
// or "none", ‹ and › only when there is a hit to go to, and × to stop. 44 px targets.
// With none, a topic that has no hit on the page (N8).
const chip = (none = false) => { const t = none ? "The perfect tense" : "Separable verbs"; return `<div class="rx-chip" role="group" aria-label="Show grammar"><button type="button" class="rx-ct2" aria-label="Show grammar: ${t}. Change">${t}</button><span class="rx-cn">${none ? "none" : "2/4"}</span>${none ? "" : `${ib("chevron-left", "Previous")}${ib("chevron-right", "Next")}`}${ib("x", "Stop showing grammar")}</div>`; };
const gHit = (t, cur) => `<span class="rx-gh2"${cur ? " data-cur" : ""}>${t}</span>`;

/* ---------- The Aa sheet and panel (section 3, M12, C2) ---------- */
const arow = (label, ctl, hint = "") => `<div class="rx-ar"><div class="rx-arl"><b>${label}</b>${hint ? `<span class="meta">${hint}</span>` : ""}</div>${ctl}</div>`;
const asec = (t, body) => `<section class="rx-as"><h3 class="k-section-title">${t}</h3>${body}</section>`;
const select = (v, nm) => `<button type="button" class="field rx-select" aria-haspopup="listbox" aria-label="${nm}">${v}${icon("chevron-down", 16)}</button>`;
function aa({ mode = "book", rmode = "gloss", desk = false } = {}) {
  const help = rmode === "gloss"
    ? arow("Translations", `<span class="rx-sl"><span class="meta">Fewer</span><span class="rx-slt"><i style="--f:0.5"></i></span><span class="meta">More</span></span>`) + arow("Blanks", sw(false, "Blanks"))
    : "";
  const m = asec(rmode === "gloss" ? "Gloss mode" : "Read mode", `${help}${arow("New words to learn per 150 words", select("3", "New words to learn per 150 words"))}${arow("Grammar marks", sw(true, "Grammar marks"))}`);
  // Five dots for the size, as 0.4.7; "Size 3 of 5" is for a screen reader only (N11).
  const size = `<span class="rx-size"><button type="button" class="icon-b" aria-label="Smaller text">A−</button><span class="rx-dots" role="img" aria-label="Size 3 of 5">${[1, 2, 3, 4, 5].map((i) => `<i${i <= 3 ? " data-on" : ""}></i>`).join("")}</span><button type="button" class="icon-b" aria-label="Larger text">A+</button></span>`;
  const t = asec("Text", `${arow("Text size", size)}${arow("Line spacing", seg(["Compact", "Normal", "Relaxed"], 1, "Line spacing"))}${arow("Margins", seg(["Narrow", "Normal", "Wide"], 1, "Margins"))}${arow("Font", seg(["Literata", "Inter", "Atkinson"], 0, "Font"))}${arow("Theme", seg(["App", "Paper", "Sepia", "Night"], 1, "Theme", true))}${desk ? `<p class="meta rx-ah">Ctrl + / − changes the size while reading.</p>` : ""}`);
  const pages = mode === "book"
    ? `${arow("Pages", seg(["Book", "Scroll"], 0, "Pages"))}${arow("Page turn", select("Paper", "Page turn"))}${arow("Two pages side by side", sw(true, "Two pages side by side"), "On a wide screen.")}${arow("Justify", sw(desk, "Justify"), "The lines get straight edges, with hyphens.")}${desk ? "" : arow("Volume keys turn pages", sw(true, "Volume keys turn pages"))}`
    : `${arow("Pages", seg(["Book", "Scroll"], 1, "Pages"))}${arow("Justify", sw(false, "Justify"), "The lines get straight edges, with hyphens.")}${arow("Fade the other paragraphs", sw(true, "Fade the other paragraphs"))}${desk ? "" : arow("Volume keys scroll the text", sw(true, "Volume keys scroll the text"))}`;
  return `${m}${t}${asec("Pages", pages)}`;
}

/* ---------- The end of a story (R16, T27, F12, F13) ---------- */
// The end of a story (Pavlo, 22 Dec): from 90% it says how many of the words you knew; below that it
// says that you finished it. level: after the third text of a reader without known words, once.
const LAST = `<p lang="nl">Die avond stond de koe weer in de wei. Ze at gras en keek naar de toren, alsof er niets was gebeurd.</p>`;
const END = (kind = "") => { const say = kind ? `<p class="rx-endt">You finished the story.</p>${kind === "level" ? `<p class="rx-endc">Mark the words you know already, many at once. <a class="inl" data-go="words-stack" data-dir="push">Check your level</a></p>` : ""}` : `<p class="rx-endt">You knew 94% of the words in this story.</p><p class="rx-endc">You finished a text, so today counts.</p>`; return `<div class="rx-end"><svg class="rx-mark" width="46" height="46" viewBox="0 0 40 40" fill="none" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle pathLength="100" cx="20" cy="20" r="16"/><path pathLength="30" d="M12 20.5l5.5 5.5L28.5 14"/></svg>${say}
<section class="rx-endp" aria-label="Practice the words you tapped"><div class="rx-chips" lang="nl"><span>toren</span><span>kroeg</span><span>natte</span><span>mand</span><span>daarboven</span><span>bakken</span><span>+2</span></div><a class="k-btn k-btn--secondary">Practice these 8 words</a></div>`; };

/* ---------- The phone frames ---------- */
// The line of p2 that "dacht na" ends on at 360 px (counted from 0).
const RD29_LINE = 2;
export const P_FRAMES = {
  // RD-02 to RD-06: the bar (M9).
  "rd-02": () => rdPhone(),
  "rd-03": () => rdPhone({ bm: true }),
  "rd-04": () => rdPhone({ bars: "down", bm: true }),
  "rd-05": () => rdPhone({ mode: "scroll" }),
  "rd-06": () => rdPhone({ mode: "scroll", bars: "down" }),
  // RD-09 to RD-11: Contents as a sheet.
  "rd-09": () => rdPhone({ open: "contents", over: sheetOf(panel()) }),
  "rd-10": () => rdPhone({ open: "contents", bm: true, over: sheetOf(panel({ bms: true })) }),
  "rd-11": () => rdPhone({ open: "contents", title: "Briefje van de buren", body: `<p lang="nl">Beste buren, zaterdag geven wij een feestje in de tuin. Het kan laat worden en een beetje druk. Sorry alvast!</p><p lang="nl">Komen jullie ook? Neem gerust iets te drinken mee.</p>`, ft: { page: 1, of: 1, left: "1 min left", ticks: [] }, over: sheetOf(panel({ empty: true })) }),
  // RD-13: Book's scrub ticks, with the place and "Bookmark" over the dot.
  "rd-13": () => rdPhone({ bm: true, ft: { tip: "Page 4 of 7, bookmark" } }),
  // RD-15: the hold line under a held word (--dur-hold, 500 ms), drawn at 60%.
  "rd-15": () => rdPhone({ bars: "down", body: text({ f: (x, k) => (k === "p2" ? x.replace("Niemand", `<span class="rx-hold" style="--p:0.6">Niemand</span>`) : x) }) }),
  // RD-16, RD-17: a selection over two lines with the bar above, then below.
  "rd-16": () => rdPhone({ bars: "down", body: text({ f: (x, k) => (k === "p2" ? selBar({ at: "above", line: 1 }) + x.replace(`De boer zat in de ${u("kroeg")} en dacht na.`, sel(`De boer zat in de ${u("kroeg")} en dacht na.`)) : x) }) }),
  "rd-17": () => rdPhone({ bars: "down", body: text({ f: (x, k) => (k === "p1" ? `${selBar({ at: "below", line: 1 })}` + x.replace("Toen begon het te regenen. De mensen gingen naar huis,", sel("Toen begon het te regenen. De mensen gingen naar huis,")) : x) }) }),
  // RD-19 to RD-21: highlights in Read, Cloze and Gloss.
  "rd-19": () => rdPhone({ bars: "down", body: text({ f: H5 }) }),
  "rd-20": () => rdPhone({ rmode: "cloze", body: text({ rmode: "cloze", f: (x) => H5(x).replace(`de ${u("kroeg")}`, `de <span class="rx-blank" data-c="yellow" aria-label="Blank">&nbsp;</span>`) }) }),
  "rd-21": () => rdPhone({ rmode: "gloss", body: text({ rmode: "gloss", f: H5 }) }),
  // RD-23, RD-24: the highlight bar on a held highlight, and Undo after Remove.
  "rd-23": () => rdPhone({ bars: "down", body: text({ f: (x, k) => (k === "p2" ? selBar({ at: "below", line: 2, kind: "hl", color: "yellow", note: "", edit: true }) + H5(x).replace('<mark class="rx-hl" data-c="yellow">', '<mark class="rx-hl" data-c="yellow" data-held>') : H5(x)) }) }),
  "rd-24": () => rdPhone({ bars: "down", body: text({ f: (x) => H5(x).replace(hl("het grootste brood", "pink", { note: true }), "het grootste brood") }), over: toast("You removed the highlight.", "Undo") }),
  // RD-25 to RD-27: Translate. In RD-26 the tapped pair takes the pair color and the selection's
  // tint and handles give way (0.4.7, sel-clip--quiet).
  "rd-25": () => rdPhone({ bars: "down", body: text({ f: (x, k) => (k === "p2" ? selBar({ at: "below", line: 0, tr: "Nobody in the village knew how the cow got up there." }) + x.replace("Niemand in het dorp wist hoe de koe daarboven kwam.", sel("Niemand in het dorp wist hoe de koe daarboven kwam.")) : x) }) }),
  "rd-26": () => rdPhone({ bars: "down", body: text({ f: (x, k) => (k === "p2" ? selBar({ at: "below", line: 2, tr: 'Nobody in the village knew how the cow got up there. The farmer sat in the <span class="rx-pw">pub</span> and thought.' }) + x.replace(u("kroeg"), `<span class="rx-pw">kroeg</span>`) : x) }) }),
  "rd-27": () => rdPhone({ bars: "down", body: text({ f: (x, k) => (k === "p3" ? selBar({ at: "above", line: 1, tr: "none" }) + x.replace("„Ik heb een plan”, zei hij.", sel("„Ik heb een plan”, zei hij.")) : x) }) }),
  // RD-28 to RD-30: the note pane with the keyboard, a long note at 360, the note marks.
  "rd-28": () => rdPhone({ bars: "down", body: text({ f: (x, k) => (k === "p1" ? selBar({ at: "below", line: 2, kind: "hl", color: "yellow", note: notePane() }) + x.replace(`op de ${u("toren")} staan`, hl(`op de ${u("toren")} staan`, "yellow", { held: true })) : H5(x)) }), over: keyboard() }),
  "rd-29": () => rdPhone({ w360: true, bars: "down", body: text({ f: (x, k) => (k === "p2" ? selBar({ at: "below", line: RD29_LINE, kind: "hl", color: "yellow", note: notePane(LONG), edit: true }) + H5(x).replace('<mark class="rx-hl" data-c="yellow">', '<mark class="rx-hl" data-c="yellow" data-held>') : H5(x)) }) }),
  "rd-30": () => rdPhone({ bars: "down", body: text({ f: (x, k) => (k === "p3" ? H5(x).replace("zei hij", `${hl("zei hij", "yellow", { note: true })}`) : H5(x)) }) }),
  // RD-31 to RD-33: the Highlights tab.
  "rd-31": () => rdPhone({ open: "contents", body: text({ f: H5 }), over: sheetOf(panel({ tab: "highlights" })) }),
  "rd-32": () => rdPhone({ open: "contents", body: text({ f: H5 }), over: sheetOf(panel({ tab: "highlights", notfound: true }), "rx-sheet--low") }),
  "rd-32b": () => rdPhone({ open: "contents", body: text({ f: H5 }), over: sheetOf(panel({ tab: "highlights", many: true })) }),
  "rd-33": () => rdPhone({ open: "contents", over: sheetOf(panel({ tab: "highlights", hlEmpty: true })) }),
  // RD-35 to RD-37: Search in this text.
  "rd-35": () => rdPhone({ open: "contents", body: text({ f: (x, k) => (k === "p1" ? x.replace(u("toren"), `<mark class="rx-m" data-cur>${u("toren")}</mark>`) : x.replace("een toren?", `een <mark class="rx-m">toren</mark>?`)) }), over: sheetOf(panel({ q: "toren" })) }),
  "rd-36": () => rdPhone({ open: "contents", over: sheetOf(panel({ q: "olifant", none: true })) }),
  "rd-37": () => rdPhone({ open: "contents", over: sheetOf(panel({ q: "tor", caret: true }), "rx-sheet--kb") + keyboard() }),
  // RD-39 to RD-42: Show grammar.
  "rd-39": () => rdPhone({ open: "more", over: pop(picker()) }),
  "rd-40": () => rdPhone({ open: "more", over: pop(picker({ full: true })) }),
  "rd-41": () => rdPhone({ chip: chip(), body: text({ f: (x, k) => (k === "p2" ? x.replace("dacht na", `${gHit("dacht", true)} ${gHit("na", true)}`) : k === "p3" ? x.replace("kwam binnen", `${gHit("kwam")} ${gHit("binnen")}`) : x) }) }),
  "rd-42": () => rdPhone({ chip: chip(true) }),
  // RD-44: Scroll with the other paragraphs at 28%. RD-43, focus mode, is a computer frame.
  "rd-44": () => rdPhone({ mode: "scroll", bars: "down", body: text({ fade: 1 }) }),
  // RD-45, RD-46: the Aa sheet, Book in Gloss, Scroll in Read.
  "rd-45": () => rdPhone({ rmode: "gloss", open: "aa", body: text({ rmode: "gloss" }), over: `<div class="dlg-scrim rx-scrim" data-close></div><div class="sheet rx-sheet rx-aa-s" role="dialog" aria-modal="true" aria-label="Reading controls"><button type="button" class="grab rx-grab" aria-label="Close"></button>${aa({ rmode: "gloss" })}</div>` }),
  "rd-45b": () => P_FRAMES["rd-45"]().replace("rx-aa-s\"", "rx-aa-s\" data-down"),
  "rd-46": () => rdPhone({ mode: "scroll", open: "aa", over: `<div class="dlg-scrim rx-scrim" data-close></div><div class="sheet rx-sheet rx-aa-s" role="dialog" aria-modal="true" aria-label="Reading controls"><button type="button" class="grab rx-grab" aria-label="Close"></button>${aa({ mode: "scroll", rmode: "read" })}</div>` }),
  // RD-48: the "…" menu, a popover on every width (C3).
  "rd-48": () => rdPhone({ open: "more", over: pop(moreMenu()) }),
  // RD-57: the end of a story.
  "rd-57": () => rdPhone({ bars: "down", ft: { page: 7, of: 7, left: "", ticks: [] }, body: `<p lang="nl">Die avond stond de koe weer in de wei. Ze at gras en keek naar de toren, alsof er niets was gebeurd.</p>${END()}` }),
  "rd-57b": () => rdPhone({ bars: "down", ft: { page: 7, of: 7, left: "", ticks: [] }, body: `${LAST}${END("low")}` }),
  "rd-57c": () => rdPhone({ bars: "down", ft: { page: 7, of: 7, left: "", ticks: [] }, body: `${LAST}${END("level")}` }),
};

/* ---------- The word card in place (G16, G17, C5, decision 37) ---------- */
const UT = (w = "woont", lift = false) => `<h2 lang="nl">Een dag in Utrecht</h2><p lang="nl">Ik bel mijn zus op. Ze ${w} in Utrecht, een mooie stad met veel <u>grachten</u>.</p><p lang="nl">Vandaag staat zij vroeg op omdat de <u>trein</u> om acht uur <u>vertrekt</u>. Ze neemt een boek mee, want de <u>reis</u> duurt lang.</p>${lift ? `<p lang="nl">In de trein leest ze haar boek. Bij Amersfoort kijkt ze naar buiten.</p>` : ""}`;
const woont = (on = true) => `<button type="button" class="rd-w"${on ? " data-sel" : ""}>woont</button>`;
const utrecht = (o = {}) => rdPhone({ title: "Een dag in Utrecht", ft: { page: 1, of: 1, left: "1 min left", ticks: [] }, ...o });
Object.assign(P_FRAMES, {
  // RD-50: a hold on "grachten" with the card at its peek (1), then the card closes and the word is selected (2).
  "rd-50a": () => utrecht({ bars: "down", body: UT(woont()).replace("<u>grachten</u>", `<span class="rx-hold" style="--p:0.6"><u>grachten</u></span>`), over: `</div>${wordCard("wonen", { snap: "peek", st: "learning" })}<div hidden>` }),
  "rd-50b": () => utrecht({ bars: "down", body: UT(woont(false)).replace("<p lang=\"nl\">Ik bel", `<div class="rx-pp">${selBar({ at: "below", line: 1 }).replace("<!--/pop-->", "")}<p lang="nl">Ik bel`).replace("grachten</u>.</p>", "grachten</u>.</p></div>").replace("<u>grachten</u>", sel("<u>grachten</u>")) }),
  // RD-52: "Grammar in this sentence" on the card (G17): the frequent topics last, muted.
  "rd-52": () => utrecht({ bars: "down", body: UT(woont()), over: `</div><div class="rx-g17">${wordCard("wonen", { snap: "full", tab: "sentence", st: "learning", freq: true })}</div><div hidden>` }),
  // RD-58: Scroll, the card at its peek, the tapped word lifted above it with scrollBy (C5).
  "rd-58": () => utrecht({ mode: "scroll", bars: "down", ft: {}, body: `<p lang="nl">In de trein naar Utrecht zit een man met een grote hond. De hond kijkt naar buiten.</p>` + UT(`<button type="button" class="rd-w" data-sel>woont</button>`, true).replace('<h2 lang="nl">Een dag in Utrecht</h2>', ""), over: `</div>${wordCard("wonen", { snap: "peek", st: "learning" })}<div hidden>` }),
});
// RD-56: Esc and Back, three stills: the card over Show grammar, then each Esc or Back.
const ESC = (n) => {
  const body = UT(woont(n === 0)).replace("<u>grachten</u>", n < 2 ? gHit("<u>grachten</u>", true) : "<u>grachten</u>");
  const card = n === 0 ? `</div>${wordCard("wonen", { snap: "peek", st: "learning" })}<div hidden>` : "";
  return utrecht({ chip: n < 2 ? chip().replaceAll("Separable verbs", "Plural nouns (-en and -s)").replace("2/4", "1/1") : "", body, over: card });
};
for (let n = 0; n < 3; n++) P_FRAMES[`rd-56-${n + 1}`] = () => ESC(n);

/* ---------- The computer frames ---------- */
// The reader's bar on a computer (C1): the sidebar toggle, Contents, back with the title; the mode
// segment, Focus mode, Aa, ⋯ and the bookmark at the far right.
// tight (1024): the title stays and gives way first (…), before the four modes, as 0.4.7's bar
// does at every computer width (reader.css at origin/main: .rbar-title, flex 1 1 0, ellipsis).
function barDesk({ bm = false, rmode = "read", open = "", title = "De koe op de toren", tight = false } = {}) {
  const on = (k) => (open === k ? ' aria-expanded="true" data-open' : ' aria-expanded="false"');
  const modes = `<span class="tabs rx-seg rx-modes" role="radiogroup" aria-label="Reading mode">${Object.entries(MODES).map(([k, l]) => `<button type="button" role="radio" aria-checked="${k === rmode}">${l}</button>`).join("")}</span>`;
  return `<header class="rx-bar rx-bar--desk" role="toolbar" aria-label="Reader">${ib("panel-left", "Collapse the sidebar")}${ib("table-of-contents", "Contents", on("contents"))}<a class="rx-back rx-back--desk" data-go="library" data-dir="back"><span aria-hidden="true">‹</span> Library</a><span class="rx-tt rx-tt--desk${tight ? " rx-tt--give" : ""}" lang="nl" dir="auto">${title}</span><span class="rx-kn">92% known</span><span class="rx-sp"></span>${modes}${ib("maximize-2", "Focus mode")}<button type="button" class="rx-ib rx-aa" aria-label="Reading controls"${on("aa")}>Aa</button>${ib("ellipsis", "More reading options", ` aria-haspopup="true"${on("more")}`)}${rib(bm)}</header>`;
}
// Book on a computer: two pages side by side while each stays 300 px wide (C12), in a ruled frame.
const MORE_L = `<p lang="nl">Buiten viel de regen op de daken. In de kroeg werd het warm en druk, en iedereen had een idee.</p>`;
const MORE_R = `<p lang="nl">„Kom maar”, riep de bakker zacht. Hij hield een groot stuk brood omhoog.</p><p lang="nl">De koe deed een stap naar voren. De kinderen hielden hun adem in.</p>`;
const PAGE_L = () => `<h3 class="rx-h" lang="nl">${P.h1}</h3><p lang="nl">${P.p1}</p><p lang="nl">${P.p2}</p><p lang="nl">${P.p3}</p>${MORE_L}`;
const PAGE_R = () => `<h3 class="rx-h" lang="nl">${P.h2}</h3><p lang="nl">${P.p4}</p><p lang="nl">${P.p5}</p><p lang="nl">Toen de koe het brood rook, draaide ze langzaam haar kop naar het plein.</p>${MORE_R}`;
function rdDesk(o = {}) {
  const { mode = "book", bars = "up", bm = false, rmode = "read", contents = "", card = "", L, R, scroll, ft = {}, over = "", spread = true, open = "", tight = false } = o;
  // Focus mode keeps the scrub line and the place, as 0.4.7 does (N7).
  const top = bars === "focus" ? FOCUS : bars === "up" ? barDesk({ bm, rmode, open, tight }) : `<div class="rd-top rx-down rx-down--desk"><span class="rd-left"><span class="rd-title" lang="nl">De koe op de toren</span></span><span class="rd-float"><button type="button" class="rd-more" aria-label="More reading options">${icon("ellipsis", 18)}</button>${rib(bm)}</span></div>`;
  const textEl = mode === "book"
    ? `<div class="rx-book${spread ? "" : " rx-book--one"}"><div class="rx-pg">${L ?? PAGE_L()}</div>${spread ? `<div class="rx-pg">${R ?? PAGE_R()}</div>` : ""}</div>`
    : `<div class="rx-scroll">${scroll ?? `${text({})}<p lang="nl">Toen de koe het brood rook, draaide ze langzaam haar kop naar het plein.</p>`}</div>`;
  const f = mode === "book" ? foot({ mode, bars: bars === "focus" ? "up" : bars, page: 4, of: 7, ticks: [2, 4], ...ft }) : foot({ mode });
  // Only .rx-main, the text and its foot, takes a reading theme. The word panel, the Contents
  // column and the popovers keep the app's theme (open point 3, I1).
  return `<div class="rx-dw${o.narrow ? " rx-dw--narrow" : ""}${tight ? " rx-dw--tight" : ""}"><div class="rd rx rx--desk" data-mode="${mode}" data-rmode="${rmode}" data-bars="${bars}">${top}<div class="rx-cols">${contents ? `<aside class="rx-col" aria-label="Contents">${contents}</aside>` : ""}<div class="rx-main">${textEl}${f}</div>${over}</div></div>${card ? `<aside class="rx-wp">${card}</aside>` : ""}</div>`;
}
// build.mjs puts each in T.desk("library", …) with these options.
const D = (html, o = {}) => ({ html, o: { badge: "16", ...o } });
export const D_FRAMES = [
  ["RD-07 The bar, bars up, Book, Contents after the sidebar toggle", () => D(rdDesk({}))],
  ["RD-08 Bars down, Scroll", () => D(rdDesk({ mode: "scroll", bars: "down" }))],
  ["RD-12 The Contents column, 330 px, Scroll", () => D(rdDesk({ mode: "scroll", open: "contents", contents: panel({ side: true, bms: true, scroll: true }) }))],
  ["RD-14 Scroll margin marks, removable on a computer", () => D(rdDesk({ mode: "scroll", bm: true, scroll: text({ f: (x, k) => (k === "p2" ? `<span class="rx-mm" data-hover><span class="rx-mmr">${RIB}</span><button type="button" class="rx-mmx" aria-label="Remove the bookmark">${icon("x", 14)}</button></span>` + x : k === "p4" ? `<span class="rx-mm"><span class="rx-mmr">${RIB}</span></span>` + x : x) }) + `<p lang="nl">Toen de koe het brood rook, draaide ze langzaam haar kop naar het plein.</p>` }))],
  ["RD-18 The selection bar in one row", () => D(rdDesk({ L: `<h3 class="rx-h" lang="nl">${P.h1}</h3><p lang="nl">${P.p1}</p>${pp(selBar({ at: "above", line: 1, one: true }) + P.p2.replace(`De boer zat in de ${u("kroeg")} en dacht na.`, sel(`De boer zat in de ${u("kroeg")} en dacht na.`)))}<p lang="nl">${P.p3}</p>${MORE_L}` }))],
  ["RD-22 Highlights in Side by side, on the Dutch only", () => D(rdDesk({ rmode: "side", L: SBS(H5), R: `<h3 class="rx-h" lang="nl">${P.h2}</h3>${[["De volgende ochtend rook het hele dorp naar brood.", "The next morning the whole village smelled of bread."], [`De bakker zette een grote ${u("mand")} op het ${lw("plein")} en wachtte.`, "The baker put a big basket on the square and waited."], ["Om acht uur kwamen de kinderen met hun fietsen.", "At eight the children came with their bikes."]].map(([nl, en]) => sbRow(nl, en)).join("")}` }))],
  ["RD-34 Export beside the count in Highlights", () => D(rdDesk({ open: "contents", contents: panel({ side: true, tab: "highlights" }), L: text({ f: H5, more: false }) }))],
  ["RD-38 Search in the Contents column", () => D(rdDesk({ open: "contents", contents: panel({ side: true, q: "toren" }), L: text({ more: false, f: (x, k) => (k === "p1" ? x.replace(u("toren"), `<mark class="rx-m" data-cur>${u("toren")}</mark>`) : x.replace("een toren?", `een <mark class="rx-m">toren</mark>?`)) }) }))],
  ["RD-43 Focus mode", () => D(rdDesk({ bars: "focus" }), { bare: true })],
  ["RD-47 The Aa panel", () => D(rdDesk({ open: "aa", over: pop(aa({ mode: "book", rmode: "read", desk: true }), "rx-aa-p") }))],
  ["RD-49 The ⋯ menu", () => D(rdDesk({ rmode: "cloze", open: "more", L: text({ rmode: "cloze", more: false }), over: pop(moreMenu({ cloze: true, keys: true }), "rx-more-p") }))],
  ["RD-51 Translate open beside the word panel", () => D(rdDesk({ spread: false, L: `<h3 class="rx-h" lang="nl">${P.h1}</h3><p lang="nl">${P.p1}</p>${pp(selBar({ at: "below", line: 0, one: true, tr: "Nobody in the village knew how the cow got up there." }) + P.p2.replace("Niemand in het dorp wist hoe de koe daarboven kwam.", sel("Niemand in het dorp wist hoe de koe daarboven kwam.")).replace(u("kroeg"), `<button type="button" class="rd-w" data-sel>kroeg</button>`))}<p lang="nl">${P.p3}</p>`, card: wordCard("kroeg", { side: true, st: "learning" }) }))],
  ["RD-53 The Contents column, the text and the word panel, at 1440", () => D(rdDesk({ open: "contents", contents: panel({ side: true }), spread: false, L: text({ f: (x) => x.replace(u("kroeg"), `<button type="button" class="rd-w" data-sel>kroeg</button>`) }), card: wordCard("kroeg", { side: true, st: "learning" }) }))],
  ["RD-54 The same at 1280", () => D(rdDesk({ open: "contents", contents: panel({ side: true }), spread: false, L: text({ f: (x) => x.replace(u("kroeg"), `<button type="button" class="rd-w" data-sel>kroeg</button>`) }), card: wordCard("kroeg", { side: true, st: "learning" }), narrow: true }), { w: 1280, h: 800 })],
  ["RD-55 The same at 1024, Book as one page", () => D(rdDesk({ open: "contents", contents: panel({ side: true }), spread: false, L: text({ more: false, f: (x) => x.replace(u("kroeg"), `<button type="button" class="rd-w" data-sel>kroeg</button>`) }), card: wordCard("kroeg", { side: true, st: "learning" }), narrow: true, tight: true }), { w: 1024, h: 768, icons: true })],
];
