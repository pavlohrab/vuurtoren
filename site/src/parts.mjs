// The parts both pages share: icons, links, header, footer, the review cards, the covers.
import fs from "fs";
import { icon as appIcon, cov } from "./app/screens.mjs";
import { desk, still } from "./app/screens2.mjs";
import { lighthouseG } from "./app/art.mjs";
import { LOGO_BOX, NIGHT, PAPER, logoShapes } from "../../scripts/icons/art.mjs";
import { TODAY, DAY, STORY, NEWS, STARTS, NEWS_URL } from "./facts.mjs";
// Icons the app mock does not use are drawn here, on the same 24 px grid and 1.5 px line (Lucide).
const MORE = {
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  share: '<path d="M12 15V3M8 6.5L12 2.5l4 4M7.5 10H5v11.5h14V10h-2.5"/>',
  "square-plus": '<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M12 8v8M8 12h8"/>',
  compass: '<circle cx="12" cy="12" r="9.5"/><path d="M15.8 8.2l-2.2 5.4-5.4 2.2 2.2-5.4z"/>',
  monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
  smartphone: '<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M12 18h.01"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>',
  server:
    '<rect x="2" y="3" width="20" height="7" rx="1"/><rect x="2" y="14" width="20" height="7" rx="1"/><path d="M6 6.5h.01M6 17.5h.01"/>',
  cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.7-9h1.8a4.5 4.5 0 1 1 0 9z"/>',
  minus: '<path d="M7 12h10"/>',
};
const have = new Set(
  Object.keys(
    JSON.parse(fs.readFileSync(new URL("./app/icons-cache.json", import.meta.url), "utf8")),
  ),
);
export const icon = (n, s = 20, cls = "") =>
  MORE[n]
    ? `<svg class="${cls}" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${MORE[n]}</svg>`
    : have.has(n)
      ? appIcon(n, s, cls)
      : (() => {
          throw new Error("no icon " + n);
        })();
export const go = icon("arrow-right", 18, "go");
export const S = "https://vuurtoren.app/",
  GH = "https://github.com/pavlohrab/Vuurtoren",
  REL = GH + "/releases/latest/download/";
export const nl = (t) => `<span lang="nl">${t}</span>`;
// The arrow stays on the line of the last word.
export const arrow = (t) => t.replace(/\S+$/, (w) => `<span class="v-nw">${w}${go}</span>`);
export const link = (t, href) => `<a class="v-link" href="${href}">${arrow(t)}</a>`;
export const btn = (t, href, k = "") =>
  `<a class="v-btn${k ? " v-btn--" + k : ""}" href="${href}">${t}</a>`;
// The app's own drawing, for light (d) and for dark (n).
const lighthouse = (colors, cls) =>
  `<svg class="${cls}" xmlns="http://www.w3.org/2000/svg" width="34" height="34" viewBox="${LOGO_BOX}" aria-hidden="true">${logoShapes.map(({ d, part }) => `<path d="${d}" fill="${colors[part]}"/>`).join("")}</svg>`;
export const mark = `<span class="v-ico" aria-hidden="true">${lighthouse(PAPER, "d")}${lighthouse(NIGHT, "n")}</span>`;

const PROD = `<a href="#desktop"><b>Desktop</b><span>Windows, macOS, Linux. All the functionality.</span></a><a href="#phone"><b>Phone</b><span>Android and iPhone. Read and review on the go.</span></a><a href="#r-h"><b>Vuurtoren Sync<span class="v-tag">Planned</span></b><span>Sign in and your devices sync.</span></a>`;
const REST = `<a href="#how">How it works</a><a href="#docs">Docs</a><a href="#about">About</a>`;
// The page you are on, for the links of the header.
const cur = (h, here) => h.replace(`href="#${here}"`, `href="#${here}" aria-current="page"`);
const GET = { phone: "#ins-h", desktop: "#dl-h" };
// skip: where "Skip to content" lands, when that is another page than the one the links mark (the docs).
// slim: the name alone, for a page with one task (connect).
const brand = (id) =>
  `<header class="v-nav"><a class="v-skip" href="#${id}-main">Skip to content</a><div class="v-in"><a class="v-brand" href="#home">${mark}<span class="v-brand-n">Vuurtoren</span><span class="v-tag">BETA</span></a>`;
