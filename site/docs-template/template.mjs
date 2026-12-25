// The look of the docs: one template for every page, filled from Markdown. Markdown is enough for a page, plus <kbd>,
// <figure> and <video class="clip">, which it lets through. A note is a > quote and a picture is ![what it shows](file "caption").
import { marked } from "marked";
import { GH, arrow, footer, header, icon, main } from "../src/parts.mjs";

export const esc = (s) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
export const plain = (html) =>
  html
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&");
const slugify = (s) =>
  plain(s)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-|-$/g, "");
const oneLine = (html) => plain(html).replace(/\s+/g, " ").trim();
const attrOf = (attrs, name) => new RegExp(`\\s${name}="([^"]*)"`).exec(attrs)?.[1];

const play = `<button type="button" class="v-btn">${icon("play", 18)}<span>Play</span></button>`;

// A clip with its button, whatever the Markdown says about playing. docs.js takes the browser's own controls away,
// so that they stay for a visitor without JavaScript.
function clips(html, fileOf) {
  const clip = (attrs) => {
    const at = (name) => attrOf(attrs, name);
    const poster = at("poster") && fileOf(at("poster"));
    return `<video class="clip" src="${fileOf(at("src")).path}"${poster ? ` poster="${poster.path}"${poster.size}` : ""} muted playsinline controls preload="none"${at("aria-label") ? ` aria-label="${at("aria-label")}"` : ""}></video>${play}`;
  };
  return html
    .replace(
      /<figure[^>]*>\s*<video\b([^>]*)>\s*<\/video>/g,
      (_, attrs) => `<figure class="v-clip" data-vid>${clip(attrs)}`,
    )
    .replace(
      /(?:<p>\s*)?<video\b(?![^>]* controls )([^>]*)>\s*<\/video>(?:\s*<\/p>)?/g,
      (_, attrs) => `<figure class="v-clip" data-vid>${clip(attrs)}</figure>`,
    );
}

/** A page of Markdown. link: an address as it should be on the site. fileOf: { path, size } of a file, size as attributes. */
export function render(markdown, { link, fileOf }) {
  const heads = [];
  const used = new Map();
  let title = "";
  let part = "";
  const renderer = new marked.Renderer();
  const standard = marked.Renderer.prototype;
  renderer.heading = function ({ tokens, depth }) {
    const text = this.parser.parseInline(tokens);
    part = oneLine(text);
    if (depth === 1) {
      title = plain(text);
      return `<h1>${text}</h1>\n`;
    }
    const slug = slugify(text);
    const times = (used.get(slug) ?? 0) + 1;
    used.set(slug, times);
    const id = times > 1 ? `${slug}-${times}` : slug;
    if (depth === 2) heads.push([id, plain(text)]);
    return `<h${depth} id="${id}">${text}</h${depth}>\n`;
  };
  renderer.link = function ({ href, title: t, tokens }) {
    const text = this.parser.parseInline(tokens);
    return `<a href="${esc(link(href))}"${t ? ` title="${esc(t)}"` : ""}>${text}</a>`;
  };
  const img = ({ href, text }) => {
    const { path, size } = fileOf(href);
    return `<img src="${esc(path)}" alt="${esc(text)}"${size} loading="lazy">`;
  };
  renderer.image = img;
  // A picture alone in its paragraph is a figure.
  renderer.paragraph = function (token) {
    const [only, more] = token.tokens;
    if (only?.type !== "image" || more) return standard.paragraph.call(this, token);
    return `<figure>${img(only)}${only.title ? `<figcaption>${esc(only.title)}</figcaption>` : ""}</figure>\n`;
  };
  // A table and code scroll inside themselves, and the keyboard can reach them.
  const reach = (kind) => `role="group" tabindex="0" aria-label="${kind}: ${esc(part)}"`;
  renderer.table = function (token) {
    return `<div class="v-tw" ${reach("Table")}>${standard.table.call(this, token).trim()}</div>\n`;
  };
  renderer.code = function (token) {
    return standard.code
      .call(this, token)
      .replace("<pre>", `<pre tabindex="0" role="group" aria-label="Code: ${esc(part)}">`);
  };
  // In a table an address breaks only after a slash.
  renderer.tablecell = function (token) {
    return standard.tablecell
      .call(this, token)
      .replace(/<code>(\w+:\/\/[^<]*)<\/code>/g, (_, address) => {
        const parts = address.split(/(?<=[^/:]\/)(?=.)/);
        return `<code class="v-url">${parts.map((x) => `<span>${x}</span>`).join("<wbr>")}</code>`;
      });
  };
  // A short name in code stays on one line.
  renderer.codespan = function (token) {
    const code = standard.codespan.call(this, token);
    return code.replace(/^<code>(?!\w+:\/\/)(?=[^\s<]{1,24}<)/, '<code class="v-nw">');
  };
  const html = clips(marked.parse(markdown, { renderer, gfm: true }), fileOf)
    // Wi-Fi stays on one line, and the arrow of a menu path stays with the word before it.
    .replace(/<pre[^]*?<\/pre>|<[^>]+>|Wi-Fi| →(?=\s)/g, (m) =>
      m === "Wi-Fi" ? `<span class="v-nw">Wi-Fi</span>` : m === " →" ? "\u00a0→" : m,
    );
  const first = html.match(/<\/h1>\s*<p>([^]*?)<\/p>/);
  return {
    html,
    title,
    heads,
    summary: first ? oneLine(first[1]) : "",
    text: oneLine(html.replace(/<figure[^]*?<\/figure>/g, " ")).toLowerCase(),
  };
}

