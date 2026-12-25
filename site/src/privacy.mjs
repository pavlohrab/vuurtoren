// Privacy: a page to read. First what leaves the device and where it goes, in one list that leads to
// the parts. The exact lists stand behind a fold. The words are in privacy-text.mjs.
import { footer, header, icon, main } from "./parts.mjs";
import { NEW_FEEDBACK_SERVER, paragraphs, PARTS } from "./privacy-text.mjs";

// The links in the sentences: the words, and what stands there on the page.
const LINKS = [
  ["the About page", 'the <a href="#contact-h">About page</a>'],
  ["(see AI)", '(see <a href="#ai">AI</a>)'],
  ["ask us to delete them", '<a href="#delete-your-data">ask us to delete them</a>'],
  ["pavlo@vuurtoren.app", '<a href="mailto:pavlo@vuurtoren.app">pavlo@vuurtoren.app</a>'],
  [" → ", "&nbsp;→ "],
];
const html = (rows) =>
  LINKS.reduce(
    (text, [words, link]) => text.replaceAll(words, link),
    rows.map((r) => r.text).join(" "),
  );

/** The page. live: the new feedback server runs. */
export function privacy(live = NEW_FEEDBACK_SERVER) {
  const [top, ...parts] = PARTS;
  const text = (part, fold) =>
    paragraphs(part, { fold, live })
      .map((rows) => `<p>${html(rows)}</p>`)
      .join("");
  const more = (part) =>
    part.more
      ? `<details class="v-fold"><summary>${part.more} ${icon("chevron-down", 18, "chev")}</summary><div>${text(part, true)}</div></details>`
      : "";
  const section = (part) =>
    `<section aria-labelledby="${part.id}"><h2 id="${part.id}">${part.title}</h2><div>${text(part, false)}${more(part)}</div></section>`;
  const line = ({ id, title, where }) =>
    `<li><a href="#${id}"><b>${title}</b><span>${where}</span>${icon("arrow-down", 18)}</a></li>`;
  // Who we are stands under the title, and what leaves the device beside the list.
  const at = top.rows.findIndex((r) => r.id === "V2");
  return `<div class="v" id="privacy" data-page="privacy">${header("privacy")}${main(
    "privacy",
    `<div class="v-top"><div class="v-in v-pv-h"><h1>Privacy</h1><p>${html(top.rows.slice(0, at))}</p></div></div>
<div class="v-in v-pv"><div class="v-pv-o"><p class="v-lead" id="pv-out">${html(top.rows.slice(at))}</p><div><ul aria-labelledby="pv-out">${parts
      .filter((p) => p.where)
      .map(line)
      .join(
        "",
      )}</ul><p class="v-pv-d"><a class="v-link" href="#delete-your-data"><span class="v-nw">Delete your data${icon("arrow-down", 18)}</span></a></p></div></div>
<div class="v-pv-t">${parts.map(section).join("")}</div></div>`,
  )}${footer}</div>`;
}

export const privacyPage = privacy();
