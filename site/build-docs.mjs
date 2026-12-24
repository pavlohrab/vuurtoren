#!/usr/bin/env node
/**
 * The docs website: puts every page of docs/*.md into one hand-made template
 * (site/docs-template/) and writes site/docs/*.html, so the docs on the website never drift
 * from the Markdown in the repo. `pnpm site:docs` runs it; edit the Markdown, not the output.
 *
 * Links between docs pages become links between the HTML pages; links to anything else in docs/
 * (docs/dev, the design system) go to the file on GitHub.
 */
import { mkdirSync, readFileSync, rmSync, writeFileSync, readdirSync } from "node:fs";
import { dirname, join, posix } from "node:path";
import { fileURLToPath } from "node:url";
import { head, pageIds, resolveLinks } from "./build-pages.mjs";
import {
  article,
  bar,
  pager,
  render,
  searchFile,
  shell,
  start,
} from "./docs-template/template.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const REPO = "https://github.com/pavlohrab/Vuurtoren";
/** The live site: canonical links, the sitemap and llms.txt. */
const SITE = "https://vuurtoren.app";

/** The chapters, in reading order: each page's Markdown file and its name in the menu. */
export const CHAPTERS = [
  {
    title: "Start here",
    pages: [
      ["guide/quick-start.md", "Quick start"],
      ["guide/install.md", "Install Vuurtoren"],
    ],
  },
  {
    title: "Use it",
    pages: [
      ["guide/your-day.md", "Your day"],
      ["guide/reading.md", "Reading"],
      ["guide/words.md", "Your words"],
      ["guide/practice.md", "Practice"],
      ["guide/anki.md", "Anki"],
    ],
  },
  {
    title: "Your devices",
    pages: [
      ["phones.md", "On your phone"],
      ["guide/sync.md", "Sync your devices"],
      ["guide/self-host.md", "Your own server"],
    ],
  },
  {
    title: "More",
    pages: [
      ["ai.md", "Add your AI"],
      ["how-it-works.md", "How Vuurtoren works"],
      ["roadmap.md", "Roadmap"],
    ],
  },
];

/** The home page's task cards: what people come to do, and the page that does it. */
const TASKS = [
  ["guide/quick-start.md", "Quick start", "Open a Dutch story and look up your first word."],
  ["guide/install.md", "Install Vuurtoren", "On Windows, Mac, Linux or Android."],
  ["guide/reading.md", "Read a text", "Paste it, give a link, or add a PDF or a photo."],
  ["guide/your-day.md", "Learn new words every day", "Your lessons, and how many minutes a day."],
  ["guide/anki.md", "Use my Anki decks", "Move them in, or keep using Anki."],
  ["phones.md", "Use it on my phone too", "What works on a phone, and how to connect it."],
];

const DOCS_LINE = "How to install Vuurtoren and start reading Dutch.";

/** A file of docs/, by its path in that folder. */
export const readDoc = (file) => readFileSync(join(root, "docs", file));
const hrefFor = (file) => `${posix.basename(file, ".md")}.html`;
/** A docs page's address on the site, without .html (Cloudflare Pages serves it so). */
const urlOf = (href) => `${SITE}/docs/${href === "index.html" ? "" : href.replace(/\.html$/, "")}`;

