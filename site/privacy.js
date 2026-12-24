/* Privacy: a link into a closed fold opens it, and all folds are open on paper. */
(() => {
  const folds = [...document.querySelectorAll(".v-pv .v-fold")];
  const reveal = () => {
    const el = location.hash && document.getElementById(location.hash.slice(1));
    const fold = el && el.closest(".v-pv .v-fold");
    if (fold) fold.open = true;
  };
  reveal();
  addEventListener("hashchange", reveal);

  let shut = [];
  addEventListener("beforeprint", () => {
    shut = folds.filter((d) => !d.open);
    for (const d of shut) d.open = true;
  });
  addEventListener("afterprint", () => {
    for (const d of shut) d.open = false;
    shut = [];
  });
})();
