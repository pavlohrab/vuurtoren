// The desktop page: the app's whole window first, then your own texts.
import * as T from "./app/screens2.mjs";
import * as A from "./app/screens.mjs";
import { wordCard } from "./app/card.mjs";
import {
  icon,
  S,
  GH,
  REL,
  btn,
  link,
  header,
  footer,
  main,
  band,
  cloth,
  head,
  phone,
  laptopShot,
  shot,
  pane,
  crop,
  thanks,
} from "./parts.mjs";
import { readFull } from "./home.mjs";
import { LETTER } from "./facts.mjs";
import { path } from "./practice.mjs";

const need = (h, from, to) => {
  if (from instanceof RegExp ? !from.test(h) : !h.includes(from))
    throw new Error("not in the app's screen: " + from);
  return h.replace(from, to);
};
/* Check the text, with the page it was made from. The app mock draws the photo as gray lines; the app shows the photo.
   This is the text of that screen, as it stands printed in the book, with the blurred word the app asks about. */
const PRINT = `<div class="v-print" lang="nl"><p class="v-print-t">Markt en keuken</p><h4>Op de markt</h4><p>Wij kochten vis en kaas bij de kraam. De <b class="v-print-b">verkoper</b> gaf ons een stuk kaas om te proeven.</p><h4>Thuis</h4><p>We aten de vis met brood. Daarna dronken we koffie in de tuin.</p><p class="v-print-n">12</p></div>`;
const check = () =>
  need(
    need(
      T.add.check(),
      /(<div class="ck-page"[^>]*>).*?<b class="ck-hit"><\/b><\/div>/s,
      `$1${PRINT}</div>`,
    ),
    /(<div class="ck-crop"[^>]*>)<i><\/i>/,
    `$1<span class="v-print-c" lang="nl">De <b class="v-print-b">verkoper</b> gaf</span>`,
  );
/* The letter on the phone: the app's reader, with the word card of "afspraak" and its sentence in this letter. */
const letter = () =>
  T.still(
    need(
      need(
        A.reader("utrecht", { snap: "closed" })
          .split('<div class="rd-note">')[0]
          .replaceAll("Een dag in Utrecht", LETTER.title),
        /<p lang="nl">.*<\/p>/s,
        LETTER.lines
          .map(
            (l) =>
              `<p lang="nl">${l.replace("afspraak", '<button type="button" class="rd-w" data-sel>afspraak</button>')}</p>`,
          )
          .join(""),
      ),
      /$/,
      `<div class="rd-foot"><span>1 of 1</span><span>1 min left</span></div></div>`,
    ) +
      need(
        need(
          wordCard("afspraak", { snap: "peek" }),
          "Ik heb morgen een <u>afspraak</u> bij de dokter.",
          LETTER.lines[1].split(". ")[0].replace("afspraak", "<u>afspraak</u>") + ".",
        ),
        "I have an appointment at the doctor's tomorrow.",
        "Your appointment is on Tuesday at ten o'clock.",
      ),
    { bare: true },
  );
// These titles come straight after the title of the page, so for a screen reader they are of level 2.
const cap = (t, p, x = "") => `<li><h3 aria-level="2">${t}</h3><p>${p}</p>${x}</li>`;
// On a phone the laptop shows the app's narrower window, which has no contents, so they stand under their text.
const full = readFull(),
  contents = () =>
    `<div class="rd rx rx--desk">${need(full, /^.*?(<aside class="rx-col".*?<\/aside>).*$/s, "$1")}</div>`;
