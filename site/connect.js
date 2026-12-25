/* Connect: the page behind the QR code. The code stands after the # of the address, which a browser doesn't
   send. It goes into the field and, when you press the button, to the clipboard, and nowhere else. */
(() => {
  const page = document.getElementById("connect");
  const field = page.querySelector("[data-co-link]");
  const note = page.querySelector("[data-co-say]");
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const device = ios ? "ios" : /Android/.test(ua) ? "android" : "computer";

  // how: "", "copied" or "refused", when the browser doesn't let the page copy.
  const say = (how) => {
    page.dataset.state = how ? `${device}-${how}` : device;
    note.toggleAttribute("data-bad", how === "refused");
    note.textContent =
      how === "copied"
        ? "Copied."
        : how !== "refused"
          ? ""
          : ios
            ? "The link was not copied. Hold your finger on it and choose Copy."
            : "The link was not copied. It is selected, so press Ctrl+C, or Cmd+C on a Mac.";
  };
  // The app reads only this exact address, whatever the page was served at.
  const fill = () => {
    // Without a code the link pairs nothing, so there is none to copy.
    if (!new URLSearchParams(location.hash.slice(1)).get("code")) {
      field.value = "";
      page.dataset.state = "none";
      return;
    }
    field.value = "https://vuurtoren.app/connect" + location.hash;
    say("");
  };
  fill();
  // A new code in the same tab.
  addEventListener("hashchange", fill);
  // "Skip to content" would put its own name in the address, in the place of the code.
  page.querySelector(".v-skip").addEventListener("click", (e) => {
    e.preventDefault();
    page.querySelector("main").focus();
  });

  page.querySelector("[data-co-copy]").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(field.value);
      say("copied");
    } catch {
      say("refused");
      field.focus({ preventScroll: true });
      field.select();
    }
  });
})();
