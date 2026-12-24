/* The desktop page: the visitor's own system comes first among the downloads and has the filled
   button. Without this script, or on another system, Windows does. */
(() => {
  const ua = navigator.userAgent;
  const touch = /Android|iPhone|iPad/.test(ua) || (/Mac/.test(ua) && navigator.maxTouchPoints > 1);
  const found = [
    ["macOS", /Mac/],
    ["Windows", /Win/],
    ["Linux", /Linux/],
  ].find(([, mark]) => mark.test(ua));
  const rows = [...document.querySelectorAll("[data-sys]")];
  const own = (!touch && rows.find((r) => r.dataset.sys === found?.[0])) || rows[0];
  for (const row of rows) row.querySelector(".v-btn").classList.toggle("v-btn--p", row === own);
  own.parentNode.prepend(own);
})();
