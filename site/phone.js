/* The phone page: the review cards, the table of what works where. */
(() => {
  const root = document.documentElement,
    $ = (s, r = document) => r.querySelector(s),
    $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const rm = matchMedia("(prefers-reduced-motion: reduce)");
  // Review: Show answer, then an answer or a swipe. The card leaves to the side you chose.
  const OFF = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
  $$("[data-deck]").forEach((d) => {
    const cards = $$("[data-c]", d),
      show = $("[data-show]", d);
    let i = 0,
      busy = false,
      from = null;
    const btns = $$(".rv-b", d),
      sync = () => {
        const a = d.hasAttribute("data-a");
        show.tabIndex = a ? -1 : 0;
      };
    const answer = (dir, dx = 0, dy = 0) => {
      if (busy || !d.hasAttribute("data-a")) return;
      busy = true;
      const c = cards[i],
        [x, y] = OFF[dir];
      c.dataset.lean = dir;
      const end = () => {
        delete c.dataset.lean;
        c.style.transform = "";
        c.toggleAttribute("data-back", cards.length > 1);
        i = (i + 1) % cards.length;
        cards[i].removeAttribute("data-back");
        const had = d.contains(document.activeElement);
        if (d.hasAttribute("data-once")) {
          const iv = $(`[data-rv-b="${dir}"] span`, d).textContent;
          $(".v-nextr", c).textContent =
            iv === "today" ? "Next review today" : "Next review in " + iv;
          d.setAttribute("data-end", "");
          show.textContent = "Start again";
        }
        if (!d.hasAttribute("data-open")) {
          d.removeAttribute("data-a");
          if (had) show.focus();
        }
        sync();
        busy = false;
        cards[i].animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: "ease-out" });
      };
      const a = c.animate(
        rm.matches
          ? [{ opacity: 1 }, { opacity: 0 }]
          : [
              { transform: `translate(${dx}px,${dy}px) rotate(${dx / 40}deg)`, opacity: 1 },
              {
                transform: `translate(${dx + x * 260}px,${dy + y * 180}px) rotate(${x * 8}deg)`,
                opacity: 0,
              },
            ],
        { duration: 280, easing: "cubic-bezier(0.23,1,0.32,1)" },
      );
      a.onfinish = end;
    };
    show.addEventListener("click", () => {
      if (d.hasAttribute("data-end")) {
        d.removeAttribute("data-end");
        show.textContent = "Show answer";
        return;
      }
      d.setAttribute("data-a", "");
      sync();
      btns[2].focus({ preventScroll: true });
    });
    btns.forEach((b) => b.addEventListener("click", () => answer(b.dataset.rvB)));
    cards.forEach((c) => {
      c.addEventListener("pointerdown", (e) => {
        if (busy || !d.hasAttribute("data-a")) return;
        from = [e.clientX, e.clientY];
        c.setPointerCapture(e.pointerId);
      });
      const at = (e) => {
        const x = e.clientX - from[0],
          y = e.clientY - from[1],
          h = Math.abs(x) > Math.abs(y);
        return [
          x,
          y,
          Math.max(Math.abs(x), Math.abs(y)) > 40
            ? h
              ? x > 0
                ? "right"
                : "left"
              : y > 0
                ? "down"
                : "up"
            : "",
        ];
      };
      c.addEventListener("pointermove", (e) => {
        if (!from) return;
        const [x, y, l] = at(e);
        c.style.transform = `translate(${x}px,${y}px) rotate(${x / 40}deg)`;
        if (l) c.dataset.lean = l;
        else delete c.dataset.lean;
      });
      const drop = (e) => {
        if (!from) return;
        const [x, y, l] = at(e);
        from = null;
        if (l && e.type === "pointerup" && Math.max(Math.abs(x), Math.abs(y)) > 80)
          return answer(l, x, y);
        delete c.dataset.lean;
        c.animate([{ transform: c.style.transform || "none" }, { transform: "none" }], {
          duration: 200,
          easing: "ease-out",
        });
        c.style.transform = "";
      };
      c.addEventListener("pointerup", drop);
      c.addEventListener("pointercancel", drop);
    });
    sync();
  });
  // The table on a phone: one column at a time.
  $$(".v-cmp").forEach((t) =>
    $$(".v-ttabs button", t).forEach((b) =>
      b.addEventListener("click", () => {
        $$(".v-ttabs button", t).forEach((o) => o.setAttribute("aria-pressed", String(o === b)));
        $$(".v-tbl :is(td, thead th:not(:first-child))", t).forEach((c) =>
          c.classList.toggle("off", !c.classList.contains("c" + b.dataset.col)),
        );
      }),
    ),
  );
  // An iPhone has no download, so the first button opens the browser app.
  const ua = navigator.userAgent;
  if (/iPhone|iPad/.test(ua) || (/Mac/.test(ua) && navigator.maxTouchPoints > 1)) {
    const first = $("[data-ph-act] .v-btn");
    first.textContent = "Try it in your browser";
    first.href = "https://app.vuurtoren.app";
    root.dataset.os = "iPhone";
  }
})();
