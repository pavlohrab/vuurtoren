/* The docs: the lists beside the text, the search and the clips. */
(() => {
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  // From 1180 px the search, the chapters and "On this page" stand beside the text. Below that they are
  // three folds in one line under the header, one open at a time, which close like the menus.
  const side = matchMedia("(min-width: 1180px)");
  const folds = $$(".v-df");
  const shut = (but) => {
    if (side.matches) return;
    for (const fold of folds) if (fold !== but) fold.open = false;
  };
  side.addEventListener("change", () => {
    for (const fold of folds) fold.open = side.matches;
  });
  for (const fold of folds) {
    fold.addEventListener("toggle", () => {
      if (!fold.open || side.matches) return;
      shut(fold);
      $("[data-docq]", fold)?.focus({ preventScroll: true });
    });
    fold.addEventListener("focusout", (e) => {
      if (e.relatedTarget && !fold.contains(e.relatedTarget) && !side.matches) fold.open = false;
    });
  }
  document.addEventListener("click", (e) => {
    const fold = e.target.closest(".v-df");
    shut(fold && !e.target.closest(".v-df a") ? fold : null);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || side.matches) return;
    for (const fold of folds.filter((f) => f.open)) {
      fold.open = false;
      $("summary", fold).focus();
    }
  });

  // The heading you read is marked under "On this page".
  const links = $$(".v-df--o li a");
  const heads = links.map((a) => document.getElementById(a.hash.slice(1)));
  let asked = false;
  const read = () => {
    asked = false;
    const last = (limit) => heads.findLastIndex((h) => h.getBoundingClientRect().top < limit);
    const end = scrollY + innerHeight > document.documentElement.scrollHeight - 4;
    const now = last(innerHeight * (end ? 1 : 0.3));
    links.forEach((a, i) => {
      if (i === now) a.setAttribute("aria-current", "location");
      else a.removeAttribute("aria-current");
    });
  };
  if (links.length) {
    addEventListener(
      "scroll",
      () => {
        if (!asked) requestAnimationFrame(read);
        asked = true;
      },
      { passive: true },
    );
    read();
  }

  // Search: every word counts by itself, in any order. A word also finds its longer and shorter forms (sync,
  // syncing, phones) and a word with one wrong letter. The title counts 3, a heading 2 and the text 1.
  const SMALL = new Set(
    "a an and are at can do does for from how i in is it me my of on or our please should so that the this to too use want we what when where which who why will with you your".split(
      " ",
    ),
  );
  const split = (t) => t.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const slip = (a, b) => {
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    const x = a.slice(i);
    const y = b.slice(i);
    if (x.slice(1) === y || x === y.slice(1) || x.slice(1) === y.slice(1)) return true;
    return x[0] === y[1] && x[1] === y[0] && x.slice(2) === y.slice(2);
  };
  const same = (q, w) =>
    w.startsWith(q) ||
    (w.length > 3 && q.startsWith(w) && /^(s|es|d|ed|r|er|ing|ning)$/.test(q.slice(w.length)));
  const near = (q, w) => same(q, w) || (q.length > 3 && slip(q, w));

  let pages = [];
  const find = (text) => {
    const all = split(text);
    const some = all.filter((w) => !SMALL.has(w));
    const words = some.length ? some : all;
    const score = (how) =>
      pages
        .map(({ page, fields }) => {
          const each = words.map((q) =>
            fields.reduce((n, [k, ws]) => n + (ws.some((w) => how(q, w)) ? k : 0), 0),
          );
          return { page, points: each.every(Boolean) ? each.reduce((a, b) => a + b, 0) : 0 };
        })
        .filter((h) => h.points);
    const hits = score(same);
    return (hits.length ? hits : score(near)).sort((a, b) => b.points - a.points).slice(0, 8);
  };

  const q = $("[data-docq]");
  const box = $("[data-hits]");
  const say = $("[data-hits-n]");
  const area = q.closest("[role=search]");
  const node = (tag, text, more = {}) =>
    Object.assign(document.createElement(tag), { textContent: text }, more);
  const show = () => {
    const text = q.value.trim();
    box.hidden = text.length < 2 || !pages.length;
    say.textContent = "";
    if (box.hidden) return;
    const hits = find(text);
    if (hits.length)
      box.replaceChildren(
        ...hits.map(({ page }) => {
          const a = node("a", "", { href: page.href });
          a.append(node("b", page.title), node("span", page.summary));
          return a;
        }),
      );
    else {
      const p = node("p", "Nothing found. Try another word, or see ");
      const all = node("a", "all the docs", { href: "index.html" });
      all.dataset.all = "";
      p.append(all, ".");
      box.replaceChildren(p);
    }
    say.textContent = hits.length
      ? `${hits.length} ${hits.length === 1 ? "page" : "pages"}`
      : "Nothing found.";
  };
  // The words of all pages load when somebody goes to the search. A failed load is tried again at the next visit.
  let asking = false;
  const load = () => {
    if (asking || pages.length) return;
    asking = true;
    const script = node("script", "", { src: "search.js" });
    script.onload = () => {
      pages = window.DOCS_INDEX.map((page) => ({
        page,
        fields: [
          [3, split(page.title)],
          [2, split(page.heads)],
          [1, split(page.text)],
        ],
      }));
      show();
    };
    script.onerror = () => {
      asking = false;
      script.remove();
    };
    document.head.append(script);
  };
  q.addEventListener("focus", load);
  q.addEventListener("input", () => {
    load();
    show();
  });
  area.addEventListener("focusout", (e) => {
    if (e.relatedTarget && !area.contains(e.relatedTarget)) box.hidden = true;
  });
  area.addEventListener("keydown", (e) => {
    if (box.hidden) return;
    const results = $$("a", box);
    const at = results.indexOf(document.activeElement);
    if (e.key === "Escape" && side.matches) {
      box.hidden = true;
      q.focus();
    }
    if (e.key === "Enter" && e.target === q && !("all" in results[0].dataset)) {
      e.preventDefault();
      results[0].click();
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    (results[at + (e.key === "ArrowDown" ? 1 : -1)] || q).focus();
  });
  document.addEventListener("click", (e) => {
    if (!area.contains(e.target) || e.target.closest("[data-hits] a")) box.hidden = true;
  });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.closest("input, textarea")) return;
    e.preventDefault();
    q.closest(".v-df").open = true;
    q.focus();
  });

  // A clip plays when you press Play. Without this script it has the browser's own controls.
  for (const clip of $$("[data-vid]")) {
    const video = $("video", clip);
    const button = $("button", clip);
    video.controls = false;
    button.addEventListener("click", () => {
      if (video.paused) return video.play();
      video.pause();
      video.currentTime = 0;
    });
    const shape = $("path", button);
    const triangle = shape.getAttribute("d");
    const label = () => {
      const still = video.paused || video.ended;
      $("span", button).textContent = still ? "Play" : "Stop";
      shape.setAttribute("d", still ? triangle : "M6 6h12v12H6z");
    };
    for (const event of ["play", "pause", "ended"]) video.addEventListener(event, label);
  }
})();
