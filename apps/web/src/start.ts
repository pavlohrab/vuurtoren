/**
 * The page's own script: it loads the app (main.tsx). On a first start the app waits until the
 * loading screen has drawn its lines, because the app's start stops every drawing on the same
 * thread for a quarter of a second. Its files come over the network meanwhile (vite.config.ts).
 * Where nothing draws, public/boot.js puts the app's styles and its file in the page, and the
 * import here is of that same file.
 *
 * Nothing is imported at the top, and whatever goes wrong here, the app still loads.
 */
export {};

type BootWindow = Window & {
  /** Whether this start draws, the first frame of the drawing, and what to do when a script does
   * not load (boot.js). */
  __vuurtorenBootDraws?: boolean;
  __vuurtorenBootAt?: number;
  __vuurtorenBootFailed?: () => void;
  /** The app's styles are in the page; rejects when they do not load (boot.js, where nothing draws). */
  __vuurtorenBootStyles?: Promise<void>;
};
const page = window as BootWindow;

// For a start without boot.js, or with an older one. Firefox reports the files it stops when the
// page is left as failed, so the way to the offline page waits, as in boot.js.
let leaving = false;
let missed = false;
let timer: ReturnType<typeof setTimeout> | undefined;
function offline(): void {
  if (leaving) missed = true;
  else if (location.pathname !== "/offline.html") location.replace("/offline.html");
}
function stayed(): void {
  clearTimeout(timer);
  leaving = false;
  if (missed) offline();
}
window.addEventListener("beforeunload", () => {
  leaving = true;
  clearTimeout(timer);
  timer = setTimeout(stayed, 20_000);
});
window.addEventListener("pageshow", (e) => {
  if (e.persisted) stayed();
});

/** The lines are drawn this long after the first frame (index.html). */
const LINES_MS = 1550;

async function load(): Promise<void> {
  try {
    await page.__vuurtorenBootStyles;
    // Keep the await. Vite loads the styles in a step around the import, and a `.then` behind the
    // import would end up inside that step, where it never hears that the styles failed.
    await import("./main.js");
  } catch (e) {
    console.error("The app did not load:", e);
    // After an update the service worker of the version before can still give its own boot.js.
    if (page.__vuurtorenBootFailed) page.__vuurtorenBootFailed();
    else offline();
    return;
  }
  try {
    sessionStorage.removeItem("vuurtoren-boot-retry");
  } catch {
    // No storage: boot.js could not keep it either.
  }
}

const began = performance.now();
function wait(): void {
  // Until the first frame is on screen, the time counts from here.
  const left = (page.__vuurtorenBootAt ?? began) + LINES_MS - performance.now();
  if (left > 0) setTimeout(wait, left);
  else void load();
}

// Without boot.js nothing draws: the drawing waits for boot.js to start it.
if (page.__vuurtorenBootDraws) wait();
else void load();
