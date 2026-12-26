// The one person in the pictures that the site draws itself. check() stops the build when a picture says something else.
// The pictures of the app (site/shoot-app.mjs) have the words and numbers of the app's demo.
//
// They learn Dutch at A2 and review in Vuurtoren, on a laptop and a Pixel 8 that synced 2 minutes ago.
// Today they have 40 to practice: 22 due cards and 10 new words (the 32 cards of Review) and 8 grammar exercises.
// They read De laatste bakker (page 2 of 5), De koe op de toren (page 4 of 7), Een dag in Utrecht and the letter below.
export const TODAY = { left: 40, cards: 32 },
  SYNC = "2 minutes ago";
// Today's story and the news: title, words, how much they know, cover, and where the news is from. They are the real ones
// of DAY, as published on data.vuurtoren.app: the A2 story
// and the first news text, each with its first sentences. The covers are the ones the app gives them (coverArtwork.ts).
// How much this person knows is made up, as everything about them.
export const DAY = ["2026-12-14", "14 December 2026"];
export const STORY = ["Kerstlichtjes in de regen", 377, 96, [1, 7]],
  NEWS = ["Nieuwe regels bij het kopen van een huis", 95, 93, [0, 2], "NU.nl"];
export const STARTS = [
  "Op een avond in december staat Samira in de hal van haar flat in Breda. In haar handen heeft ze een doos met kerstlichtjes. Ze wil de lichtjes aan het hek voor de flat hangen.",
  "Vanaf 1 januari gelden er strengere regels voor wie een huis koopt of verkoopt. Die regels gaan over schade aan de fundering, het deel waarop het huis rust.",
];
export const NEWS_URL =
  "https://www.nu.nl/economie/6419338/strengere-hypotheekregels-maken-half-miljoen-woningen-moeilijker-verkoopbaar.html";
export const LETTER = {
  title: "Brief van de gemeente",
  lines: [
    "Geachte mevrouw,",
    "Uw afspraak is op dinsdag om tien uur. Neem uw paspoort mee.",
    "Kunt u niet komen? Bel ons dan op tijd.",
  ],
};
// The words of this person that stand in more than one picture. learn: underlined. new: highlighted, to learn next.
// due: when the card comes back. "afspraak" is reviewed today with Good, so it is due in 5 days.
export const WORDS = {
  bakker: { st: "learn" },
  kroeg: { st: "learn", due: "2 days" },
  afspraak: { st: "learn", due: "5 days" },
  plein: { st: "new" },
  paspoort: { st: "new" },
  vers: { st: "new" },
  halen: { st: "new" },
};

const word = (tags) => new RegExp(`${tags}\\b(${Object.keys(WORDS).join("|")})\\b(?:</u>)?`, "g");
// The site's own drawings of a text.
export const mark = (t) =>
  t.replace(word(""), (m, w) => `<span class="tok--${WORDS[w].st}">${w}</span>`);
export function check(html) {
  const bad = [],
    all = (re, f) => {
      for (const m of html.matchAll(re)) if (!f(...m.slice(1))) bad.push(m[0].slice(0, 120));
    };
  all(/side-badge"><span aria-hidden="true">(\d+)/g, (n) => +n === TODAY.left);
  all(/<b>(\d+)<\/b> to practice today/g, (n) => +n === TODAY.left);
  all(/(?:[Ss]ynced|In sync,) (\d+ \w+ ago)/g, (t) => t === SYNC);
  all(/Een kat onder de auto|Nieuwe brug in Utrecht|treinen naar Zwolle/g, () => false);
  for (const [w, { st }] of Object.entries(WORDS))
    all(new RegExp(`class="tok--(\\w+)">${w}<`, "g"), (k) => k === st);
  if (bad.length) throw new Error("A picture differs from facts.mjs:\n" + bad.join("\n"));
}
