/* Put the words in order: a press moves a word to your sentence, another press takes it back. Check ends
   it, as in the app: after a miss the words move into the right order. */
(() => {
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const upper = (t) => t[0].toUpperCase() + t.slice(1);
  const lower = (t) => t[0].toLowerCase() + t.slice(1);

  for (const box of document.querySelectorAll("[data-ord]")) {
    const $ = (s) => box.querySelector(s);
    const pool = $(".v-ord-p");
    const mine = $(".v-ord-a");
    const say = $(".v-ord-r");
    const go = $("[data-ord-go]");
    const all = [...pool.querySelectorAll(".v-tile")];
    // Each word keeps its place in the pool while it stands in the sentence.
    const slots = all.map((b) => {
      const slot = document.createElement("span");
      slot.className = "v-slot";
      slot.dataset.w = b.dataset.w = b.textContent;
      b.replaceWith(slot);
      slot.append(b);
      return slot;
    });
    const placed = () => [...mine.querySelectorAll(".v-tile")];
    const capital = () =>
      placed().forEach((b, i) => (b.textContent = i ? b.dataset.w : upper(b.dataset.w)));
    const ready = () => {
      capital();
      go.disabled = !mine.children.length;
    };
    // The words that are already in the sentence, so that you see how it works.
    const start = () => {
      for (const w of box.dataset.start.split(" "))
        mine.append(all.find((b) => b.dataset.w === w && b.parentNode !== mine));
    };

    // The right order after a miss. A word that stood in the wrong place keeps a red edge.
    const mend = () => {
      const words = lower(box.dataset.ord).split(" ");
      const from = new Map(all.map((b) => [b, b.getBoundingClientRect()]));
      const left = placed();
      left.forEach((b, i) => b.toggleAttribute("data-off", b.dataset.w !== words[i]));
      const took = new Set();
      const right = words.map((w, i) => {
        // The word that stands here already, one from another wrong place, or one from the pool.
        const k =
          left[i]?.dataset.w === w
            ? i
            : left.findIndex((b, j) => b?.dataset.w === w && words[j] !== w);
        const b =
          k < 0
            ? all.find((x) => x.dataset.w === w && !placed().includes(x) && !took.has(x))
            : left[k];
        if (k >= 0) left[k] = null;
        took.add(b);
        return b;
      });
      all.forEach((b, i) => {
        if (!took.has(b)) slots[i].append(b);
        b.textContent = b.dataset.w;
      });
      mine.append(...right);
      capital();
      if (still.matches) return;
      for (const b of all) {
        const to = b.getBoundingClientRect();
        const x = from.get(b).left - to.left;
        const y = from.get(b).top - to.top;
        if (x || y)
          b.animate([{ transform: `translate(${x}px,${y}px)` }, { transform: "none" }], {
            duration: 550,
            easing: "cubic-bezier(.2,.9,.25,1)",
          });
      }
    };

    const again = () => {
      box.removeAttribute("data-right");
      box.removeAttribute("data-wrong");
      all.forEach((b, i) => {
        slots[i].append(b);
        b.textContent = b.dataset.w;
        b.disabled = false;
        b.removeAttribute("data-off");
      });
      say.textContent = "";
      go.textContent = "Check";
      start();
      pool.querySelector(".v-tile").focus({ preventScroll: true });
      ready();
    };
    all.forEach((b, i) =>
      b.addEventListener("click", () => {
        (b.parentNode === mine ? slots[i] : mine).append(b);
        b.textContent = b.dataset.w;
        say.textContent = "";
        ready();
        b.focus({ preventScroll: true });
      }),
    );
    go.addEventListener("click", () => {
      if (all[0].disabled) return again();
      const given = placed()
        .map((b) => b.textContent)
        .join(" ");
      const ok = given === box.dataset.ord || given === box.dataset.also;
      box.setAttribute(ok ? "data-right" : "data-wrong", "");
      say.innerHTML = ok
        ? "Well done"
        : `Not quite. The answer is <span lang="nl">${box.dataset.ord}</span>.`;
      if (!ok) mend();
      go.textContent = "Start again";
      for (const b of all) b.disabled = true;
    });
    start();
    ready();
  }
})();