const hero = `<section class="v-dt"><div class="v-dt-b" aria-hidden="true"></div><div class="v-in"><h1>Use it on your computer.</h1>
<div class="v-dt-t"><p class="v-lead">Read your own Dutch texts and look up words as you go. Vuurtoren can keep your flashcards, or you can keep reviewing in Anki. You can start without an account.</p><div><div class="v-act">${btn("Download", "#dl-h", "p")}${btn("Install guide", S + "docs/install.html")}</div><p class="v-plat">Vuurtoren is free on Windows, macOS and Linux.</p></div></div>
<div class="v-dt-l">${laptopShot("Vuurtoren on a computer: two pages of a story, and the card of the word overnemen")}</div></div>
<div class="v-in"><ul class="v-caps">${cap("The contents", "Find your place in a long text, with your bookmarks and highlights.", crop(contents(), "The contents of De koe op de toren: seven chapters with their pages. You are in De regen.", "v-crop--toc"))}${cap("The page", "The new words to learn are highlighted, and the words you're learning are underlined.", shot("app-page", 760, 540, "A page with the new words vers, moe and overnemen highlighted", "v-shot--cap"))}${cap("The word card", "See what the word means in this sentence, hear it, and save it as a flashcard.", shot("app-card", 660, 469, "The card of the word overnemen: to take over", "v-shot--cap"))}</ul></div></section>`;

const src = (ic, t, p) => `<li>${icon(ic, 26)}<div><b>${t}</b><p>${p}</p></div></li>`;
const add = band(
  "add",
  `<div class="v-split v-add-h"><h2 id="add-h">Read what you want to read.</h2><p class="v-lead">A web page, a PDF, a photo of a page, or your textbook, unit by unit.</p></div>
<div class="v-add"><ul class="v-srcs">${src("globe", "A web page", "Give the address. Vuurtoren takes only the article.")}${src("clipboard", "Any Dutch text", "Paste or type it, such as an email or a letter.")}${src("file-text", "A PDF", "Choose the file on your computer.")}${src("camera", "A photo of a page", "Vuurtoren shows the words it couldn't read well, and you check them.")}${src("graduation-cap", `Your textbook<span class="v-tag">BETA</span>`, "Add a PDF, an EPUB or photos of the pages, and read it unit by unit.")}</ul>
<figure>${pane(check(), "Check the text: a photo of a page, and the word verkoper that was unclear in it", { at: "library", w: 800, hh: 612, cls: "v-pane--l v-pane--scan" })}${crop(check(), "Check the text: a photo of a page, and the word verkoper that was unclear in it", "v-crop--scan")}<figcaption>You check a photo of a page before you add it.</figcaption></figure></div>`,
);

const has = (t, p) => `<li><b>${t}</b><p>${p}</p></li>`;
const offline = `<section class="v-sec" id="offline-d" aria-labelledby="offd-h"><div class="v-in v-split v-offd"><div><h2 id="offd-h">Read offline.</h2><p class="v-lead">Once the language data is installed, you can read and look up words offline.</p></div><ul class="v-has">${has("Reading", "highlights the words and the grammar in any text")}${has("Dictionary", "shows what a word means in its sentence")}${has("Recordings", "of the common Dutch words, their example sentences and the stories")}</ul></div></section>`;

const anki = `<section class="v-sec" id="anki" aria-labelledby="anki-h"><div class="v-in">${head("Move your decks, or keep Anki.", "anki-h", `<p class="v-lead">Import your .apkg decks, or keep reviewing in Anki through AnkiConnect. AnkiConnect works only on the computer for now.</p>`)}
<div class="v-anki"><figure>${crop(T.first.choice(), "The question at the first start: move your Anki cards into Vuurtoren, or keep using Anki", "v-crop--anki")}</figure><div><h3 class="v-big">If you move them</h3><p>Your cards come with their review history and become Vuurtoren words. You can export them again.</p><h3 class="v-big">If you keep Anki</h3><p>You review in Anki, and Vuurtoren has no daily lessons. Reading, looking up words, Grammar, Talk and the exam all work.</p></div></div></div></section>`;

