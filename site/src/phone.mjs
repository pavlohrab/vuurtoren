// The phone page: the app on a phone, larger than anywhere else, on the teal cloth.
import * as A from "./app/screens.mjs";
import * as T from "./app/screens2.mjs";
import {
  icon,
  S,
  REL,
  btn,
  link,
  header,
  footer,
  main,
  band,
  deck,
  head,
  phone,
  thanks,
  compare,
  PLAY,
} from "./parts.mjs";
import { LETTER, mark } from "./facts.mjs";
import { lesson, move } from "./practice.mjs";

const need = (h, from, to) => {
  if (!h.includes(from) && !(from instanceof RegExp))
    throw new Error("not in the app's screen: " + from);
  return h.replace(from, to);
};
const reader = (which = "utrecht", card = { snap: "peek" }) =>
  T.still(
    A.reader(which, card)
      .replace(/<div class="rd-note">.*?<\/div>/s, "")
      .replace(/<i class="rd-hint"[^>]*><\/i>/, ""),
    { bare: true },
  );
// Review while the card leaves to the right: its edge is green, as in the app.
const swiped = () =>
  need(
    T.still(A.review("a"), { bare: true }),
    'class="rv-card',
    'data-lean="right" style="transform:translate(44px,-6px) rotate(4deg)" class="rv-card',
  );

const hero = `<section class="v-ph-hero"><div class="v-in"><div class="v-ph-t"><h1>Use it on your phone.</h1><p class="v-lead">Read stories and review your cards on Android, or on an iPhone in the browser. You can do both offline once the texts are on your phone.</p><div class="v-act" data-ph-act>${btn("Download", "#ins-h", "p")}${btn("iPhone guide", "#iph-h")}</div><p class="v-plat">Vuurtoren is free on Android, and on an iPhone in Safari.</p></div>
<div class="v-ph-p"><div class="v-ph-a">${phone(reader(), "A text on a phone, with the card of the word woont open")}</div><div class="v-ph-b">${phone(swiped(), "A review on a phone: the card for de afspraak is swiped to the right, for Good")}</div></div></div></section>`;

const swipe = `<section class="v-sec" id="swipe" aria-labelledby="sw-h"><div class="v-in">${head("Swipe through your words.", "sw-h", `<p class="v-lead">Swipe right if you know it, left if you don't, up if you can recall it easily, and down if it was hard.</p>`)}<div class="v-comp">${deck(
  [
    ["het schip", "In de verte ziet hij een klein <u>schip</u>.", "the ship"],
    ["de trap", "Jan beklimt de <u>trap</u>.", "the stairs"],
  ],
  true,
)}</div></div></section>`;

const practice = band(
  "practice",
  `<div class="v-les"><div><h2 id="practice-h">Practice what you've seen.</h2><p class="v-lead">The words you save while reading come back in short lessons, together with new words for your level and some grammar. You choose how many minutes a day you want to practice.</p>${link("How it works", "#h-practice")}</div>${move}<div class="v-les-p">${lesson}</div></div>`,
);

const li = (t, p) => `<li><b>${t}</b><span>${p}</span></li>`;
// The reader's page of De laatste bakker goes on with the story's next sentences (content/stories/A2/de-laatste-bakker.md).
const bakker = () =>
  need(
    reader("bakker", null),
    "op weg naar hun werk.</p>",
    `op weg naar hun werk.</p><p lang="nl">Maar Toon is moe. Zijn rug doet pijn en zijn kinderen wonen in de stad. Niemand wil de winkel van hem <u>overnemen</u>.</p><p lang="nl">Op een maandag hangt er een briefje op de deur. “Op één mei gaan we dicht. Bedankt voor veertig mooie jaren.”</p>`,
  );
// The stories stand around a phone in flight mode, which has one of them open.
const STORIES = [
  ["De kat van iedereen", "A1", "kat"],
  ["De vuurtoren van Texel", "A2", "texel"],
  ["De steenhouwer", "A2", "steen"],
  ["De vrijmarkt", "B1", [2, 5]],
  ["De eerste fiets", "A1", [0, 0]],
  ["Het rijexamen", "A2", "rijexamen"],
  ["De Elfstedentocht", "A2", "elf"],
  ["Het huis aan de wierde", "B2", [0, 2]],
];
const wall = `<div class="v-in"><div class="v-wall" data-late><ul aria-label="Stories in the app">${STORIES.map(([t, lv, a]) => `<li>${A.cov(t, { art: Array.isArray(a) ? a : A.B[a].art })}<small>${lv}</small></li>`).join("")}</ul><div class="v-wall-p v-cut">${phone(bakker(), "The story De laatste bakker, open on a phone in flight mode", false, true)}</div></div></div>`;
const offline = `<section class="v-sec" id="offline" aria-labelledby="off-h"><div class="v-in">${head("35 prewritten stories, offline.", "off-h", `<p class="v-lead">Roughly matched to the levels from A1 to B2.</p>`)}</div>${wall}
<div class="v-in"><div class="v-off"><div><h3>${icon("check", 20)}What works offline</h3><ul class="v-rows">${li("Reading", "The stories that come with the app, and texts already on your phone.")}${li("Words", "Your reviews and the lessons of the day. You can export your cards to Anki.")}${li("Grammar", "All 63 topics, from A1 to C1.")}</ul></div>
<div><h3>${icon("globe", 20)}What needs a connection</h3><ul class="v-rows">${li("New texts of your own", "Your phone sends them to your computer or your server, which prepares them.")}${li("Today's story and the news", "The app downloads them each day, and then you can read them offline.")}${li("Recordings", "They are one download of about 230 MB. Until then, you hear your phone's own Dutch voice, if it has one.")}</ul></div></div></div></section>`;

