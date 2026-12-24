// Builds the pages of the website from their parts in site/src/, and their one style sheet.
//   node site/build-pages.mjs                  write the pages that are ready, and site.css
//   node site/build-pages.mjs --check          write nothing, exit with 1 when a file is out of date
//   node site/build-pages.mjs --drafts <dir>   write every page into a folder outside the site, to look at
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { sample } from "./docs-template/template.mjs";
import { namesIn, prune } from "./src/css.mjs";
import { check as checkFacts } from "./src/facts.mjs";
import { ANCHORS, fileOf, PAGES } from "./src/pages.mjs";
import { themeHead } from "./src/parts.mjs";
import { IMAGES, STYLES } from "./src/styles.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const SITE = "https://vuurtoren.app/";
const PRELOAD = ["inter-latin", "bricolage-grotesque-latin"];
// The picture for shared links, and what it shows.
const PICTURE_ALT =
  "A lighthouse on a map of the Dutch coast, with its beam on the name: Vuurtoren, Read Dutch at your level.";

const ICONS = ["favicon.svg", "favicon-32.png", "favicon-16.png", "apple-touch-icon.png"];

// From this page to the root of the site. The 404 page stands at any address.
const base = ({ key }) => (key === "404" ? "/" : key.startsWith("docs") ? "../" : "");
const idsOf = (html) => new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));

/** The ids of each finished page, by its key. */
export const pageIds = () =>
  new Map(PAGES.filter((p) => !p.draft).map((p) => [p.key, idsOf(p.html)]));

/** Turns the links of the mock, all of them "#name", into links between files. built: the ids of each finished page. */
export function resolveLinks(html, page, built) {
  const own = idsOf(html);
  return html.replace(/href="#([^"]*)"/g, (link, name) => {
    if (own.has(name) && name !== page.key) return link;
    if (fileOf(name)) return `href="${base(page)}${fileOf(name)}"`;
    const on = name.startsWith("docs-") ? undefined : ANCHORS[name];
    if (!on || (built.has(on) && !built.get(on).has(name)))
      throw new Error(`${page.key}: the link #${name} leads nowhere`);
    return on === page.key ? link : `href="${base(page)}${fileOf(on)}#${name}"`;
  });
}

const attr = (text) => text.replace(/&/g, "&amp;").replace(/"/g, "&quot;");

/** The <head> of a page. */
export function head(page) {
  const to = base(page);
  const url = SITE + page.file.replace(/(index)?\.html$/, "");
  const shared = page.alone
    ? `<meta name="robots" content="noindex"><meta name="referrer" content="no-referrer">`
    : `<meta name="description" content="${attr(page.description)}"><link rel="canonical" href="${url}">
<meta property="og:title" content="${attr(page.title)}"><meta property="og:description" content="${attr(page.description)}"><meta property="og:type" content="website"><meta property="og:url" content="${url}"><meta property="og:image" content="${SITE}og-2.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="${attr(PICTURE_ALT)}"><meta name="twitter:card" content="summary_large_image">`;
  return `<meta charset="utf-8">${themeHead}<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${attr(page.title)}</title>${shared}
<link rel="icon" type="image/svg+xml" href="${to}favicon.svg">
<link rel="icon" type="image/png" sizes="32x32" href="${to}favicon-32.png"><link rel="icon" type="image/png" sizes="16x16" href="${to}favicon-16.png"><link rel="apple-touch-icon" href="${to}apple-touch-icon.png"><meta name="apple-mobile-web-app-title" content="Vuurtoren">
${PRELOAD.map((f) => `<link rel="preload" as="font" type="font/woff2" crossorigin href="${to}fonts/${f}.woff2">`).join("")}
<link rel="stylesheet" href="${to}site.css">
${["site.js", ...(page.scripts ?? [])].map((f) => `<script defer src="${to}${f}"></script>`).join("")}
<noscript><style>[data-theme-btn],.v-ttabs{display:none!important}.v-tbl .off{display:table-cell!important}.v-tblw{position:relative}</style></noscript>`;
}

// The covers and the paper are pictures of the style sheet, so that a page in any folder finds them.
const pictures = (html) =>
  html.replace(/url\(["']?img\/([\w-]+)\.webp["']?\)/g, (m, name) => {
    if (!IMAGES[name]) throw new Error(`no variable for img/${name}.webp in src/styles.mjs`);
    return `var(${IMAGES[name]})`;
  });

/** Every file that the build makes, by its path in the site. With drafts: also the pages that aren't ready. */
export function buildSite({ drafts = false } = {}) {
  checkFacts(PAGES.map((p) => p.html).join(""));
  const built = pageIds();
  const files = new Map();
  for (const page of PAGES) {
    if (page.draft && !drafts) continue;
    files.set(
      page.file,
      `<!doctype html>
<!-- Made by site/build-pages.mjs from site/src/. Change it there. -->
<html lang="en" data-theme="light"><head>${head(page)}</head>
<body>${resolveLinks(pictures(page.html), page, built)}</body></html>
`,
    );
  }
  // Drafts count too, so that the sheet is the same with and without them.
  const scripts = ["site.js", "docs.js", ...new Set(PAGES.flatMap((p) => p.scripts ?? []))];
  const names = namesIn(
    [...PAGES.map((p) => p.html), sample],
    scripts.map((f) => readFileSync(join(here, f), "utf8")),
  );
  files.set(
    "site.css",
    `/* Made by site/build-pages.mjs from site/src/. Change it there. */\n${prune(STYLES, names)}\n`,
  );
  return files;
}

export function writeFiles(files, dir) {
  for (const [name, text] of files) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
}

/** The files that differ from what the build makes now, or that aren't there. */
export const staleFiles = (files, dir) =>
  [...files]
    .filter(([f, text]) => !existsSync(join(dir, f)) || readFileSync(join(dir, f), "utf8") !== text)
    .map(([f]) => f);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [flag, dir] = process.argv.slice(2);
  if (flag === "--check") {
    const stale = staleFiles(buildSite(), here);
    if (stale.length) {
      console.log(`out of date, run "pnpm site:pages": ${stale.join(", ")}`);
      process.exit(1);
    }
    console.log("ok: the built pages are up to date");
  } else if (flag === "--drafts") {
    if (!dir || resolve(dir).startsWith(here))
      throw new Error("--drafts needs a folder outside site/");
    writeFiles(buildSite({ drafts: true }), dir);
    const scripts = ["site.js", ...new Set(PAGES.flatMap((p) => p.scripts ?? []))];
    for (const f of ["fonts", "img", ...ICONS, ...scripts])
      cpSync(join(here, f), join(dir, f), { recursive: true });
    console.log(`written to ${resolve(dir)}`);
  } else if (flag) throw new Error(`unknown option ${flag}`);
  else {
    const files = buildSite();
    writeFiles(files, here);
    console.log(`written: ${[...files.keys()].join(", ")}`);
  }
}
