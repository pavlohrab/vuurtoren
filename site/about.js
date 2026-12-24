/* The address and the form of About. The form goes to the feedback Worker (server/feedback, /v1/contact), which sends it on
   to Pavlo. */
(() => {
  // The page shows the address with [at]. The real one is put together on the press, so that bots don't read it.
  for (const a of document.querySelectorAll("[data-mail]"))
    a.addEventListener("click", (e) => {
      e.preventDefault();
      location.href = "mailto:" + ["pavlo", "vuurtoren.app"].join("@");
    });

  const form = document.querySelector("[data-contact]");
  const note = document.getElementById("c-note");
  const button = form.querySelector("button");
  // Off in the page: without this script a press would put the words in the address.
  button.disabled = false;
  // field: the one that is wrong. It gets the focus.
  const say = (text, state, field) => {
    note.textContent = text;
    note.toggleAttribute("data-bad", state === "error");
    for (const f of form.querySelectorAll("input, textarea"))
      if (f === field) f.setAttribute("aria-invalid", "true");
      else f.removeAttribute("aria-invalid");
    field?.focus();
  };
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const data = Object.fromEntries(new FormData(form));
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(data.email || "").trim()))
      return say("Write your email address, so I can answer.", "error", form.elements.email);
    if (String(data.message || "").trim().length < 2)
      return say("Write a message first.", "error", form.elements.message);
    button.disabled = true;
    say("Sending…");
    try {
      const res = await fetch("https://issue.vuurtoren.app/v1/contact", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(data),
      });
      const out = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(out.error || "It didn't go through.");
      form.reset();
      say("Sent. Thank you, I'll answer by email.", "sent");
    } catch (err) {
      // The browser's own messages, such as "Failed to fetch", have no period.
      const why = err?.message ? err.message.replace(/[^.!?]$/, "$&.") + " " : "";
      say(why + "You can also email me.", "error");
    } finally {
      button.disabled = false;
    }
  });
})();
