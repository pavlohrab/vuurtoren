/* Home. The first screen: a word opens its card and lights up in the drawing. */
(() => {
  const $$ = (s) => [...document.querySelectorAll(s)];
  const pick = (word) => {
    for (const b of $$(".w")) b.setAttribute("aria-pressed", String(b.dataset.w === word));
    for (const c of $$(".v-wc")) c.toggleAttribute("data-on", c.dataset.card === word);
    for (const l of $$(".sc--hero .lb")) l.toggleAttribute("data-on", l.dataset.w === word);
  };
  for (const b of $$(".w")) b.addEventListener("click", () => pick(b.dataset.w));
  pick("beklimt");
  for (const b of $$("[data-learn]"))
    b.addEventListener("click", () => {
      const card = b.closest(".v-wc");
      const word = card.dataset.card;
      const on = card.toggleAttribute("data-added");
      b.dataset.t ||= b.textContent;
      b.textContent = on ? "Undo" : b.dataset.t;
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
})();
