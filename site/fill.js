/* Fill in the missing word, with the app's own check (check.ts, ExerciseCard.tsx). A word one or two letters off
   is "Almost", with those letters underlined. A hint shows one letter more, and after the last but one the answer. */
(() => {
  const plain = (t) => t.normalize("NFD").replace(/\p{M}/gu, "");
  const tidy = (t) =>
    t
      .normalize("NFC")
      .trim()
      .toLowerCase()
      .replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
  // How many letters differ. Two letters that changed places count as one.
  const off = (a, b) => {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++)
      for (let j = 1; j <= b.length; j++) {
        d[i][j] = Math.min(
          d[i - 1][j] + 1,
          d[i][j - 1] + 1,
          d[i - 1][j - 1] + (a[i - 1] !== b[j - 1]),
        );
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
          d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    return d[a.length][b.length];
  };
  const nl = (html) => `<span lang="nl">${html}</span>`;

  for (const form of document.querySelectorAll("[data-fill]")) {
    const $ = (s) => form.querySelector(s);
    const word = form.dataset.fill;
    const box = $("input");
    const say = $(".v-ord-r");
    const go = $("[type=submit]");
    const label = go.querySelector("span");
    const key = go.querySelector(".key");
    const hint = $("[data-fill-h]");
    const row = hint.parentNode;
    const seen = row.querySelector("[role=status]");
    const ask = hint.innerHTML;
    let letters = 0;
    const over = () => box.readOnly;
    const ready = () => (go.disabled = !over() && !box.value.trim());

    // The word with the letters underlined that you had wrong.
    const marked = (typed) =>
      `<span class="sr">${word}</span><span aria-hidden="true">${[...word]
        .map((c, i) => (c === typed[i] ? c : `<u>${c}</u>`))
        .join("")}</span>`;
    const result = (typed) => {
      if (typed && plain(typed) === plain(word))
        return typed === word ? "Well done" : `Well done. Check the accent marks: ${nl(word)}`;
      if (typed && off(typed, word) <= 2) return `Almost. The answer is ${nl(marked(typed))}.`;
      return `Not quite. The answer is ${nl(word)}.`;
    };
    const end = (given) => {
      const typed = tidy(given);
      form.toggleAttribute(plain(typed) === plain(word) ? "data-right" : "data-wrong", true);
      box.readOnly = true;
      row.style.visibility = "hidden";
      label.textContent = "Start again";
      key.hidden = true;
      say.innerHTML = result(typed);
      ready();
      if (matchMedia("(pointer: coarse)").matches) box.blur();
    };
    const again = () => {
      form.removeAttribute("data-right");
      form.removeAttribute("data-wrong");
      box.readOnly = false;
      box.value = say.textContent = seen.textContent = "";
      letters = 0;
      hint.innerHTML = ask;
      row.style.visibility = "";
      label.textContent = "Check";
      key.hidden = false;
      ready();
    };
    const help = (e) => {
      if (over()) return;
      if (letters >= word.length - 1) {
        const focused = document.activeElement === hint;
        end("");
        if (focused) go.focus({ preventScroll: true });
        return;
      }
      seen.textContent = word.slice(0, ++letters) + "…";
      if (letters === word.length - 1) hint.textContent = "Show answer";
      // After a hint you go on typing, as in the app. A touch opens no keyboard.
      if (e.pointerType !== "touch") box.focus({ preventScroll: true });
    };

    hint.addEventListener("mousedown", (e) => e.preventDefault());
    hint.addEventListener("click", help);
    box.addEventListener("input", ready);
    box.addEventListener("keydown", (e) => {
      if (e.key !== "?") return;
      e.preventDefault();
      help(e);
    });
    // Enter in the field sends the form too. After the result only the button starts again.
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!over() && box.value.trim()) end(box.value);
    });
    go.addEventListener("click", (e) => {
      if (!over() || (!e.detail && document.activeElement === box)) return;
      e.preventDefault();
      again();
      if (e.pointerType !== "touch") box.focus({ preventScroll: true });
    });
    ready();
  }
})();
