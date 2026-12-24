/**
 * The loading screen (index.html, #boot): a lighthouse draws itself, and the app's code starts when
 * its lines are done (start.ts). Once the app is on screen and the lamp has been lit for a moment,
 * the lighthouse goes into the sidebar's logo (wide screens), or shrinks and fades where there is
 * none (a phone, the welcome steps). Before the intro it stays until the intro has the same
 * picture. With reduced motion nothing draws itself and it just goes.
 *
 * Only the first start draws. Every later start shows the finished picture and leaves as soon as
 * the app is ready (about 0.6 s), with a short fade.
 *
 * When a start takes long (the tables of a long log are made again after an update), the light goes
 * slowly down and up until the app is there, so the screen does not look frozen. After a few
 * seconds it also says what takes so long.
 */

/** A start without the intro stands this long after the first frame. */
const DRAWN_MS = 2400;
/** The lamp and its light are there at this time (index.html). */
const LIT_MS = 1900;
/** The intro takes over long before this. If it never does, the app shows. */
const INTRO_MS = 8000;
/** The words and the light go first, then the lighthouse. */
const LIGHTS_OUT_MS = 160;
/** A light that has gone down comes up again in this time. */
const LIGHT_UP_MS = 250;

/** A start that takes longer than this says what it does. */
const LONG_MS = 4000;
const LONG =
  "Vuurtoren is getting your words and progress ready. This can take a minute, so please keep Vuurtoren open.";

let done = false;
let long: number | undefined;

/** The app's code is here and opens the data: say so when that takes long. */
export function sayWhenLong(): void {
  long = window.setTimeout(() => {
    const line = document.createElement("p");
    line.className = "boot-long";
    line.textContent = LONG;
    document.querySelector("#boot .boot-pic")?.append(line);
  }, LONG_MS);
}

/** Remembered once the drawing has been seen in full. */
const SEEN_KEY = "vuurtoren-boot-seen";

function seenBefore(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

function markSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, "1");
  } catch {
    // No storage: the drawing plays again next time, nothing worse.
  }
}

let first: boolean | undefined;
/** This start draws. Asked before `markSeen` and kept, so the answer stays the same. */
const firstStart = () => (first ??= !seenBefore());

const reducedMotion = () =>
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/** Milliseconds since the first frame of the drawing; Infinity on a later start. */
export function bootAge(): number {
  if (!firstStart()) return Infinity;
  // The drawing starts with the first frame (public/boot.js), not with the page.
  const at = (window as Window & { __vuurtorenBootAt?: number }).__vuurtorenBootAt ?? 0;
  return performance.now() - at;
}

/** The lighthouse stands finished: 1.9 s after its first frame, at once where nothing draws. */
export function bootDrawn(): Promise<void> {
  const draws = document.getElementById("boot") && !navigator.webdriver && !reducedMotion();
  const left = draws ? LIT_MS - bootAge() : 0;
  return left > 0 ? new Promise((done) => setTimeout(done, left)) : Promise.resolve();
}

/**
 * The light of a long start goes down and up. It stops doing so and comes up again, so the intro
 * takes over a lamp that is as bright as its own.
 */
export async function bootLit(): Promise<void> {
  const lights = document.querySelectorAll<HTMLElement>("#boot :is(.boot-beam, .boot-glow)");
  await Promise.allSettled(
    [...lights].map((light) => {
      const now = getComputedStyle(light).opacity;
      for (const a of light.getAnimations?.() ?? [])
        if ((a as CSSAnimation).animationName === "boot-wait") a.cancel();
      const full = getComputedStyle(light).opacity;
      if (now === full) return undefined;
      return light.animate({ opacity: [now, full] }, { duration: LIGHT_UP_MS, easing: "ease" })
        .finished;
    }),
  );
}

/**
 * A moment of silence, played muted while the loading screen stands: it starts the system's media
 * player (on Linux, GStreamer loads its plugins the first time), so the first real clip plays at
 * once.
 */
function warmUpAudio(): void {
  try {
    // A WAV header and 16 bytes of silence (8 kHz, 8-bit, mono).
    const wav =
      "data:audio/wav;base64,UklGRjQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YRAAAACAgICAgICAgICAgICAgICA";
    const audio = new Audio(wav);
    audio.muted = true;
    void audio.play().catch(() => undefined);
  } catch {
    // No media here: nothing to warm up.
  }
}

/** The italic of the Dutch examples is there before the first card that shows one. */
const fetchItalic = () =>
  void document.fonts?.load('italic 1em "Literata Variable"').catch(() => undefined);

