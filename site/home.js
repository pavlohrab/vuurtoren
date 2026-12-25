/* Home: the words of the first screen, the four ways to read, the downloads and the night. */
(() => {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];

  // "Where it is going" has moved to About, and older pages still link to it here.
  if (location.hash === "#roadmap") location.replace("about.html#roadmap");

  // The first screen: a word opens its card and lights up in the drawing.
  for (const word of $$("span.w")) {
    const button = document.createElement("button");
    button.type = "button";
    for (const { name, value } of word.attributes) button.setAttribute(name, value);
    button.textContent = word.textContent;
    word.replaceWith(button);
  }
  const pick = (word) => {
    for (const b of $$(".w")) b.setAttribute("aria-pressed", String(b.dataset.w === word));
    for (const c of $$(".v-wc")) c.toggleAttribute("data-on", c.dataset.card === word);
    for (const l of $$(".sc--hero .lb")) l.toggleAttribute("data-on", l.dataset.w === word);
  };
  for (const b of $$(".w")) b.addEventListener("click", () => pick(b.dataset.w));
  pick("beklimt");
  for (const b of $$("[data-learn]")) {
    const learn = b.textContent;
    b.addEventListener("click", () => {
      const card = b.closest(".v-wc");
      const word = card.dataset.card;
      const on = card.toggleAttribute("data-added");
      b.textContent = on ? "Undo" : learn;
      b.classList.toggle("v-btn--p", !on);
      card.querySelector(".v-wc-st").innerHTML = on
        ? "<b>Added</b>, new card"
        : "Not in your words";
      document.querySelector(`.w[data-w="${word}"]`).dataset.k = on
        ? "learning"
        : word === "beklimt"
          ? "new"
          : "";
    });
  }

  // A marked word opens a small card with its translation and what the mark means.
  const EN = {
    Vanaf: "from",
    maandag: "Monday",
    werken: "to work",
    straat: "street",
    auto: "car",
    plein: "square",
    parkeren: "to park",
    Monday: "maandag",
    working: "werken",
    street: "straat",
    car: "auto",
    square: "plein",
    park: "parkeren",
  };
  const note = (el) => {
    const is = (c) => el.classList.contains(c);
    if (is("tok--gap")) return "A word you know, left blank to practice. In the app you type it.";
    if (el.closest(".sb-en")) return "The same word in the Dutch sentence has the same color.";
    if (el.closest(".sb")) return "The same word in the English sentence has the same color.";
    if (is("tok--learn")) return "A word you're learning: underlined until you know it.";
    if (is("tok--gl")) return "A word with its English below it.";
    return "A new word for you to learn.";
  };
  const tip = document.createElement("div");
  tip.className = "v-tip";
  tip.setAttribute("role", "status");
  tip.hidden = true;
  document.body.append(tip);
  const hide = () => (tip.hidden = true);
  const open = (el) => {
    const word = el.dataset.en || el.textContent.trim();
    const lang = el.closest(".sb-en") ? "en" : "nl";
    tip.innerHTML = `<b lang="${lang}">${word}</b><span>${EN[word]}</span><small>${note(el)}</small>`;
    tip.hidden = false;
    const r = el.getBoundingClientRect();
    const t = tip.getBoundingClientRect();
    const left = Math.min(r.left + r.width / 2 - t.width / 2, innerWidth - t.width - 8);
    tip.style.left = Math.max(8, left) + "px";
    // Above the word, or below it when the header is in the way.
    tip.style.top = (r.top - t.height - 8 < 72 ? r.bottom + 8 : r.top - t.height - 8) + "px";
  };
  for (const el of $$("[data-t]")) {
    el.setAttribute("role", "button");
    el.tabIndex = 0;
    if (el.dataset.l) el.setAttribute("aria-label", el.dataset.l);
    el.addEventListener("click", (e) => {
      e.stopPropagation();
      open(el);
    });
    el.addEventListener("keydown", (e) => {
      if (e.key !== "Enter" && e.key !== " ") return;
      e.preventDefault();
      open(el);
    });
    el.addEventListener("blur", hide);
  }
  document.addEventListener("click", hide);
  document.addEventListener("keydown", (e) => e.key === "Escape" && hide());
  addEventListener("scroll", hide, { passive: true });

  // Four ways: on a phone the tabs choose one page. Arrow keys move between them.
  const tabs = $$("[data-way]");
  const way = (tab, focus) => {
    for (const t of tabs) {
      t.setAttribute("aria-selected", t === tab);
      t.tabIndex = t === tab ? 0 : -1;
    }
    if (focus) tab.focus();
    for (const w of $$(".v-way")) w.toggleAttribute("data-on", w.id === "w-" + tab.dataset.way);
    hide();
  };
  tabs.forEach((tab, i) => {
    tab.addEventListener("click", () => way(tab));
    tab.addEventListener("keydown", (e) => {
      const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: tabs.length - 1 }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      way(tabs[(to + tabs.length) % tabs.length], true);
    });
  });

  // The visitor's own system comes first among the downloads, and the others fold away.
  const ua = navigator.userAgent;
  const iPhone = /iPhone|iPad/.test(ua) || (/Mac/.test(ua) && navigator.maxTouchPoints > 1);
  const system = /Android/.test(ua)
    ? "Android"
    : iPhone
      ? "iPhone"
      : (/Mac|Windows|Linux/.exec(ua)?.[0].replace("Mac", "macOS") ?? "");
  const own = $(`[data-rest] [data-os="${system}"]`);
  if (own) {
    own.querySelector(".v-btn").classList.add("v-btn--p");
    $("[data-own]").append(own);
    $("[data-others]").open = false;
  }
  if (iPhone) {
    const [first, second] = $$(".v-hero-t .v-btn");
    first.textContent = "Try it in your browser";
    first.href = "https://app.vuurtoren.app";
    second.textContent = "iPhone guide";
    second.href = "phone.html#iph-h";
    $(".v-get-b").hidden = true;
  }

  // The night: the beam switches on when you get there.
  const night = $(".v-night");
  new IntersectionObserver(
    (entries, seen) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      night.setAttribute("data-lit", "");
      seen.disconnect();
    },
    { threshold: 0.35 },
  ).observe(night);
})();