export const header = (here, { skip = here, slim = false } = {}) =>
  slim
    ? `${brand(skip)}</div></header>`
    : `${brand(skip)}
<nav class="v-links" aria-label="Main"><details class="v-menu"${here === "phone" || here === "desktop" ? " data-here" : ""}><summary>Products ${icon("chevron-down", 16, "chev")}</summary><div class="v-pop">${cur(PROD, here)}</div></details>${cur(REST, here)}</nav>
<button type="button" class="v-theme" data-theme-btn>${icon("monitor", 18, "s")}${icon("sun", 18, "l")}${icon("moon", 18, "d")}</button>
<details class="v-menu v-menu--m"><summary>${icon("menu", 20)}Menu</summary><div class="v-pop">${cur(PROD, here)}${cur(REST, here).replace(/>([^<]+)<\/a>/g, "><b>$1</b></a>")}<button type="button" class="v-theme-m" data-theme-btn>Theme<span data-theme-l></span></button></div></details>
${btn("Download", GET[here] || "#g-h", "p").replace("v-btn--p", "v-btn--p v-btn--s")}</div></header>`;
export const footer = `<footer class="v-foot2"><div class="v-in"><nav aria-label="Footer"><a href="#home">vuurtoren.app</a><a href="#desktop">Desktop</a><a href="#phone">Phone</a><a href="#how">How it works</a><a href="#docs">Docs</a><a href="#about">About</a><a href="#privacy">Privacy</a><a href="${GH}">GitHub</a></nav><span>MIT, content CC BY-SA</span></div></footer>`;

// The page's own text, where "Skip to content" lands.
export const main = (here, h) => `<main id="${here}-main" tabindex="-1">${h}</main>`;
// Bands over the full width: a sheet between two lines, and the teal cloth of the Texel cover.
export const band = (id, h) =>
  `<section class="v-sec" id="${id}" aria-labelledby="${id}-h"><div class="v-band"><div class="v-in v-sec-in">${h}</div></div></section>`;
export const cloth = (id, h) =>
  `<section class="v-sec" id="${id}" aria-labelledby="${id}-h"><div class="v-cloth"><div class="v-in">${h}</div></div></section>`;
// Sets the theme before the first paint. It stands in the <head> of every page.
export const themeHead = `<script>(()=>{let t;try{t=localStorage.getItem("vuurtoren-theme")}catch{}t=new URLSearchParams(location.search).get("theme")||t;if(t!=="light"&&t!=="dark")t=matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light";document.documentElement.dataset.theme=t})()</script>`;

// A deck of review cards, as Review in the app: Show answer, then the four answers. You can swipe.
// once: one card, which ends on its next review.
export const deck = (
  cards,
  open = false,
  once = false,
) => `<div class="v-deck" data-deck${open ? " data-a data-open" : ""}${once ? " data-once" : ""}><div class="v-stack">${cards.map(([w, s, en], i) => `<div class="rv-card" data-c${i ? " data-back" : ""}><p class="ls-word" lang="nl">${w}</p><p class="cr-q" lang="nl">${s}</p><p class="v-ans">${en}</p>${once ? `<p class="v-nextr" role="status"></p>` : ""}</div>`).join("")}</div>
<div class="v-foot"><button type="button" class="v-btn v-btn--p v-show" data-show>Show answer</button><div class="rv-bs" role="group" aria-label="How well did you know it?">${[
  ["left", "Again", "10 min", "arrow-left"],
  ["down", "Hard", "2 days", "arrow-down"],
  ["right", "Good", "5 days", "arrow-right"],
  ["up", "Easy", "11 days", "arrow-up"],
]
  .map(
    ([d, t, iv, ic]) =>
      `<button type="button" class="rv-b" data-rv-b="${d}"><b>${d === "right" ? t + icon(ic, 15) : icon(ic, 15) + t}</b><span>${iv}</span></button>`,
  )
  .join("")}</div></div></div>`;

