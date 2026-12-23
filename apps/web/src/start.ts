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
  /** The first frame of the drawing, and what to do when a script does not load (boot.js). */
  __vuurtorenBootAt?: number;
  __vuurtorenBootFailed?: () => void;
  /** The app's styles are in the page; rejects when they do not load (boot.js, where nothing draws). */
  __vuurtorenBootStyles?: Promise<void>;
};
const page = window as BootWindow;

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
    else if (location.pathname !== "/offline.html") location.replace("/offline.html");
    return;
  }
  try {
    sessionStorage.removeItem("vuurtoren-boot-retry");
  } catch {
    // No storage: boot.js could not keep it either.
  }
}

/** A tests' browser, a later start and reduced motion have no drawing to wait for. */
function draws(): boolean {
  try {
    return !(
      navigator.webdriver ||
      document.documentElement.classList.contains("boot-seen") ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  } catch {
    return false;
  }
}

const began = performance.now();
function wait(): void {
  // Without boot.js there is no first frame, and the time counts from here.
  const left = (page.__vuurtorenBootAt ?? began) + LINES_MS - performance.now();
  if (left > 0) setTimeout(wait, left);
  else void load();
}

if (draws()) wait();
else void load();
