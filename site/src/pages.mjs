// The pages that build-pages.mjs makes, and where the links of the mock lead.
import { aboutPage } from "./about.mjs";
import { betaPage } from "./beta.mjs";
import { connectPage } from "./connect.mjs";
import { desktopPage } from "./desktop.mjs";
import { home } from "./home.mjs";
import { howPage } from "./how.mjs";
import { lostPage } from "./lost.mjs";
import { phonePage } from "./phone.mjs";
import { privacyPage } from "./privacy.mjs";

// A page: key (its name in the mock), file, title, description and html, the text between <body> and
// </body>. scripts: the page's own files beside site.js. draft: not ready, so the build leaves the page of
// today alone. alone: a page that search and shared links must not get, such as Connect.
// asks: the only address elsewhere that the page may ask for, and the file that answers in check.mjs.
// maxKB: the most that the page may load before anyone scrolls, when that is more than the 500 KB of check.mjs.
const TODAY = {
  url: "https://data.vuurtoren.app/news/nl/today.json",
  example: "src/today.example.json",
};
export const PAGES = [
  {
    key: "home",
    file: "index.html",
    title: "Vuurtoren · Read Dutch at your level",
    description:
      "Read Dutch in Vuurtoren. Tap words for their meanings and save them to practice later. Free and open source.",
    scripts: ["home.js", "deck.js", "today.js"],
    asks: TODAY,
    html: home,
  },
  {
    key: "how",
    file: "how.html",
    title: "How Vuurtoren works",
    description:
      "How Vuurtoren picks the words you learn, schedules your reviews and prepares a text, with the studies behind it.",
    scripts: ["how.js", "order.js", "today.js"],
    asks: TODAY,
    html: howPage,
  },
  {
    key: "phone",
    file: "phone.html",
    title: "Vuurtoren for Phone",
    description: "Vuurtoren runs on Android, and on an iPhone in the browser.",
    scripts: ["order.js", "deck.js", "phone.js"],
    html: phonePage,
  },
  {
    key: "desktop",
    file: "desktop.html",
    title: "Vuurtoren for Desktop",
    description: "Vuurtoren for Windows, macOS and Linux.",
    scripts: ["order.js", "fill.js", "desktop.js"],
    html: desktopPage,
  },
  {
    key: "about",
    file: "about.html",
    title: "About Vuurtoren",
    description:
      "Vuurtoren is made by Pavlo, one person learning Dutch. You can write to Pavlo on this page.",
    scripts: ["about.js"],
    html: aboutPage,
  },
  {
    key: "beta",
    file: "beta.html",
    title: "Android beta · Vuurtoren",
    description:
      "Vuurtoren for Android is in testing on Google Play. You can also download the APK from GitHub.",
    html: betaPage,
  },
  {
    key: "privacy",
    file: "privacy.html",
    title: "Privacy policy · Vuurtoren",
    description: "What leaves your device when you use Vuurtoren, and what doesn't.",
    scripts: ["privacy.js"],
    html: privacyPage,
  },
  // Its address holds a pairing code.
  {
    key: "connect",
    file: "connect.html",
    title: "Vuurtoren",
    alone: true,
    scripts: ["connect.js"],
    html: connectPage,
  },
  {
    key: "404",
    file: "404.html",
    title: "Page not found · Vuurtoren",
    alone: true,
    html: lostPage,
  },
];

// Where each page of the mock stands on the site. A page of the docs, docs-reading, is docs/reading.html.
const FILES = {
  home: "index.html",
  phone: "phone.html",
  desktop: "desktop.html",
  how: "how.html",
  about: "about.html",
  beta: "beta.html",
  privacy: "privacy.html",
  connect: "connect.html",
  docs: "docs/index.html",
  404: "404.html",
};
export const fileOf = (key) =>
  FILES[key] ?? (key.startsWith("docs-") ? `docs/${key.slice(5)}.html` : undefined);

// The headings that another page links to, with their page.
export const ANCHORS = {
  "g-h": "home",
  "read-h": "home",
  words: "home",
  "ins-h": "phone",
  "iph-h": "phone",
  practice: "phone",
  "compare-h": "phone",
  "dl-h": "desktop",
  "ai-stories": "how",
  "h-practice": "how",
  "r-h": "about",
  "contact-h": "about",
  "play-h": "beta",
};