// A still of the app that nothing on the page can reach.
export const inert = (h) =>
  h
    .replace(/ id="[^"]*"/g, "")
    .replace(/ (for|aria-(labelledby|controls|describedby))="[^"]*"/g, "")
    .replace(/<a [^>]*>/g, (a) => a.replace("<a", "<span").replace(/ href="[^"]*"/, ""))
    .replace(/<\/a>/g, "</span>")
    .replace(/ role="dialog"[^>]*?aria-label="More"/g, "");
// The phone, one shape for the whole site: 412 x 880, Android's status bar and home bar, the app between them.
// safari: the page is open in Safari, with its address bar at the foot. flight: flight mode is on.
const BARS =
  '<path d="M1 9.500h2.600v3.500H1zM5 7h2.600v6H5zM9 4.300h2.600v8.700H9zM13 1.500h2.600v11.500H13z"/>';
const FLIGHT = `<svg aria-hidden="true" class="v-ph-fl" width="20" height="20" viewBox="0 0 24 24"><path d="M10.5 9V4.2a1.5 1.5 0 0 1 3 0V9l8 5v2l-8-2.4v4.6l2.3 1.7V21.300L12 20.200l-3.800 1.100v-1.400l2.300-1.700v-4.600L2.500 16v-2z"/></svg>`;
export const phone = (h, label) => shell(inert(h), label);
// The same phone with a still picture of the app: name is a phone's picture of site/shoot-app.mjs. The frame has the
// label, so the picture itself says nothing.
export const phonePicture = (name, label, { safari = false, flight = false } = {}) =>
  shell(`<div class="v-ph-pic">${picture(name, "")}</div>`, label, safari, flight);
const shell = (inside, label, safari, flight) =>
  `<div class="v-ph${safari ? " v-ph--saf" : ""}" role="img" aria-label="${label}"><div class="v-ph-s"><div class="v-ph-bar"><span>9:41</span>${flight ? FLIGHT : ""}<svg aria-hidden="true" width="52" height="14" viewBox="0 0 52 14">${safari ? BARS : '<path d="M1 13L14 1V13Z"/>'}<rect x="22" y="2" width="26" height="11" rx="3" fill="none" stroke="currentColor" stroke-width="1.5"/><rect x="24.5" y="4.5" width="17" height="6" rx="1"/><path d="M49.5 5.5h1.5v4h-1.5z"/></svg></div>${inside}${safari ? `<div class="v-saf"><span class="v-saf-a">app.vuurtoren.app</span><span class="v-saf-i">${icon("chevron-left", 26)}${icon("share", 26, "v-saf-s")}${icon("book-open", 26)}</span></div>` : ""}<i class="v-ph-home"></i></div></div>`;

// A still picture of the app, light and dark (site/shoot-app.mjs). Only the one of the page's theme loads: the other
// has no box, and a lazy picture without a box doesn't load. Without scripts the page is light, and there the dark one
// is empty. small: the pictures for narrower screens, [name, up to this width], the narrowest first.
const sizeOf = (file) => {
  const b = fs.readFileSync(new URL(`../${file}`, import.meta.url));
  if (b.toString("latin1", 12, 16) !== "VP8X") throw new Error("no size in " + file);
  return `width="${b.readUIntLE(24, 3) + 1}" height="${b.readUIntLE(27, 3) + 1}"`;
};
export const picture = (name, alt, small = []) =>
  ["light", "dark"]
    .map((t) => {
      const file = (n) => `img/app/${n}-${t}.webp`;
      const none = t === "dark" ? `<source media="(scripting: none)" srcset="data:,">` : "";
      const less = small
        .map(
          ([n, w]) => `<source media="(max-width: ${w}px)" srcset="${file(n)}" ${sizeOf(file(n))}>`,
        )
        .join("");
      return `<picture class="v-pic" data-pic="${t}">${none}${less}<img src="${file(name)}" ${sizeOf(file(name))} alt="${alt}" loading="lazy" decoding="async"></picture>`;
    })
    .join("");

// The laptop: the app's window on a computer, and a narrower one for a phone's width.
// xl: the full window, 1440 x 900, with the names in the sidebar.
export const laptop = (alt, { xl = false } = {}) =>
  `<div class="v-lap${xl ? " v-lap--xl" : ""}"><div class="v-lid">${picture(xl ? "reader-full" : "reader-window", alt, [["reader-narrow", 800], ...(xl ? [["reader-window", 1100]] : [])])}</div><div class="v-base"></div></div>`;
// A part of a phone screen without the phone, as a sheet: as wide as its column and as high as what it shows.
// cls names the crop; pages.css says what it leaves out.
export const crop = (h, label, cls = "") =>
  `<div class="v-crop ${cls}" role="img" aria-label="${label}"><div class="v-crop-s">${inert(still(h, { bare: true }))}</div></div>`;
// A window of the app without a device, as wide as its column.
export const pane = (
  h,
  label,
  { at = "", w = 1085, hh = 678, bare = false, icons = true, cls = "" } = {},
) =>
  `<div class="v-pane ${cls}" role="img" aria-label="${label}" style="--pw:${w};--ph:${hh}"><div class="v-pane-s">${inert(desk(at, h, { badge: String(TODAY.left), w, h: hh, icons, bare }))}</div></div>`;

// Google Play answers 404 to everyone who is not a tester, so its button leads to the steps on Beta. When the
// app is public there, this becomes the address in Google Play.
export const PLAY = "#play-h";
// The story of the day and its first news text, as the app publishes them: the cover, the kind, the level and
// the words. The site doesn't know how much a visitor knows, so it doesn't say it. How the site gets them: site-mock-plan.md.
const DAILY = [
  ["Today's story", STORY],
  [`News, <a href="${NEWS_URL}">${NEWS[4]}</a>`, NEWS],
];
export const daily = `<div class="v-day" data-late><h3 class="v-day-h">Today's story and news <time datetime="${DAY[0]}">${DAY[1]}</time></h3><ul>${DAILY.map(([k, [t, n, , art]], i) => `<li><div class="v-day-c" aria-hidden="true">${cov(t, { art })}</div><div><p class="v-day-t" lang="nl">${t}</p><p class="v-day-k">${k}</p><p class="v-day-s" lang="nl">${STARTS[i]}</p><p class="v-day-m"><b>A2</b> ${n} words</p></div></li>`).join("")}</ul></div>`;

// The Library's covers. A picture belongs to a story by a word of its title, as in the app.
const BOOKS = [
  ["De kat van iedereen", "A1", 1, 0],
  ["De eerste fiets", "A1", 0, 0],
  ["De vuurtoren van Texel", "A2", 0, 5],
  ["De laatste bakker", "A2", 0, 3],
  ["Het rijexamen", "A2", 0, 7],
  ["De steenhouwer", "A2", 2, 1],
  ["De Elfstedentocht", "A2", 0, 11],
  ["De vrijmarkt", "B1", 2, 5],
  ["De boekenkist", "B1", 2, 7],
  ["Het huis aan de wierde", "B2", 0, 2],
];
export const shelf = `<div class="v-in"><h3 class="v-shelf-h">35 stories come with the app, from A1 to B2.</h3></div><ul class="v-shelf" data-late tabindex="0" aria-label="Stories in the app">${BOOKS.map(([t, lv, a, b]) => `<li>${cov(t, { art: [a, b] })}<small>${lv}</small></li>`).join("")}</ul>`;
export const head = (h, id, text = "") =>
  `<div class="v-head${text ? " v-head--two" : ""}"><h2 id="${id}">${h}</h2>${text ? `<div>${text}</div>` : ""}</div>`;
export const u = (t) => `<u>${t}</u>`;

/* An exercise you can do: put the words in order. The tiles are the app's. start: the words that are already placed.
   also: another right order. */
export const order = (en, answer, tiles, start, also = "") =>
  `<div class="v-ord" data-ord="${answer}" data-start="${start.join(" ")}"${also ? ` data-also="${also}"` : ""}><h3>Put the words in order</h3><p class="v-ord-en">${en}</p><div class="v-ord-a" role="group" aria-label="Your sentence"></div><div class="v-ord-p" role="group" aria-label="Words">${tiles.map((t) => `<button type="button" class="v-tile" lang="nl">${t}</button>`).join("")}</div><p class="v-ord-r" role="status"></p><button type="button" class="v-btn v-btn--p" data-ord-go>Check</button></div>`;
/* An exercise you can do: type the word that is left out of a sentence. */
export const fill = (before, word, after, en) =>
  `<form class="v-ord v-fill" data-fill="${word}" novalidate><h3>Fill in the missing word</h3><p class="v-fill-s" lang="nl">${before} <input type="text" lang="nl" aria-label="The missing word" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="done"><noscript><b>${word}</b></noscript> ${after}</p><p class="v-ord-en">${en}</p><div class="v-fill-b"><p class="v-fill-h"><button type="button" class="v-link" data-fill-h>${arrow("Show a hint")}</button><span lang="nl" role="status"></span></p><p class="v-ord-r" role="status"></p></div><button type="submit" class="v-btn v-btn--p" disabled><span>Check</span> <span class="key" aria-hidden="true">Enter</span></button></form>`;
// Support, the last part of a page.
const PAY = `${btn("iDEAL or card (bunq.me)", "https://bunq.me/vuurtorenapp")}${btn("PayPal (Ko-fi)", "https://ko-fi.com/pavlohrab")}`;
export const thanks = `<section class="v-in v-support v-support--p" aria-label="Support"><p class="v-thx"><b>Vuurtoren is made by one person.</b> If it helps you learn, you can support it.</p><div class="v-act">${PAY}</div></section>`;

/* What works where, on the phone page: the rows that differ, and the rest folded. here: the marked column. */
const Y = `<span class="v-sr">yes</span>${icon("check", 20)}`,
  N = `<span class="v-sr">no</span>${icon("minus", 18)}`;
const ROWS = [
  ["Reading"],
  ["Prewritten stories to read (A1–B2 level)", Y, Y, Y, Y],
  ["Reading modes", Y, Y, Y, Y],
  ["Recorded words, sentences and stories", Y, "Android, download", Y, Y],
  ["Paste text or add a web link", Y, N, Y, Y],
  ["Add PDFs and photos of pages", Y, N, Y, Y],
  ["Translation and grammar in your texts", Y, "Android*", Y, Y],
  ["Words"],
  ["Daily review with FSRS", Y, Y, Y, Y],
  ["Import data from Anki", Y, Y, Y, Y],
  ["Review in Anki", Y, "later", "later", "later"],
  ["Practice"],
  ["Grammar lessons, A1 to C1", Y, Y, Y, Y],
  ["Exercises from what you read", Y, "fewer kinds", Y, Y],
  ["A2 inburgeringsexamen practice", Y, Y, Y, Y],
  ["AI with your own key", Y, Y, Y, Y],
  ["Your data"],
  ["Works offline", Y, Y, Y, Y],
  ["Cost", "free", "free", "free, or your server", "planned"],
];
// A row that is the same in every column goes under the fold.
const same = (r) => r.length > 1 && r.slice(1).every((c) => c === Y),
  DIFF = ROWS.filter((r) => r.length > 1 && !same(r)),
  ALL = ROWS.filter(same);
const planned = `<span class="v-tag">Planned</span>`;
export const compare = (id, here) => {
  const off = (i) => (i === here ? "" : " off"),
    me = (i) => (i === here ? " data-here" : "");
  const cell = (c, i) =>
    `<td class="c${i + 1}${c === N ? " no" : ""}${i === 3 ? " soon" : ""}${off(i)}"${me(i)}>${c}</td>`;
  return `<section class="v-sec" id="${id}" aria-labelledby="${id}-h"><div class="v-in">${head("What works where", `${id}-h`, `<p class="v-lead">You can read the stories that come with the app, review your words and practice on your phone without connecting another device. To add a text on an Android phone, pair it with your computer or connect it to a Vuurtoren server. You can't add texts on an iPhone.</p>`)}
<div class="v-cmp"><div class="v-ttabs" role="group" aria-label="Show one column">${["Computer", "Phone alone", "Phone + computer or server", "Vuurtoren Sync " + planned].map((t, i) => `<button type="button" data-col="${i + 1}" aria-pressed="${i === here}">${t}</button>`).join("")}</div>
<div class="v-tblw"><table class="v-tbl" aria-labelledby="${id}-h"><thead><tr><th scope="col"><span class="v-sr">What</span></th>${[
    ["Computer", "Windows, macOS, Linux"],
    ["Phone alone", "Android, and iPhone in Safari"],
    ["Phone + computer or server", "Android with your computer or your server"],
    ["Vuurtoren Sync", planned],
  ]
    .map(
      ([t, s], i) =>
        `<th scope="col" class="c${i + 1}${off(i)}"${me(i)}>${t}<small>${s}</small></th>`,
    )
    .join(
      "",
    )}</tr></thead><tbody>${DIFF.map((r) => `<tr><th scope="row">${r[0]}</th>${r.slice(1).map(cell).join("")}</tr>`).join("")}</tbody></table></div></div>
<details class="v-fold"><summary>Show what works everywhere ${icon("chevron-down", 18, "chev")}</summary><ul>${ALL.map((r) => `<li>${icon("check", 20)}<span>${r[0]}</span></li>`).join("")}</ul></details>
<div class="v-notes"><p>* For texts prepared on your computer and synced (the iPhone in Safari can't pair with a computer).</p><p>In a browser at <a href="https://app.vuurtoren.app">app.vuurtoren.app</a> you can't add your own texts. For that, use Vuurtoren on a computer, or on Android with your computer or your own server.</p></div></div></section>`;
};

/* "Where it is going" stands on About. The seven steps; about.mjs draws the coast behind them.
   Next is the check at each level. */
const stop = (s, when, t, p) =>
  `<li class="v-stop" data-s="${s}"><span class="v-stop-lh" aria-hidden="true">${s === "now" ? '<i class="v-stop-beam"></i>' : ""}<svg viewBox="0 0 40 72">${lighthouseG({ lit: s === "now", tone: s === "now" || s === "next" ? "ink" : "faint" })}</svg></span><span class="v-stop-when">${when}</span><h3>${t}</h3><p>${p}</p></li>`;
export const roadmap = `<section class="v-sec" id="roadmap" aria-labelledby="r-h"><div class="v-in">${head("Where it is going.", "r-h")}<div class="v-route"><ol class="v-stops">${stop("now", "Now", "Read, translate and learn", "You can use Vuurtoren on your computer and your Android phone, and on an iPhone in the browser.")}${stop("next", "Next", "A check at each level", "A short check shows if you are ready for the next level. You can skip it.")}${stop("next", "Next", "Review reminders", "If you turn them on, Vuurtoren reminds you when you have cards to review.")}${stop("then", "Then", "15,000 words in the deck", "The deck that comes with the app grows to the 15,000 most frequent words.")}${stop("then", "Then", "More stories to read", "More stories in the app, ready to read.")}${stop("later", "Later", "English with Dutch words", "You read an English text, and more and more of its words are in Dutch as you learn.")}${stop("later", "Later", "Vuurtoren Sync", "You sign in on each device and they sync, with nothing to set up.")}</ol></div></div></section>`;