const own = `<section class="v-sec" id="own" aria-labelledby="own-h"><div class="v-in">${head("Read your own texts on Android.", "own-h", `<p class="v-lead">Add a text on your computer and sync it to your phone. To add a text directly on the phone, keep it on the same Wi-Fi as your computer with Vuurtoren open, or connect it to your own Vuurtoren server.</p>`)}
<figure class="v-prep" aria-label="An example: a letter is prepared on the computer and then opens on the phone"><div><b lang="nl">${LETTER.title}</b><p>Waiting for your computer to prepare it.</p><p class="st">${icon("refresh-cw", 16)}Prepared on your computer. Syncing…</p></div>${icon("arrow-right", 24)}<div><b lang="nl">${LETTER.title}</b><p class="rd-p" lang="nl">${mark(LETTER.lines[1])}</p></div></figure>
<div class="v-pairw"><div class="v-pairw-p v-cut">${phone(T.still(T.settingsDevices(), { tab: "more" }), "Your devices on a phone: this phone is in sync with a laptop")}</div><div class="v-pairw-t"><h3 class="v-big">Read on another device.</h3><p class="v-lead">Scan a QR code to pair your phone with your computer on the same Wi-Fi. To sync away from home, connect your devices to WebDAV or a Vuurtoren server they can reach.</p><p class="v-muted v-pl">Vuurtoren Sync: planned.</p><ol class="v-rows v-do"><li>On your computer, open Settings → Your devices → Connect a phone and press Show the QR code.</li><li>Scan the code with your phone's camera, tap the link and confirm your computer's address.</li><li>Your computer asks “Is this your phone?”. Say yes.</li></ol></div></div></div></section>`;

const st = (n, t, p, x = "") =>
  `<li><h3><span class="v-num">${n}</span>${t}</h3><p>${p}</p>${x}</li>`;
const install = `<section class="v-sec" id="install" aria-labelledby="ins-h"><div class="v-in">${head("Three steps on Android.", "ins-h")}<ol class="v-cols v-steps">${st(1, "Download", "Get Vuurtoren from Google Play, or download the APK from GitHub.", `<div class="v-act">${btn("Google Play (beta)", PLAY, "p")}${btn("Get the APK", REL + "Vuurtoren-android.apk")}</div>`)}${st(2, "Install", "If you downloaded the APK, open the file. Android asks if your browser may install apps. Allow it.")}${st(3, `Connect <span class="v-tag">Optional</span>`, "To read the texts from your computer, scan the QR code it shows in Settings → Your devices → Connect a phone. Both need the same Wi-Fi.")}</ol></div></section>`;
const it = (ic, t) => `<li>${icon(ic, 30)}<span>${t}</span></li>`;
const iphoneBand = band(
  "iphone",
  `<div class="v-iph" data-late><div class="v-iph-p">${phone(T.still(A.today("nat", 0), { tab: "today" }), "Vuurtoren on an iPhone, open in Safari", true)}</div><div><h2 id="iph-h">iPhone and iPad.</h2><p class="v-lead">On an iPhone or iPad, Vuurtoren runs in the browser.</p><ol class="v-rows v-saf-st">${it("compass", `Open <a href="https://app.vuurtoren.app">app.vuurtoren.app</a> in Safari,`)}${it("share", "tap Share,")}${it("square-plus", "then Add to Home Screen.")}</ol>
<p>Safari may clear a website's data after seven days without a visit, but not the data of an app on your Home Screen.</p><p>To add your own texts, use Vuurtoren on a computer. The texts come to your iPhone when both sync with your own Vuurtoren server.</p><div class="v-act v-act--w">${btn("Open app.vuurtoren.app", "https://app.vuurtoren.app", "p")}${btn("Phone guide", S + "docs/phones.html")}</div></div></div>`,
);

// The band names its heading after its id, and this heading is iph-h.
const iphone = iphoneBand.replace('aria-labelledby="iphone-h"', 'aria-labelledby="iph-h"');

export const phonePage = `<div class="v" id="phone" data-page="phone">${header("phone")}${main("phone", hero + swipe + practice + offline + own + compare("compare", 1) + install + iphone + thanks)}${footer}</div>`;
