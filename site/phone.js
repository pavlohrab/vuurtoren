/* The phone page: the table of what works where. */
(() => {
  const root = document.documentElement,
    $ = (s) => document.querySelector(s),
    $$ = (s, r = document) => [...r.querySelectorAll(s)];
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