/** The app is on screen. With `intro` the loading screen stays until `takeOver()`, at most 8 s. */
export function finishBoot({ intro = false }: { intro?: boolean } = {}): void {
  if (done) return;
  done = true;
  window.clearTimeout(long);
  // The intro starts from the picture alone.
  if (intro) document.querySelector("#boot .boot-long")?.remove();
  warmUpAudio();
  window.setTimeout(fetchItalic, 1000);
  const boot = document.getElementById("boot");
  if (!boot) return;
  // Automated browsers (the tests, the screenshots) get the app at once.
  if (navigator.webdriver) {
    boot.remove();
    return;
  }
  const still = reducedMotion();
  const drew = firstStart();
  markSeen();
  const go = () => {
    if (!boot.isConnected) return;
    if (drew) leave(boot, still);
    else quickLeave(boot, still);
  };
  if (intro) window.setTimeout(go, INTRO_MS);
  else if (drew) window.setTimeout(go, still ? 0 : Math.max(0, DRAWN_MS - bootAge()));
  else go();
}

/** The sidebar's logo, hidden while the lighthouse is on its way to it. */
let hiddenLogo: SVGElement | undefined;

/** Take the loading screen away in this frame, without a fade. Safe to call twice. */
export function takeOver(): void {
  if (hiddenLogo) hiddenLogo.style.opacity = "";
  hiddenLogo = undefined;
  document.getElementById("boot")?.remove();
}

/** A later start: the app is ready, the loading screen fades in a moment. */
function quickLeave(boot: HTMLElement, still: boolean): void {
  if (still || typeof boot.animate !== "function") {
    takeOver();
    return;
  }
  const fade = boot.animate([{ opacity: 1 }, { opacity: 0 }], {
    duration: 250,
    easing: "ease",
    fill: "forwards",
  });
  void fade.finished.then(takeOver, takeOver);
}

/** The lighthouse in the sidebar's logo, without its beam. */
function markBox(mark: SVGElement | null): DOMRect | undefined {
  const parts = [...(mark?.querySelectorAll("path:not(.k-logo-beam)") ?? [])];
  const boxes = parts.map((p) => p.getBoundingClientRect()).filter((b) => b.width && b.height);
  if (!boxes.length) return undefined;
  const left = Math.min(...boxes.map((b) => b.left));
  const top = Math.min(...boxes.map((b) => b.top));
  const right = Math.max(...boxes.map((b) => b.right));
  const bottom = Math.max(...boxes.map((b) => b.bottom));
  return new DOMRect(left, top, right - left, bottom - top);
}

function leave(boot: HTMLElement, still: boolean): void {
  const logo = boot.querySelector<HTMLElement>(".logo");
  if (still || !logo || typeof boot.animate !== "function") {
    takeOver();
    return;
  }
  for (const part of boot.querySelectorAll(".boot-name, .boot-long, .boot-beam, .boot-glow"))
    part.animate({ opacity: 0 }, { duration: LIGHTS_OUT_MS, easing: "ease", fill: "forwards" });
  // The app's own frame may need a moment to lay out its sidebar.
  window.requestAnimationFrame(() => {
    if (!boot.isConnected) return;
    const target = document.querySelector<SVGElement>(".sidebar-brand svg");
    const to = markBox(target);
    const frame = logo.getBoundingClientRect();
    const from = logo.querySelector(".lh")?.getBoundingClientRect() ?? frame;
    const [x, y] = [from.left + from.width / 2, from.top + from.height / 2];
    logo.style.transformOrigin = `${x - frame.left}px ${y - frame.top}px`;
    const end = to
      ? `translate(${to.left + to.width / 2 - x}px, ${to.top + to.height / 2 - y}px) scale(${
          to.height / from.height
        })`
      : "scale(0.6)";
    if (to && target) {
      hiddenLogo = target;
      target.style.opacity = "0";
    }
    logo.animate(
      [
        { transform: "none", opacity: 1 },
        { transform: end, opacity: to ? 1 : 0 },
      ],
      {
        duration: to ? 1800 : 700,
        delay: LIGHTS_OUT_MS,
        easing: "cubic-bezier(.65,0,.25,1)",
        fill: "forwards",
      },
    );
    // The background layer's opacity, not its color: the graphics card does it, so the
    // lighthouse moves smoothly while the app renders under it.
    const bg = boot.querySelector<HTMLElement>(".boot-bg") ?? boot;
    const fade = bg.animate([{ opacity: 1 }, { opacity: 0 }], {
      duration: 800,
      delay: to ? 1200 : 200,
      easing: "ease",
      fill: "forwards",
    });
    void fade.finished.then(takeOver, takeOver);
  });
}
