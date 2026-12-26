// What a built page can get wrong without a browser: links, ids, and files from elsewhere.
import { posix } from "node:path";

const OUTSIDE = /^(?:https?:)?\/\//;
const NAMES = /\s(aria-labelledby|aria-controls|aria-describedby|for)="([^"]+)"/g;
const idsOf = (html) => [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);

/** The problems of the built files, one line each. onDisk: is this path a file of the site? */
export function checkPages(files, onDisk) {
  const problems = [];
  const ids = new Map([...files].map(([name, text]) => [name, new Set(idsOf(text))]));
  // A path as the browser reads it, from the page that names it.
  const pathOf = (from, link) => {
    const path = link.startsWith("/")
      ? link.slice(1)
      : posix.normalize(posix.join(posix.dirname(from), link));
    return path === "" || path === "." || path.endsWith("/")
      ? posix.join(path, "index.html")
      : path;
  };
  const exists = (path) => files.has(path) || onDisk(path);

  for (const [name, text] of files) {
    const say = (problem) => problems.push(`${name}: ${problem}`);
    const file = (link) => {
      if (link.startsWith("data:")) return;
      if (OUTSIDE.test(link)) say(`loads ${link} from another address`);
      else if (!exists(pathOf(name, link))) say(`${pathOf(name, link)} doesn't exist`);
    };
    // A sheet, and the styles inside a page. A "#name" is a part of the drawing itself.
    for (const [, link] of text.matchAll(/url\(\s*["']?([^"')]+)/g))
      if (!link.startsWith("#")) file(link);
    if (!name.endsWith(".html")) continue;

    for (const [, link] of text.matchAll(/\s(?:src|srcset|poster)="([^"]+)"/g)) file(link);
    for (const [tag, link] of text.matchAll(/<link\b[^>]*\shref="([^"]+)"[^>]*>/g))
      if (!/rel="canonical"/.test(tag)) file(link);

    for (const [, link] of text.matchAll(/<a\b[^>]*\shref="([^"]*)"/g)) {
      if (/^[a-z]+:/.test(link)) continue;
      const [path, id] = link.split("#");
      const to = path ? pathOf(name, path) : name;
      if (!exists(to)) say(`the link ${link} leads to ${to}, which doesn't exist`);
      else if (id && ids.has(to) && !ids.get(to).has(id)) say(`the link ${link} finds no such id`);
    }

    const own = idsOf(text);
    for (const id of new Set(own.filter((id, i) => own.indexOf(id) !== i)))
      say(`the id ${id} stands twice`);
    for (const [, attribute, list] of text.matchAll(NAMES))
      for (const id of list.split(/\s+/))
        if (!ids.get(name).has(id)) say(`${attribute} names ${id}, and there is no such id`);
  }
  return problems;
}
