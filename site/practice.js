/* The exercise "Put the words in order", on Phone and Desktop. */
(() => {
  const $ = (s, r = document) => r.querySelector(s),
    $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const rm = matchMedia("(prefers-reduced-motion: reduce)");
  // The result of an exercise, in the app's words.
  const nl = (h) => `<span lang="nl">${h}</span>`,
    done = "Well done",
    miss = (a, t = "Not quite") => `${t}. The answer is ${nl(a)}.`;
  // Put the words in order: a press moves a word to your sentence, another press takes it back.
  // Check ends it, as in the app: after a miss the words move into the right order.
  $$("[data-ord]").forEach((o) => {
    const pool = $(".v-ord-p", o),
      mine = $(".v-ord-a", o),
      say = $(".v-ord-r", o),
      go = $("[data-ord-go]", o),
      all = $$(".v-tile", pool),
      slots = all.map((b) => {
        const s = document.createElement("span");
        s.className = "v-slot";
        s.dataset.w = b.textContent;
        b.replaceWith(s);
        s.append(b);
        return s;
      });
    const placed = () => $$(".v-tile", mine),
      low = (t) => t[0].toLowerCase() + t.slice(1);
    const cap = () =>
      placed().forEach(
        (b, i) =>
          (b.textContent = i ? b.dataset.w : b.dataset.w[0].toUpperCase() + b.dataset.w.slice(1)),
      );
    // The words that are already in the sentence, so that you see how it works.
    const start = () =>
      o.dataset.start
        .split(" ")
        .forEach((w) => mine.append(all.find((b) => b.dataset.w === w && b.parentNode !== mine)));
    const ready = () => {
      cap();
      go.disabled = !mine.children.length;
    };
    const end = () => {
      go.textContent = "Start again";
      all.forEach((b) => (b.disabled = true));
    };
    // The right order after a miss. A word that stood in the wrong place keeps a red edge.
    const mend = () => {
      const words = low(o.dataset.ord).split(" "),
        from = new Map(all.map((b) => [b, b.getBoundingClientRect()])),
        left = placed();
      left.forEach((b, i) => b.toggleAttribute("data-off", b.dataset.w !== words[i]));
      const right = words.map((w, i) => {
        let k =
          left[i]?.dataset.w === w
            ? i
            : left.findIndex((b, j) => b?.dataset.w === w && words[j] !== w);
        const b =
          k < 0
            ? all.find(
                (x) => x.dataset.w === w && !placed().includes(x) && !x.hasAttribute("data-took"),
              )
            : left[k];
        if (k >= 0) left[k] = null;
        b.toggleAttribute("data-took", true);
        return b;
      });
      all.forEach((b, i) => {
        if (!right.includes(b)) slots[i].append(b);
        b.removeAttribute("data-took");
      });
      all.forEach((b) => (b.textContent = b.dataset.w));
      mine.append(...right);
      cap();
      if (!rm.matches)
        all.forEach((b) => {
          const f = from.get(b),
            t = b.getBoundingClientRect(),
            x = f.left - t.left,
            y = f.top - t.top;
          if (x || y)
            b.animate([{ transform: `translate(${x}px,${y}px)` }, { transform: "none" }], {
              duration: 550,
              easing: "cubic-bezier(.2,.9,.25,1)",
            });
        });
    };
    all.forEach((b, i) => {
      b.dataset.w = b.textContent;
      b.addEventListener("click", () => {
        if (b.disabled) return;
        (b.parentNode === mine ? slots[i] : mine).append(b);
        b.textContent = b.dataset.w;
        say.textContent = "";
        o.removeAttribute("data-wrong");
        ready();
        b.focus({ preventScroll: true });
      });
    });
    go.addEventListener("click", () => {
      if (all[0].disabled) {
        ["data-right", "data-wrong"].forEach((a) => o.removeAttribute(a));
        all.forEach((b, i) => {
          slots[i].append(b);
          b.textContent = b.dataset.w;
          b.disabled = false;
          b.removeAttribute("data-off");
        });
        say.textContent = "";
        go.textContent = "Check";
        start();
        $(".v-tile", pool).focus({ preventScroll: true });
        return ready();
      }
      const ok = [o.dataset.ord, o.dataset.also].includes(
        placed()
          .map((b) => b.textContent)
          .join(" "),
      );
      o.toggleAttribute("data-right", ok);
      o.toggleAttribute("data-wrong", !ok);
      say.innerHTML = ok ? done : miss(o.dataset.ord);
      if (!ok) mend();
      end();
    });
    start();
    ready();
  });
})();