const short = (text) =>
  text.length > 140 ? text.slice(0, 140).replace(/[\s,]+\S*$/, "") + "…" : text;
/** What the search looks through, a script that docs.js loads when somebody searches. docs: [{ href, title, summary, heads, text }] */
export const searchFile = (docs) =>
  `globalThis.DOCS_INDEX=${JSON.stringify(
    docs.map(({ href, title, summary, heads, text }) => ({
      href,
      title,
      summary: short(summary),
      heads: heads.map((h) => h[1]).join(" "),
      text: [...new Set(text.match(/[\p{L}\p{N}]+/gu))].join(" "),
    })),
  )};\n`;

const fold = (key, name, mark, html) =>
  `<details class="v-df v-df--${key}" open><summary>${mark}<span>${name}</span>${icon("chevron-down", 16, "chev")}</summary><div class="v-df-p">${html}</div></details>`;
const item = (href, text, here) =>
  `<li><a href="${href}"${here ? ' aria-current="page"' : ""}>${esc(text)}</a></li>`;
const search = `<div role="search"><label class="v-ds">${icon("search", 18)}<input type="search" placeholder="Search the docs" aria-label="Search the docs" autocomplete="off" data-docq><kbd aria-hidden="true">/</kbd></label><div class="v-ds-r" data-hits hidden></div><p class="v-sr" role="status" data-hits-n></p></div>`;
// Below 1180 px the folds start closed, before the first paint. The width is also in docs.js and pages-2.css.
const closed = `<script>if(!matchMedia("(min-width: 1180px)").matches)for(const d of document.querySelectorAll(".v-df"))d.open=false</script>`;

/** Search, chapters and "On this page". chapters: [{ title, pages: [{ href, label }] }], href: the page it stands on. */
export const bar = ({ chapters, href, heads }) => {
  const nav = `<nav aria-label="Chapters">${chapters
    .map(
      (c) =>
        `<p>${esc(c.title)}</p><ul>${c.pages.map((p) => item(p.href, p.label, p.href === href)).join("")}</ul>`,
    )
    .join(
      "",
    )}<p>For developers</p><ul>${item(`${GH}/tree/main/docs/dev`, "On GitHub (docs/dev)")}</ul></nav>`;
  const here = heads.length
    ? fold(
        "o",
        "On this page",
        "",
        `<nav aria-label="On this page"><p>On this page</p><ul>${heads.map(([id, t]) => item(`#${id}`, t)).join("")}</ul></nav>`,
      )
    : "";
  return `<div class="v-db"><div class="v-db-l">${fold("s", "Search", icon("search", 18), search)}${fold("c", "Chapters", "", nav)}</div>${here}${closed}</div>`;
};

/** The way to the page before and the page after. */
export const pager = (back, next) => {
  const near = (p, key, name, text) =>
    p
      ? `<a href="${p.href}" class="v-near--${key}"><span>${name}</span><b>${text}</b></a>`
      : "<span></span>";
  return `<nav class="v-near" aria-label="More pages">${near(back, "b", "Back", back && icon("arrow-left", 18) + esc(back.label))}${near(next, "n", "Next", next && arrow(esc(next.label)))}</nav>`;
};

/** The text of the first page: tasks: [{ href, title, line }] */
export const start = (tasks) =>
  `<h1>What do you want to&nbsp;do?</h1><ul class="v-tasks">${tasks.map((t) => `<li><a href="${t.href}"><b>${arrow(esc(t.title))}</b><span>${esc(t.line)}</span></a></li>`).join("")}</ul><blockquote><p><strong>Stuck?</strong> Ask on <a href="${GH}/issues">GitHub</a>. Say what you tried and what you saw.</p></blockquote>`;

/** What stands around the text, with the links of the site as the other pages have them. */
export const shell = (first) =>
  `<div class="v v-d" data-page="docs">${header("docs")}<div class="v-in v-doc${first ? " v-doc--start" : ""}">{{BAR}}${main("docs", "{{TEXT}}")}</div>${footer}</div>`;
export const article = (html, after, edit) =>
  `<article class="v-md">${html}</article>${after}<p class="v-fix-p"><a href="${edit}">Fix this page on GitHub</a></p>`;

// Everything that the template can make, so that site.css has its rules without waiting for the words of the docs.
export const sample = [
  shell(true),
  shell(false),
  bar({ chapters: [], href: "", heads: [["a", "a"]] }),
  start([]),
  article("", pager({ href: "", label: "a" }, { href: "", label: "a" }), ""),
  render(
    '# a\n\n`a`\n\n|a|\n|-|\n|`http://a/b`|\n\n<video class=\'clip\' src="a" poster="a"></video>\n',
    { link: (a) => a, fileOf: (path) => ({ path, size: "" }) },
  ).html,
].join("");
