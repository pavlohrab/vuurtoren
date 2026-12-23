/* global window, document, navigator, matchMedia, location, performance, requestAnimationFrame, setTimeout, clearTimeout, localStorage, sessionStorage, HTMLScriptElement */
// The start screen's drawing starts once the first frame is on screen, so its first moments
// don't drop frames (src/start.ts and src/bootSplash.ts count from here).
(function () {
  // A script or the styles of the app did not load (src/start.ts, or that file itself): try the page once more,
  // then show the offline page, which has a way to try again. Otherwise the loading screen stays.
  var failed = false;
  // Firefox stops the files still coming when the page is left, and reports each as failed. Such a
  // failure waits. It counts if the page is still here after a while (leaving was called off), or
  // comes back from the back cache.
  var leaving = false;
  var missed = false;
  var wait;
  function stayed() {
    clearTimeout(wait);
    leaving = false;
    if (missed) window.__vuurtorenBootFailed();
  }
  window.addEventListener("beforeunload", function () {
    leaving = true;
    clearTimeout(wait);
    wait = setTimeout(stayed, 20000);
  });
  window.addEventListener("pageshow", function (e) {
    if (e.persisted) stayed();
  });
  window.__vuurtorenBootFailed = function () {
    if (leaving) missed = true;
    if (leaving || failed) return;
    failed = true;
    try {
      if (sessionStorage.getItem("vuurtoren-boot-retry") !== "1") {
        sessionStorage.setItem("vuurtoren-boot-retry", "1");
        location.reload();
        return;
      }
    } catch {
      // No storage: it could not know that it has tried, so it does not try again.
    }
    // The offline address can be answered with the app again, and that must not go round.
    if (location.pathname !== "/offline.html") location.replace("/offline.html");
  };
  window.addEventListener(
    "error",
    function (e) {
      if (e.target instanceof HTMLScriptElement && e.target.type === "module")
        window.__vuurtorenBootFailed();
    },
    true,
  );
  // A later start (the drawing seen before, src/bootSplash.ts): the lighthouse shows finished at
  // once. The app is ready in about 0.6 s and the screen goes then, so a drawing would be cut off
  // half-way (a tower without its lamp).
  try {
    if (localStorage.getItem("vuurtoren-boot-seen") === "1")
      document.documentElement.classList.add("boot-seen");
  } catch {
    // No storage: the drawing plays.
  }
  // Whether anything draws is asked here once, and src/start.ts reads the answer. With no drawing
  // to wait for, the app's styles and script go into the page here. The page then counts as loaded only when the app's code has run, as it would
  // without a loading screen. The styles stand in the head, so those of the app's screens come
  // after them, and the script waits for them. The links are in the built page only.
  var draws = false;
  try {
    draws = !(
      navigator.webdriver ||
      document.documentElement.classList.contains("boot-seen") ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  } catch {
    // Nothing that can be asked: no wait, so the app is not held.
  }
  window.__vuurtorenBootDraws = draws;
  var main = document.querySelector('link[data-app="main"]');
  if (!draws && main) {
    var styles = Array.from(document.querySelectorAll('link[data-app="styles"]'), function (link) {
      return new Promise(function (done, failed) {
        var sheet = document.createElement("link");
        sheet.rel = "stylesheet";
        sheet.crossOrigin = "";
        sheet.onload = done;
        sheet.onerror = failed;
        sheet.href = link.href;
        link.after(sheet);
      });
    });
    window.__vuurtorenBootStyles = Promise.all(styles).then(function () {
      var script = document.createElement("script");
      script.type = "module";
      script.crossOrigin = "";
      script.src = main.href;
      document.head.append(script);
    });
    window.__vuurtorenBootStyles.catch(window.__vuurtorenBootFailed);
  }
  var started = false;
  function go() {
    if (started) return;
    started = true;
    window.__vuurtorenBootAt = performance.now();
    document.documentElement.classList.add("boot-go");
  }
  requestAnimationFrame(function () {
    requestAnimationFrame(go);
  });
  setTimeout(go, 800);
})();
