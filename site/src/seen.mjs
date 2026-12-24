// What a visitor can see. Both checks in a browser use it, because a press and a key also work outside the window.

/** Runs in the page: the sections, titles and exercises that stand outside it or have no size. */
export function unseen() {
  const out = [];
  for (const e of document.querySelectorAll(
    "main section, main :is(h1, h2), [data-ord], [data-fill], [data-deck], [data-contact]",
  )) {
    // A picture of the app shows only a part of its screen.
    if (e.closest('[role="img"]')) continue;
    // Connect has the steps for each device and shows one of them.
    if (e.closest("[data-state]") && !e.checkVisibility()) continue;
    // The form of About can't be sent without scripts.
    if (e.matches("[data-contact]") && matchMedia("(scripting: none)").matches) continue;
    const r = e.getBoundingClientRect();
    const name = `${e.tagName.toLowerCase()}${e.id && "#" + e.id}.${[...e.classList].join(".")}`;
    if (r.width < 40 || r.height < 16)
      out.push(`${name} is ${Math.round(r.width)} by ${Math.round(r.height)} px`);
    if (r.left < -1 || r.right > innerWidth + 1 || r.top + scrollY < 0)
      out.push(`${name} stands outside the page, from ${Math.round(r.left)} px`);
  }
  return out;
}