/** A link in `fromFile` (a docs-relative path) as it should be on the website. */
function rewrite(href, fromFile, isPage) {
  const own = /^https:\/\/vuurtoren\.app\/([\w-]+\.html(?:#.*)?)$/.exec(href);
  if (own) return `../${own[1]}`;
  if (/^[a-z]+:|^#/.test(href)) return href;
  const [path, hash = ""] = href.split("#");
  const target = posix.normalize(posix.join(posix.dirname(fromFile), path));
  const tail = hash ? `#${hash}` : "";
  if (isPage(target)) return hrefFor(target) + tail;
  return `${REPO}/blob/main/${posix.normalize(posix.join("docs", target))}${tail}`;
}

/** The size of a PNG or WebP picture as attributes, so that the page keeps its place while it loads. */
function sizeOf(data) {
  let size;
  if (data.toString("latin1", 1, 4) === "PNG")
    size = [data.readUInt32BE(16), data.readUInt32BE(20)];
  else if (data.toString("latin1", 8, 12) === "WEBP") {
    const kind = data.toString("latin1", 12, 16);
    if (kind === "VP8X") size = [data.readUIntLE(24, 3) + 1, data.readUIntLE(27, 3) + 1];
    else if (kind === "VP8 ")
      size = [data.readUInt16LE(26) & 0x3fff, data.readUInt16LE(28) & 0x3fff];
    else {
      const bits = data.readUInt32LE(21);
      size = [(bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1];
    }
  }
  return size ? ` width="${size[0]}" height="${size[1]}"` : "";
}

const renderAll = (chapters, read, files) => {
  const isPage = (file) => chapters.some((c) => c.pages.some(([f]) => f === file));
  return chapters.flatMap((c) =>
    c.pages.map(([file, label]) => ({
      file,
      label,
      href: hrefFor(file),
      ...render(read(file).toString(), {
        link: (href) => rewrite(href, file, isPage),
        // A picture or a clip goes with the pages, in the same folder as in docs/.
        fileOf: (path) => {
          const target = posix.normalize(posix.join(posix.dirname(file), path));
          const data = read(target);
          files.set(`docs/${target}`, data);
          return { path: target, size: sizeOf(data) };
        },
      }),
    })),
  );
};

/** Every file of site/docs/, by its path in the site. */
export function buildDocs({ chapters = CHAPTERS, read = readDoc } = {}) {
  const files = new Map();
  // All clips of docs/clips stay at their address, also one that no page shows now.
  for (const f of readdirSync(join(root, "docs", "clips")))
    files.set(`docs/clips/${f}`, readDoc(`clips/${f}`));
  const pages = renderAll(chapters, read, files);
  const menu = chapters.map((c) => ({
    title: c.title,
    pages: c.pages.map(([file, label]) => ({ href: hrefFor(file), label })),
  }));
  const write = ({ href, title, description, heads = [], text }) => {
    const page = { key: `docs-${href}`, file: `docs/${href}`, title, description };
    // The links of the frame first, so that a heading of the text can't be taken for a page.
    const frame = resolveLinks(shell(href === "index.html"), page, pageIds());
    files.set(
      page.file,
      `<!doctype html>
<!-- Made by site/build-docs.mjs from docs/. Change it there. -->
<html lang="en" data-theme="light"><head>${head({ ...page, scripts: ["docs.js"] })}</head>
<body>${frame.replace("{{BAR}}", () => bar({ chapters: menu, href, heads })).replace("{{TEXT}}", () => text)}</body></html>
`,
    );
  };
  write({
    href: "index.html",
    title: "Vuurtoren docs",
    description: DOCS_LINE,
    text: article(
      start(TASKS.map(([file, title, line]) => ({ href: hrefFor(file), title, line }))),
      "",
      `${REPO}/tree/main/docs`,
    ),
  });
  pages.forEach((p, i) =>
    write({
      href: p.href,
      title: `${p.title || p.label} · Vuurtoren docs`,
      description: p.summary,
      heads: p.heads,
      text: article(p.html, pager(pages[i - 1], pages[i + 1]), `${REPO}/edit/main/docs/${p.file}`),
    }),
  );
  files.set("docs/search.js", searchFile(pages));
  return files;
}

/** The sitemap and llms.txt (a short guide to the site for AI assistants), from the same pages. */
function writeGuides() {
  const SITE_PAGES = [
    ["/", "index.html"],
    ["/desktop", "desktop.html"],
    ["/phone", "phone.html"],
    ["/how", "how.html"],
    ["/about", "about.html"],
    ["/privacy", "privacy.html"],
    ["/beta", "beta.html"],
  ].map(([path, file]) => {
    const html = readFileSync(join(root, "site", file), "utf8");
    const title = html.match(/<title>([^<]*)<\/title>/)?.[1] ?? file;
    const desc =
      html.match(/<meta\s+content="([^"]*)"\s+name="description"/)?.[1] ??
      html.match(/<meta\s+name="description"\s+content="([^"]*)"/)?.[1] ??
      "";
    return { url: `${SITE}${path}`, title, desc };
  });
  const DOC_PAGES = [
    {
      url: urlOf("index.html"),
      title: "Vuurtoren docs",
      desc: DOCS_LINE,
    },
    ...renderAll(CHAPTERS, readDoc, new Map()).map((p) => ({
      url: urlOf(p.href),
      title: p.title || p.label,
      desc: p.summary,
    })),
  ];
  writeFileSync(
    join(root, "site", "sitemap.xml"),
    `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${[...SITE_PAGES, ...DOC_PAGES].map((p) => `  <url><loc>${p.url}</loc></url>`).join("\n")}
</urlset>
`,
  );
  const line = (p) => `- [${p.title}](${p.url})${p.desc ? `: ${p.desc}` : ""}`;
  writeFileSync(
    join(root, "site", "llms.txt"),
    `# Vuurtoren

> ${SITE_PAGES[0].desc}

## Site

${SITE_PAGES.map(line).join("\n")}

## Docs

${DOC_PAGES.map(line).join("\n")}

## Code

- [Source on GitHub](${REPO})
`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const files = buildDocs();
  rmSync(join(here, "docs"), { recursive: true, force: true });
  for (const [name, body] of files) {
    mkdirSync(dirname(join(here, name)), { recursive: true });
    writeFileSync(join(here, name), body);
  }
  writeGuides();
  console.log(
    `docs: ${[...files.keys()].filter((f) => f.endsWith(".html")).length} pages in site/docs/`,
  );
}
