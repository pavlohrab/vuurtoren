import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSite, head, resolveLinks, staleFiles, writeFiles } from "./build-pages.mjs";
import { PAGES } from "./src/pages.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const ids = new Map([
  ["home", new Set(["g-h"])],
  ["about", new Set(["r-h"])],
]);
const links = (html, page) => resolveLinks(html, page, ids);

test("a link to a page of the mock becomes a link to its file", () => {
  assert.equal(links('<a href="#phone">x</a>', { key: "home" }), '<a href="phone.html">x</a>');
  assert.equal(links('<a href="#docs">x</a>', { key: "home" }), '<a href="docs/index.html">x</a>');
});

test("a link to a heading goes to the page that has it, and stays short on that page", () => {
  assert.equal(links('<a href="#g-h">x</a>', { key: "home" }), '<a href="#g-h">x</a>');
  assert.equal(links('<a href="#g-h">x</a>', { key: "about" }), '<a href="index.html#g-h">x</a>');
});

test("the 404 page links from the root, because it stands at any address", () => {
  assert.equal(links('<a href="#about">x</a>', { key: "404" }), '<a href="/about.html">x</a>');
});

test("the build stops at a link that leads nowhere", () => {
  assert.throws(() => links('<a href="#nowhere">x</a>', { key: "home" }), /nowhere/);
  // r-h is on About; dl-h should be on Desktop, and a built Desktop without it is a fault.
  const built = new Map([...ids, ["desktop", new Set()]]);
  assert.throws(() => resolveLinks('<a href="#dl-h">', { key: "home" }, built), /dl-h/);
});

test("the build gives the same files each time", () => {
  assert.deepEqual(buildSite({ drafts: true }), buildSite({ drafts: true }));
});

test("a page that isn't ready is only built with the drafts", () => {
  const names = (files) => [...files.keys()];
  assert.ok(names(buildSite({ drafts: true })).includes("index.html"));
  assert.ok(names(buildSite()).includes("site.css"));
  for (const { file, draft } of PAGES) assert.equal(names(buildSite()).includes(file), !draft);
});

test("a page sets the theme before its styles and asks nothing from another address", () => {
  const html = buildSite({ drafts: true }).get("index.html");
  assert.ok(html.indexOf("dataset.theme") < html.indexOf('rel="stylesheet"'));
  assert.doesNotMatch(
    html,
    /<(?:script|img|link|iframe|source|video)\b[^>]*\bsrc="(?:https?:)?\/\//,
  );
  assert.doesNotMatch(buildSite({ drafts: true }).get("site.css"), /url\(["']?(?:https?:)?\/\//);
});

test("a page that stands alone is not indexed, sends no referrer and offers no picture to share", () => {
  const html = head({ key: "connect", file: "connect.html", title: "Connect", alone: true });
  assert.match(html, /name="robots" content="noindex"/);
  assert.ok(html.indexOf('content="no-referrer"') < html.indexOf("href="));
  assert.doesNotMatch(html, /og:|canonical/);
});

test("every variable of the style sheet is defined", () => {
  const files = buildSite({ drafts: true });
  const all = [...files.values()].join("\n");
  const scripts = ["site.js", ...PAGES.flatMap((p) => p.scripts ?? [])]
    .map((f) => readFileSync(join(here, f), "utf8"))
    .join("\n");
  const defined = new Set(
    [...(all + scripts).matchAll(/(--[\w-]+)["']?\s*[:,]/g)].map((m) => m[1]),
  );
  const missing = [...all.matchAll(/var\((--[\w-]+)\)/g)].map((m) => m[1]);
  assert.deepEqual(
    [...new Set(missing)].filter((v) => !defined.has(v)),
    [],
  );
});

test("the mock's own controls stay out", () => {
  for (const [name, text] of buildSite({ drafts: true }))
    assert.doesNotMatch(text, /mk-bar|class="mk|data-mk|v-co-states/, name);
});

test("the check names a file that is older than its source, and a file that is missing", () => {
  const dir = mkdtempSync(join(here, ".build-test-"));
  try {
    const files = new Map([
      ["a.html", "new"],
      ["docs/b.html", "new"],
    ]);
    assert.deepEqual(staleFiles(files, dir), ["a.html", "docs/b.html"]);
    writeFiles(files, dir);
    assert.deepEqual(staleFiles(files, dir), []);
    writeFileSync(join(dir, "a.html"), "old");
    assert.deepEqual(staleFiles(files, dir), ["a.html"]);
    assert.equal(readFileSync(join(dir, "docs/b.html"), "utf8"), "new");
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test("every page has the icons, and a shared page has the picture with its text", () => {
  const html = head({ key: "how", file: "how.html", title: "How", description: "D." });
  for (const file of ["favicon.svg", "favicon-32.png", "favicon-16.png", "apple-touch-icon.png"])
    assert.match(html, new RegExp(`href="${file}"`));
  assert.match(html, /content="https:\/\/vuurtoren\.app\/og-2\.png"/);
  assert.match(
    html,
    /og:image:width" content="1200"><meta property="og:image:height" content="630"/,
  );
  assert.match(html, /og:image:alt" content="A lighthouse on a map of the Dutch coast/);
  assert.match(
    head({ key: "404", file: "404.html", title: "No", alone: true }),
    /href="\/favicon-32\.png"/,
  );
});