const practice = band(
  "practice-d",
  `<div class="v-split"><h2 id="practice-d-h">Practice what you've seen.</h2><div><p class="v-lead">The words you save while reading come back in short lessons, together with new words for your level and some grammar. You choose how many minutes a day you want to practice.</p>${link("How it works", "#h-practice")}</div></div>
<div class="v-today">${shot("app-today", 2200, 942, "Today in Vuurtoren: the lesson to go on with, the map of your route, and how far you are", "v-shot--l")}${shot("app-today-s", 1100, 750, "Today in Vuurtoren: the lesson to go on with, the map of your route, and how far you are", "v-shot--s")}</div>
${path}`,
);

// The letter as you add it, and the same letter on the phone, with its words worked out.
const pairing = cloth(
  "send",
  `<div class="v-send"><div class="v-send-t"><h2 id="send-h">Your computer prepares texts for your phone.</h2><p class="v-lead">Vuurtoren translates the words and matches the grammar locally. Preparing a text needs language tools that only run on a computer (or your own server). So, the phone gets the prepared text only if you sync.</p>
<div class="v-send-l"><p class="v-send-h" lang="nl">${LETTER.title}</p>${LETTER.lines.map((l) => `<p lang="nl">${l}</p>`).join("")}</div>
<h3>Vuurtoren on your phone.</h3><p>Pair your Android phone to send it texts you've added on your computer.</p><div class="v-act v-send-a">${link("Phone", "#phone")}${link("See what works on a phone", "#compare-h")}</div></div>
<div class="v-send-p">${phone(letter(), "The same letter on a phone, with the card of the word afspraak open")}</div></div>
<div class="v-data v-data--2"><div><h3>Read on another device.</h3><p>Between computers, you can also sync through WebDAV, your own server or a folder shared through Syncthing. Vuurtoren Sync: planned.</p></div><div><h3>Keep a copy of your words.</h3><p>Vuurtoren keeps your texts and cards on your device. You can export your cards and open them in Anki.</p></div></div>`,
).replace('class="v-sec"', 'class="v-sec v-sec--flush"');

const sys = (os, t, p, b) =>
  `<li data-sys="${os}"><h3>${t}</h3><div class="v-act">${b.map(([l, f, nm]) => btn(l, REL + f).replace("<a ", `<a aria-label="${nm}" `)).join("")}</div><p>${p}</p></li>`;
const get = `<section class="v-sec" id="install-d" aria-labelledby="dl-h"><div class="v-in">${head("Download and open it.", "dl-h")}<ul class="v-sys">${sys("Windows", "Windows", "Windows may warn you, because the app is not signed yet: click <b>More info</b>, then <b>Run anyway</b>.", [["Download for Windows", "Vuurtoren-windows-setup.exe", "Download for Windows"]])}${sys(
  "macOS",
  "macOS",
  "The first time, macOS blocks it: close the warning, then go to <b>System Settings → Privacy &amp; Security</b> and click <b>Open Anyway</b>.",
  [
    ["Apple chip", "Vuurtoren-macos-apple-silicon.dmg", "Apple chip, download for macOS"],
    ["Intel", "Vuurtoren-macos-intel.dmg", "Intel, download for macOS"],
  ],
)}${sys(
  "Linux",
  "Linux",
  "Make the AppImage executable, then run it. The .deb installs like any other package.",
  [
    ["AppImage", "Vuurtoren-linux.AppImage", "AppImage, download for Linux"],
    [".deb", "Vuurtoren-linux.deb", ".deb, download for Linux"],
  ],
)}</ul>
<p class="v-try">We haven't tried the Windows and macOS versions on a real computer yet. If something breaks, please <a href="#contact-h">write to us</a>.</p>
<div class="v-more"><p>We also offer offline installers, with the language data bundled in. The other installers download it on the first launch (about 400 MB).</p><div class="v-act">${btn("All downloads", GH + "/releases/latest")}${btn("Install guide", S + "docs/install.html")}</div></div></div></section>`;

export const desktopPage = `<div class="v" id="desktop" data-page="desktop">${header("desktop")}${main("desktop", hero + add + offline + anki + practice + pairing + get + thanks)}${footer}</div>`;
