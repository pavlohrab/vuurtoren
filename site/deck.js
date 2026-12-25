/* The review cards: Show answer, then one of four answers or a swipe. The card leaves to the side you chose. */
(() => {
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const OFF = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

  for (const deck of document.querySelectorAll("[data-deck]")) {
    const $ = (s, r = deck) => r.querySelector(s);
    const cards = [...deck.querySelectorAll("[data-c]")];
    const answers = [...deck.querySelectorAll(".rv-b")];
    const show = $("[data-show]");
    let now = 0;
    let busy = false;
    let from = null;
    const open = () => deck.hasAttribute("data-a");
    const sync = () => (show.tabIndex = open() ? -1 : 0);

    const next = (card, side) => {
      delete card.dataset.lean;
      card.style.transform = "";
      card.toggleAttribute("data-back", cards.length > 1);
      now = (now + 1) % cards.length;
      cards[now].removeAttribute("data-back");
      const focused = deck.contains(document.activeElement);
      // One card ends on its next review.
      if (deck.hasAttribute("data-once")) {
        const days = $(`[data-rv-b="${side}"] span`).textContent;
        $(".v-nextr", card).textContent =
          days === "today" ? "Next review today" : "Next review in " + days;
        deck.setAttribute("data-end", "");
        show.textContent = "Start again";
      }
      if (!deck.hasAttribute("data-open")) {
        deck.removeAttribute("data-a");
        if (focused) show.focus();
      }
      sync();
      busy = false;
      if (!still.matches)
        cards[now].animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: "ease-out" });
    };
    const answer = (side, dx = 0, dy = 0) => {
      if (busy || !open()) return;
      const card = cards[now];
      if (still.matches) return next(card, side);
      busy = true;
      card.dataset.lean = side;
      const [x, y] = OFF[side];
      card.animate(
        [
          { transform: `translate(${dx}px,${dy}px) rotate(${dx / 40}deg)`, opacity: 1 },
          {
            transform: `translate(${dx + x * 260}px,${dy + y * 180}px) rotate(${x * 8}deg)`,
            opacity: 0,
          },
        ],
        { duration: 280, easing: "cubic-bezier(0.23,1,0.32,1)" },
      ).onfinish = () => next(card, side);
    };

    show.addEventListener("click", () => {
      if (deck.hasAttribute("data-end")) {
        deck.removeAttribute("data-end");
        show.textContent = "Show answer";
        return;
      }
      deck.setAttribute("data-a", "");
      sync();
      answers[2].focus({ preventScroll: true });
    });
    for (const b of answers) b.addEventListener("click", () => answer(b.dataset.rvB));

    // How far the card has moved, and the answer it leans to from 40 px.
    const at = (e) => {
      const x = e.clientX - from[0];
      const y = e.clientY - from[1];
      const far = Math.max(Math.abs(x), Math.abs(y));
      const side = Math.abs(x) > Math.abs(y) ? (x > 0 ? "right" : "left") : y > 0 ? "down" : "up";
      return { x, y, far, side: far > 40 ? side : "" };
    };
    for (const card of cards) {
      card.addEventListener("pointerdown", (e) => {
        if (busy || !open()) return;
        from = [e.clientX, e.clientY];
        card.setPointerCapture(e.pointerId);
      });
      card.addEventListener("pointermove", (e) => {
        if (!from) return;
        const { x, y, side } = at(e);
        card.style.transform = `translate(${x}px,${y}px) rotate(${x / 40}deg)`;
        if (side) card.dataset.lean = side;
        else delete card.dataset.lean;
      });
      const drop = (e) => {
        if (!from) return;
        const { x, y, far, side } = at(e);
        from = null;
        if (side && far > 80 && e.type === "pointerup") return answer(side, x, y);
        delete card.dataset.lean;
        if (!still.matches)
          card.animate([{ transform: card.style.transform || "none" }, { transform: "none" }], {
            duration: 200,
            easing: "ease-out",
          });
        card.style.transform = "";
      };
      card.addEventListener("pointerup", drop);
      card.addEventListener("pointercancel", drop);
    }
    sync();
  }
})();
