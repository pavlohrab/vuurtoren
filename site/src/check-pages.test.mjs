import test from "node:test";
import assert from "node:assert/strict";
import { checkPages } from "./check-pages.mjs";

const disk = new Set(["phone.html", "docs/index.html", "site.js", "favicon.svg"]);
const run = (files) => checkPages(new Map(Object.entries(files)), (f) => disk.has(f));

test("a page whose links, ids and files are all there has no problems", () => {
  const html =
    '<link href="favicon.svg"><script src="site.js"></script><a href="#a">a</a><h1 id="a">A</h1><a href="phone.html#later">p</a><a href="docs/index.html">d</a><a href="https://example.org/">out</a><a href="mailto:a@b.nl">m</a>';
  assert.deepEqual(run({ "index.html": html }), []);
});

test("a link to a file that doesn't exist is a problem, also from a folder and from the root", () => {
  assert.match(run({ "index.html": '<a href="gone.html">x</a>' })[0], /index\.html.*gone\.html/);
  assert.deepEqual(run({ "docs/a.html": '<a href="../phone.html">x</a>' }), []);
  assert.deepEqual(
    run({ "404.html": '<a href="/phone.html">x</a><a href="/">home</a>', "index.html": "" }),
    [],
  );
  assert.match(run({ "docs/a.html": '<a href="phone.html">x</a>' })[0], /docs\/phone\.html/);
});

test("a link to a heading that a built page doesn't have is a problem", () => {
  assert.match(run({ "index.html": '<a href="#gone">x</a>' })[0], /#gone/);
  assert.match(
    run({ "index.html": '<a href="b.html#gone">x</a>', "b.html": "" })[0],
    /b\.html#gone/,
  );
});

test("an id that stands twice, and a name that points at no id, are problems", () => {
  assert.match(run({ "index.html": '<p id="a"></p><p id="a"></p>' })[0], /twice/);
  assert.match(run({ "index.html": '<p aria-labelledby="b"></p>' })[0], /aria-labelledby.*b/);
});

test("a file from another address is a problem, in a page and in the style sheet", () => {
  assert.match(run({ "index.html": '<script src="https://x.org/a.js"></script>' })[0], /x\.org/);
  assert.match(run({ "index.html": '<link rel="stylesheet" href="//x.org/a.css">' })[0], /x\.org/);
  assert.match(run({ "site.css": "a{b:url(https://x.org/a.png)}" })[0], /x\.org/);
  assert.match(run({ "site.css": "a{b:url(img/gone.webp)}" })[0], /img\/gone\.webp/);
  assert.deepEqual(run({ "site.css": 'a{b:url("data:image/png;base64,x")}' }), []);
  const canonical = '<link rel="canonical" href="https://vuurtoren.app/">';
  assert.deepEqual(run({ "index.html": canonical }), []);
});
