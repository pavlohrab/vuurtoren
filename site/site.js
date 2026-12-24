/* What every page does: the theme and the menus. Everything reads without it. */
(() => {
  const root = document.documentElement;
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];

  // Theme: as your device, light or dark. themeHead in src/parts.mjs has already set the first one.
  const names = { system: "same as your device", light: "light", dark: "dark" };
  const next = { system: "light", light: "dark", dark: "system" };
  const dark = matchMedia("(prefers-color-scheme: dark)");
  let now = new URLSearchParams(location.search).get("theme");
  try {
    if (!(now in names)) now = localStorage.getItem("vuurtoren-theme");
  } catch {
    // The browser keeps nothing for this site.
  }
  if (!(now in names)) now = "system";
  const show = (theme) => {
    now = theme;
    root.dataset.theme = theme === "system" ? (dark.matches ? "dark" : "light") : theme;
    for (const b of $$("[data-theme-btn]")) {
      b.dataset.mode = theme;
      b.title = "Theme: " + names[theme];
      b.setAttribute("aria-label", b.title);
      const label = b.querySelector("[data-theme-l]");
      if (label) label.textContent = names[theme][0].toUpperCase() + names[theme].slice(1);
    }
    document.dispatchEvent(new Event("themechange"));
  };
  // Remembered over all pages, in this browser only. Only a choice is saved.
  const choose = (theme) => {
    try {
      localStorage.setItem("vuurtoren-theme", theme);
    } catch {
      // The choice holds for this page.
    }
    show(theme);
  };
  dark.addEventListener("change", () => now === "system" && show("system"));
  for (const b of $$("[data-theme-btn]")) b.addEventListener("click", () => choose(next[now]));
  show(now);

  // Menus close on Escape, on a click elsewhere, after a choice and when the focus leaves them.
  for (const menu of $$(".v-menu"))
    menu.addEventListener("focusout", (e) => {
      if (e.relatedTarget && !menu.contains(e.relatedTarget)) menu.open = false;
    });
  document.addEventListener(
    "click",
    (e) => {
      for (const menu of $$(".v-menu[open]"))
        if (!menu.contains(e.target) || e.target.closest("a")) menu.open = false;
    },
    true,
  );
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    for (const menu of $$(".v-menu[open]")) {
      menu.open = false;
      menu.querySelector("summary").focus();
    }
  });

  // An iPhone has no download, so the button of the header opens the browser app.
  const ua = navigator.userAgent;
  if (/iPhone|iPad/.test(ua) || (/Mac/.test(ua) && navigator.maxTouchPoints > 1))
    for (const b of $$(".v-nav .v-btn")) {
      b.textContent = "Try it";
      b.href = "https://app.vuurtoren.app";
    }

  // The covers low on a page load when they come near (the rule for data-late in src/styles/site.css).
  const near = new IntersectionObserver(
    (entries) => {
      for (const { isIntersecting, target } of entries) {
        if (!isIntersecting) continue;
        target.setAttribute("data-near", "");
        near.unobserve(target);
      }
    },
    { rootMargin: "600px" },
  );
  for (const el of $$("[data-late]")) near.observe(el);
})();
