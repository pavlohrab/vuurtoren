// Keeps only the rules of a style sheet that the pages use. The app's sheets hold every screen of
// the app, and a page shows a few of them. When in doubt a rule stays.

// Splits a text at a character that stands outside strings, brackets and parentheses.
function split(text, at) {
  const parts = [];
  let depth = 0;
  let quote = "";
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") i++;
    else if (quote) quote = c === quote ? "" : quote;
    else if (c === '"' || c === "'") quote = c;
    else if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (c === at && !depth) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  return [...parts, text.slice(start)];
}

// Comments out and every run of white space one space, except inside strings.
const tidy = (css) =>
  css
    .replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\/\*[^]*?\*\/|\s+/g, (m, text) => text ?? " ")
    .replace(/ +/g, " ");

// The rules of a sheet: [{ head, body }], where a line without a block has no body.
function rules(css) {
  const out = [];
  let quote = "";
  let paren = 0;
  let depth = 0;
  let start = 0;
  let open = 0;
  for (let i = 0; i < css.length; i++) {
    const c = css[i];
    if (c === "\\") i++;
    else if (quote) quote = c === quote ? "" : quote;
    else if (c === '"' || c === "'") quote = c;
    else if (c === "(") paren++;
    else if (c === ")") paren--;
    else if (paren) continue;
    else if (c === "{" && !depth++) open = i;
    else if (c === "}" && !--depth) {
      out.push({ head: css.slice(start, open).trim(), body: css.slice(open + 1, i).trim() });
      start = i + 1;
    } else if (c === ";" && !depth) {
      out.push({ head: css.slice(start, i).trim() });
      start = i + 1;
    }
  }
  if (css.slice(start).trim()) throw new Error("the sheet ends inside a rule: " + css.slice(start));
  return out;
}

/** The classes and ids of the pages, and every word of the scripts, which may set one. */
export function namesIn(pages, scripts = []) {
  const names = new Set();
  for (const html of pages)
    for (const [, a, b] of html.matchAll(/\s(?:class|id)=(?:"([^"]*)"|'([^']*)')/g))
      for (const name of (a ?? b).split(/\s+/)) names.add(name);
  for (const js of scripts)
    for (const [name] of js.replace(/\/\*[^]*?\*\/|^\s*\/\/.*$/gm, "").matchAll(/[\w-]+/g))
      names.add(name);
  return names;
}

// Can this selector match something? Tags, attributes and states count as "yes".
function used(selector, names) {
  let rest = "";
  for (let i = 0; i < selector.length; i++) {
    const call = /^:(is|where|has|not|[\w-]+)\(/.exec(selector.slice(i));
    if (!call) {
      rest += selector[i];
      continue;
    }
    const from = i + call[0].length;
    let depth = 1;
    let end = from;
    for (; depth; end++) depth += { "(": 1, ")": -1 }[selector[end]] ?? 0;
    const list = split(selector.slice(from, end - 1), ",");
    if (["is", "where", "has"].includes(call[1]) && !list.some((s) => used(s, names))) return false;
    i = end - 1;
  }
  return [...rest.replace(/\[[^\]]*\]/g, "").matchAll(/[.#]([\w-]+)/g)].every((m) =>
    names.has(m[1]),
  );
}

function keep(list, names) {
  return list.flatMap(({ head, body }) => {
    if (body === undefined) return [head + ";"];
    if (/^@(media|supports|container|layer)\b/.test(head)) {
      const inside = keep(rules(body), names);
      return inside.length ? [`${head}{${inside.join("")}}`] : [];
    }
    if (head.startsWith("@")) return [`${head}{${body}}`];
    const heads = split(head, ",").filter((s) => used(s, names));
    return heads.length ? [`${heads.map((s) => s.trim()).join(",")}{${body}}`] : [];
  });
}

/** The sheet with only the rules that the names use, one rule on a line. */
export function prune(css, names) {
  const kept = keep(rules(tidy(css)), names);
  const frames = (rule) => /^@keyframes ([\w-]+)/.exec(rule)?.[1];
  const words = new Set(kept.filter((r) => !frames(r)).flatMap((r) => r.match(/[\w-]+/g) ?? []));
  return kept.filter((r) => !frames(r) || words.has(frames(r)) || names.has(frames(r))).join("\n");
}
