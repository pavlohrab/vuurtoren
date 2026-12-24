/* How it works: the line with the parts of the page, and the sources that fold on a phone. */
(() => {
  const still = matchMedia("(prefers-reduced-motion: reduce)");

  // The part you read is the last one whose title passed 40% of the window. The amber ends at its name, and
  // moves on to the next name while you read. It needs only links to headings.
  for (const nav of document.querySelectorAll("[data-line]")) {
    const box = nav.querySelector(".v-line-s");
    const list = nav.querySelector("ol");
    const links = [...nav.querySelectorAll("a")];
    const heads = links.map((a) => document.getElementById(a.hash.slice(1)));
    let now = -2;
    let asked = false;
    const show = (a, behavior) =>
      box.scrollTo({ left: a.offsetLeft + a.offsetWidth / 2 - box.clientWidth / 2, behavior });
    const edges = () => {
      nav.toggleAttribute("data-l", box.scrollLeft > 4);
      nav.toggleAttribute("data-r", box.scrollLeft < box.scrollWidth - box.clientWidth - 4);
    };
    const read = () => {
      asked = false;
      const y = innerHeight * 0.4;
      const tops = heads.map((h) => h.getBoundingClientRect().top);
      tops.push(nav.parentElement.getBoundingClientRect().bottom);
      const k = heads.findLastIndex((_, i) => tops[i] < y);
      const x = [...links.map((a) => a.offsetLeft), list.offsetWidth];
      const part = k < 0 ? 0 : Math.min(1, (y - tops[k]) / (tops[k + 1] - tops[k]));
      const to = k < 0 ? 0 : x[k] + part * (x[k + 1] - x[k]);
      list.style.setProperty("--read", to / list.offsetWidth);
      if (k !== now) {
        now = k;
        links.forEach((a, i) => {
          if (i === k) a.setAttribute("aria-current", "location");
          else a.removeAttribute("aria-current");
        });
        if (!nav.contains(document.activeElement))
          show(links[Math.max(0, k)], still.matches ? "instant" : "smooth");
      }
      edges();
    };
    const ask = () => {
      if (asked) return;
      asked = true;
      requestAnimationFrame(read);
    };
    nav.addEventListener("focusin", (e) => {
      const a = e.target.closest("a");
      if (a?.matches(":focus-visible")) show(a, "instant");
    });
    addEventListener("scroll", ask, { passive: true });
    addEventListener("hashchange", ask);
    box.addEventListener("scroll", edges, { passive: true });
    new ResizeObserver(ask).observe(list);
    read();
  }

  // The sources under each part are a closed fold on a phone. Without scripts they are open.
  for (const refs of document.querySelectorAll("[data-refs]")) {
    const button = refs.querySelector("button");
    const set = (on) => {
      button.setAttribute("aria-expanded", on);
      refs.toggleAttribute("data-shut", !on);
    };
    set(false);
    button.addEventListener("click", () => set(refs.hasAttribute("data-shut")));
  }
})();
