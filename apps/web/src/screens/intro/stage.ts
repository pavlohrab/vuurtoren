import "./intro.css";
import { MAP } from "./art.js";
import { clamp, momentOf, Painter, smooth, soften } from "./paint.js";
import type { Moment, Rect, Scene, TextId, View } from "./paint.js";
import { FOOT, LAMP, poses, UNIT } from "./poses.js";
import { Story, type Step } from "./story.js";

/**
 * The intro on a page: it measures the texts, plays the story and draws every frame, outside React.
 *
 * The root has the class "intro" and starts with data-scene="0" and data-tone="day". In it stand,
 * once each: a canvas; `.st-map` (ROUTE); `.st-tower` (TOWER_DAY and TOWER_NIGHT), which starts
 * with all six layers in data-off; `.st-boat` (SHIP); `.st-glow` with `.st-halo` and `.st-flare`;
 * `.st-name`; `.st-words` with a span for each word and its English in an i; the buttons
 * `.st-lamp`, `.st-btn` with a span[data-l] "next", "lamp" and "start", and `.st-skip` in
 * `.st-top`; `.st-probe`, hidden; the status line `.st-say`; a `.st-txt[data-t]` for "1", "2",
 * "2b" and "3"; and `.st-day`, a second copy of "3".
 *
 * The stage listens to all input itself, and to the arrow keys wherever the focus is. The page
 * adds no listener for them. They do nothing while the root is inside an `inert` element.
 */
export interface StageOptions {
  dark: boolean;
  still: boolean;
  /** How much larger the page's letters are than the app's own. At 1 they are the mock's. */
  textScale: number;
  /** Android's own letter size, which makes every px letter larger. */
  textZoom: number;
  /** "draw": the lines draw themselves (from Settings). "drawn": it stands there finished (after
   * the loading screen). */
  start: "draw" | "drawn";
  onStep(step: Step, lamp: boolean): void;
  onLeave(how: "start" | "skip"): void;
  /** The daylight has reached the top of the page, or has left it. */
  onHigh?(high: boolean): void;
}

export interface Stage {
  /**
   * Fonts there, pictures painted, first frame drawn. At most 1.5 s, then without the fonts. When
   * the intro is left or destroyed before that, it stays open. A step asked for earlier waits for
   * it. It rejects when the picture can't be drawn.
   */
  ready: Promise<void>;
  /** The scene goes from the logo to step 1. */
  begin(): void;
  next(): void;
  back(): boolean;
  skip(): void;
  set(o: Partial<Pick<StageOptions, "dark" | "still" | "textScale" | "textZoom">>): void;
  destroy(): void;
}

const FONTS = [
  '600 16px "Bricolage Grotesque"',
  '700 16px "Bricolage Grotesque"',
  '600 16px "Inter Variable"',
  '500 16px "Literata Variable"',
  'italic 500 16px "Intro Italic"',
];
const FONT_WAIT = 1500;
/** How long a text stays in the status line. */
const SAID = 4000;

function setText(el: Element, name: string, value: string): void {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
}

export function createStage(root: HTMLElement, o: StageOptions): Stage {
  const find = <T extends Element = HTMLElement>(selector: string): T => {
    const el = root.querySelector<T>(selector);
    if (!el) throw new Error(`The intro has no ${selector}.`);
    return el;
  };
  const canvas = find<HTMLCanvasElement>("canvas");
  const tower = find(".st-tower");
  const night = find<SVGElement>(".tw-n");
  const ship = find(".st-boat");
  const route = find<SVGElement>(".st-map > svg");
  const glow = find(".st-glow");
  const halo = find(".st-halo");
  const flare = find(".st-flare");
  const name = find(".st-name");
  const words = find(".st-words");
  const lamp = find(".st-lamp");
  const button = find<HTMLButtonElement>(".st-btn");
  const topRow = find(".st-top");
  const probe = find(".st-probe");
  const status = find(".st-say");
  const dayText = find(".st-day");
  const texts = [...root.querySelectorAll<HTMLElement>(".st-txt")];

  const { onStep, onLeave } = o;
  let { dark, still, textScale, textZoom } = o;
  const story = new Story({ still });
  const painter = new Painter(canvas);
  const life = new AbortController();
  const view: View = {
    W: 0,
    H: 0,
    wide: false,
    density: 1,
    dark,
    still,
    safeTop: 0,
  };
  let scene: Scene | null = null;
  /** Each Dutch word, its English, and how far its middle is from the lamp. */
  let sentence: { nl: HTMLElement; en: HTMLElement | null; x: number }[] = [];
  /** The first place of the texts, and the edge that the phone keeps for itself at the side. */
  let textLeft = 0;
  let textTop = 0;
  let safeSide = 0;
  /** What was drawn last. NaN: draw it again. */
  let lastDay = NaN;
  let lastFlare = NaN;

  let raf = 0;
  let last = 0;
  /** Ticks since the last step. The browser needs long for the first frames of a step. */
  let ticks = 0;
  /** How often frames came late: over 1.5 the canvas gets fewer pixels, for good. */
  let late = 0;
  let seen = true;
  let isReady = false;
  let asked = false;
  /** It has left or is destroyed: no input, no frames. */
  let over = false;
  let sayTimer: ReturnType<typeof setTimeout> | undefined;
  let fontTimer: ReturnType<typeof setTimeout> | undefined;

  /* ---------- Where things are ---------- */

  function layout(): void {
    const W = root.clientWidth;
    const H = root.clientHeight;
    if (!W || !H) return;
    const wide = W > H && W > 760;
    const edge = getComputedStyle(probe);
    const px = (v: string) => Math.ceil(parseFloat(v)) || 0;
    const safeTop = px(edge.paddingTop);
    const safeBottom = px(edge.paddingBottom);
    safeSide = Math.max(px(edge.paddingLeft), px(edge.paddingRight));
    const density = Math.min(late > 1 ? 1.25 : 2, devicePixelRatio || 1);
    Object.assign(view, { W, H, wide, density, safeTop });
    painter.fit(view);
    root.toggleAttribute("data-wide", wide);
    root.style.setProperty("--fs", String(textScale));
    root.style.setProperty("--tz", String(textZoom));

    const margin = wide ? Math.max(40, Math.round(W * 0.06)) : 24;
    const M = margin + safeSide;
    const textWidth = wide ? Math.min(440, Math.round(W * 0.33)) : W - 2 * M;
    root.style.setProperty("--m", `${M}px`);
    for (const t of texts) {
      t.style.width = `${textWidth}px`;
      t.style.maxHeight = "none";
    }
    const buttonHeight = button.offsetHeight;
    const room = H - safeTop - safeBottom;
    const heights = {} as Record<TextId, number>;
    let tall: number;
    // Large text gets as much room as leaves the scene its own; it never covers the lighthouse.
    const least = Math.min(0.6, 1 / (textScale * textZoom)) + 0.001;
    for (let size = 1; ; size = Math.max(least, size - 0.05)) {
      root.style.setProperty("--tk", String(size));
      for (const t of texts) heights[t.dataset.t as TextId] = t.offsetHeight;
      tall = Math.max(...Object.values(heights));
      const fits = wide
        ? tall + buttonHeight + 130 < room
        : room - tall - buttonHeight - 100 > Math.min(210, H * 0.33);
      if (fits && !texts.some((t) => t.scrollWidth > t.clientWidth + 1)) break;
      if (size <= least) break;
    }
    const y0 = wide
      ? Math.max(84 + safeTop, Math.round((H - tall - 28 - buttonHeight) / 2))
      : topRow.offsetTop + topRow.offsetHeight + 14;
    // Very large letters on a low, wide page: the button stays on it and the text scrolls.
    const by = wide
      ? Math.min(y0 + tall + 28, H - safeBottom - 16 - buttonHeight)
      : H - margin - safeBottom - buttonHeight;
    for (const t of texts) {
      t.style.top = `${y0}px`;
      t.style.maxHeight = `${Math.max(80, by - y0 - 12)}px`;
    }
    texts.forEach(more);
    button.style.top = `${by}px`;
    button.style.width = wide ? "auto" : `${textWidth}px`;
    textLeft = M;
    textTop = y0;

    const end = {
      1: y0 + heights[1],
      2: y0 + Math.max(heights[2], heights["2b"]),
      3: y0 + heights[3],
    };
    const p = poses({ W, H, wide, M, end, by });
    root.toggleAttribute("data-names", p.names);
    route.style.setProperty("--k", String(p.kk));
    const bottom = wide ? by + buttonHeight + 8 : Math.max(end[1], end[2], end[3]) + 8;
    const buttonBox: Rect = [M, by, M + button.offsetWidth, by + buttonHeight];
    // What stays free of waves and lines: the text, with a soft edge.
    const free = (id: TextId) => {
      const low = y0 + heights[id] + 6;
      const box: Rect = wide ? [-60, y0 - 8, M + textWidth + 12, low] : [-60, -60, W + 60, low];
      return {
        picture: soften(view, box),
        low: low + 40,
        right: wide ? M + textWidth + 52 : W,
        tone: "",
      };
    };
    // On a narrow screen the ship can be half outside, and a large button can cover it. Then it
    // waits for the map.
    for (const n of [1, 2] as const) {
      const q = p[n];
      const u = Math.exp(q.z) * UNIT;
      const x = q.lx + q.bo * u;
      const half = 22 * u * 0.19;
      const y = q.ly + (FOOT - LAMP) * u;
      const cut = x - half < -1 && x + half > 0;
      const covered =
        wide && x - half < buttonBox[2] + 4 && y > by && y - 5 * u < by + buttonHeight;
      if (cut || covered) q.ba = 0;
    }
    scene = {
      poses: p,
      corner: [wide ? M + textWidth + 12 : W, y0 - 8, bottom],
      free: { "1": free("1"), "2": free("2"), "2b": free("2b"), "3": free("3") },
      button: buttonBox,
      text: [M, y0, M + textWidth, y0 + tall],
      lift: clamp((p[2].hor - bottom - 6) / (p[2].hor - p[3].hor), 0.08),
    };
    painter.setScene(scene);

    shade(scene, textWidth, heights["2b"]);
    placeWords(p[2], M);
    lamp.style.transform = `translate(${p[2].lx}px,${p[2].ly}px)`;
    const foot = p[0].ly + (FOOT - LAMP) * Math.exp(p[0].z) * UNIT;
    name.style.top = `${foot + (wide ? 26 : 30)}px`;
    route.style.width = `${MAP.w * p.kk}px`;
    route.style.transform = `translate(${p[3].mx + MAP.x * p.kk}px,${p[3].my + MAP.y * p.kk}px)`;
    paintDay();
    lastDay = lastFlare = NaN;
    story.place(p);
    sync();
  }

  /**
   * The light in the viewer's face gets weaker with the distance to the lamp, so the text can be
   * read in one color.
   */
  function shade({ poses: p, text }: Scene, textWidth: number, height: number): void {
    const { W, H, wide } = view;
    const x = p[2].lx + (wide ? W * 0.05 : 0);
    const y = p[2].ly + H * (wide ? 0.1 : 0.14);
    const reach = 1.08 * (wide ? x - text[0] - textWidth : y - text[1] - height);
    const stops = [1, 0.93, 0.75, 0.5, 0.25, 0.07, 0].map(
      (v, i) =>
        `rgb(0 0 0 / calc(var(--dim, 1) + (1 - var(--dim, 1)) * ${v})) ${Math.round(reach * (0.1 + 0.15 * i))}px`,
    );
    glow.style.setProperty(
      "--shade",
      `radial-gradient(circle at ${Math.round(x)}px ${Math.round(y)}px, ${stops.join(", ")})`,
    );
  }

  /** The Dutch sentence starts beside the lamp and fits on one line. */
  function placeWords(p: { lx: number; ly: number; z: number }, M: number): void {
    const x0 = p.lx + 8.4 * Math.exp(p.z) * UNIT + (view.wide ? 24 : 12);
    let size = view.wide ? 46 : 30;
    const apply = () => {
      words.style.fontSize = `${size / textZoom}px`;
    };
    // The letters get wider as they get smaller, so it is measured again.
    for (let i = 0; i < 3; i++) {
      apply();
      const width = words.getBoundingClientRect().width;
      if (width) size = Math.min(size, ((view.W - M - x0) / width) * size);
    }
    apply();
    words.style.left = `${x0}px`;
    words.style.top = `${p.ly - size * 0.98}px`;
    sentence = [...words.children].map((s) => {
      const nl = s as HTMLElement;
      return { nl, en: nl.querySelector("i"), x: x0 + nl.offsetLeft + nl.offsetWidth / 2 - p.lx };
    });
  }

  function paintDay(): void {
    if (!scene) return;
    painter.paintDay(view, scene.poses, (token) => {
      probe.style.color = `var(${token})`;
      return getComputedStyle(probe).color;
    });
  }

  /** A text that is larger than its place fades at the bottom until its end is there. */
  function more(t: HTMLElement): void {
    t.toggleAttribute("data-more", t.scrollTop + t.clientHeight < t.scrollHeight - 1);
  }

  /* ---------- One frame ---------- */

  function paint(): void {
    if (!scene) return;
    const m = momentOf(view, story);
    painter.draw(view, story, m);
    move(m, scene);
  }

  /**
   * The finished logo of a first start stands where the loading screen has it, to the pixel. A
   * scaled drawing is put on the screen a fraction of a pixel beside a laid out one, so until it
   * moves it is laid out in the same way.
   */
  function placeTower(x: number, y: number, scale: number): void {
    const { cur, step } = story;
    const logo = scene?.poses[0];
    const laid =
      o.start === "drawn" &&
      step <= 1 &&
      !!logo &&
      cur.lx === logo.lx &&
      cur.ly === logo.ly &&
      cur.z === logo.z;
    const s = tower.style;
    // A layout engine counts in 1/64 of a pixel and cuts off the rest.
    const cut = (v: number) => Math.floor(v * 64 + 1e-6) / 64;
    const high = cut(540 * scale);
    const wide = cut((high * 40) / 72);
    s.left = laid ? `${cut(x + 150 * scale - wide / 2)}px` : "";
    s.top = laid ? `${cut(y)}px` : "";
    s.width = laid ? `${wide}px` : "";
    s.height = laid ? `${high}px` : "";
    s.transform = laid ? "none" : `translate3d(${x}px,${y}px,0) scale(${scale})`;
  }

  /** The drawings above the canvas follow the same camera. */
  function move(m: Moment, { corner }: Scene): void {
    const { W, H, wide, safeTop } = view;
    const { cur, now: t, step } = story;
    const { day, unit: U, scale, beam: B, front, shipScale } = m;
    if (step === 2) {
      // Each word is lit when the light reaches it, and its English right behind it.
      const L = m.length;
      const reach = story.lamp && m.across > 0 ? m.across * L * 0.97 * clamp(B * 1.4) : 0;
      for (const { nl, en, x } of sentence) {
        nl.style.setProperty("--lit", smooth((reach - x) / (L * 0.16)).toFixed(3));
        if (en) en.style.opacity = smooth((reach - x - L * 0.1) / (L * 0.12)).toFixed(3);
      }
    }
    // The text and Skip turn to the colors of the day when the daylight reaches them.
    const map = step === 3;
    const toText =
      Math.hypot(corner[0] * (wide ? 0.55 : 0.4) - cur.lx, (corner[1] + corner[2]) / 2 - cur.ly) /
      m.reach;
    const toSkip = Math.hypot(W - 44 - safeSide - cur.lx, 36 + safeTop - cur.ly);
    root.toggleAttribute("data-dawn", map && day > 0.03);
    const high = map && day * m.reach > toSkip;
    if (high !== root.hasAttribute("data-high")) {
      root.toggleAttribute("data-high", high);
      o.onHigh?.(high);
    }
    root.toggleAttribute("data-morning", map && day > toText);
    root.toggleAttribute("data-full", map && day > 0.985);
    if (day !== lastDay) {
      lastDay = day;
      dayText.style.clipPath = `circle(${day * m.reach}px at ${cur.lx - textLeft}px ${cur.ly - textTop}px)`;
    }

    placeTower(cur.lx - 150 * scale, cur.ly - LAMP * U, scale);
    night.style.opacity = String(Math.min(m.night, 1 - clamp(day * 5)));
    const glowSize = (15 + 60 * front * (H / 500)) * U;
    halo.style.transform = `translate3d(${cur.lx}px,${cur.ly}px,0) scale(${glowSize / 100})`;
    halo.style.opacity = String(B * (m.night > 0.5 ? 0.62 + 0.3 * front : 0.5) * (1 - day));
    swell(cur.th + Math.PI / 2, clamp(cur.fl) * B);

    const bob = view.still || map ? 0 : 1;
    // The ship shows only where there is water.
    ship.style.opacity = String(
      story.landed ? 0 : clamp(cur.ba) * smooth((m.shipY - cur.hor) / 20),
    );
    const x = m.shipX - 22 * shipScale;
    const y = m.shipY - 26 * shipScale + bob * Math.sin(t * 1.1) * 1.3 * shipScale;
    ship.style.transform = `translate3d(${x}px,${y}px,0) scale(${shipScale}) rotate(${bob * Math.sin(t * 0.9) * 2}deg)`;
    ship.style.setProperty("--bl", String(clamp(cur.bl)));
    ship.style.setProperty("--dx", `${(cur.lx + cur.bo * U - m.shipX) / shipScale}px`);
  }

  /**
   * The light turns through the viewer: one soft swell, strongest when it points straight out.
   * `off` is how far it has turned from there.
   */
  function swell(off: number, strength: number): void {
    const F = view.still ? 0 : strength * smooth((1 - Math.abs(off) / (off < 0 ? 0.85 : 1)) * 1.2);
    if (F === lastFlare) return;
    lastFlare = F;
    flare.style.opacity = F.toFixed(3);
    flare.style.setProperty("--x", `${story.cur.lx}px`);
    flare.style.setProperty("--y", `${story.cur.ly}px`);
    glow.toggleAttribute("data-on", F > 0);
    glow.style.setProperty("--dim", (1 - 0.42 * F).toFixed(3));
    const least = off > 0 && root.hasAttribute("data-flare") ? 0.25 : 0.65;
    root.toggleAttribute("data-flare", story.step === 2 && F > least);
  }

  function loop(ms: number): void {
    raf = 0;
    // A long frame right after a step is no jump.
    const most = ticks++ < 2 ? 1 / 60 : 0.1;
    const dt = last ? Math.min(most, (ms - last) / 1000) : 0.016;
    if (last) {
      late = clamp(late + (ms - last > 24 ? 0.02 : -0.004), 0, 2);
      if (late >= 1.5 && view.density > 1.25) {
        view.density = 1.25;
        painter.fit(view);
        late = 2;
      }
    }
    last = ms;
    story.tick(dt);
    sync();
    paint();
    if (seen && !document.hidden && !story.idle) raf = requestAnimationFrame(loop);
  }
  function wake(): void {
    if (raf || over || !seen || document.hidden) return;
    last = 0;
    raf = requestAnimationFrame(loop);
  }
  function rest(): void {
    cancelAnimationFrame(raf);
    raf = 0;
  }

  /* ---------- The story on the page ---------- */

  /** The page's attributes are the story's state. The stylesheet does the rest. */
  function sync(): void {
    const { step } = story;
    setText(root, "data-scene", String(step));
    setText(root, "data-lamp", story.lamp ? "on" : "off");
    setText(root, "data-tone", step === 1 || step === 2 ? "night" : "day");
    if (step !== 0) root.removeAttribute("data-draw");
    root.toggleAttribute("data-back", story.from === 3);
    root.toggleAttribute("data-near", story.near);
    root.toggleAttribute("data-landed", story.landed);
    setText(tower, "data-off", story.away);
    tower.toggleAttribute("data-lit", story.lit);
    tower.toggleAttribute("data-door", story.door);
    tower.toggleAttribute("data-window", story.window);
  }

  /** The button's word. */
  function label(): void {
    const { step } = story;
    const word = step === 3 ? "start" : step === 2 && !story.lamp ? "lamp" : "next";
    for (const s of button.children)
      s.toggleAttribute("data-on", (s as HTMLElement).dataset.l === word);
    button.disabled = step === 0;
  }

  /** The text of the step that shows. */
  function shown(): HTMLElement | undefined {
    const id = story.step === 2 && story.lamp ? "2b" : String(story.step);
    return texts.find((t) => t.dataset.t === id);
  }

  /** A screen reader hears each new text once. */
  function tell(): void {
    const text = shown();
    status.replaceChildren(...(text ? [...text.childNodes].map((n) => n.cloneNode(true)) : []));
    clearTimeout(sayTimer);
    sayTimer = setTimeout(() => status.replaceChildren(), SAID);
  }

  /** Does something with the story, and shows and tells it when that was a step. */
  function act(change: () => void): void {
    const { step, lamp: lit } = story;
    change();
    if (story.step === step && story.lamp === lit) return;
    ticks = 0;
    if (still && story.step !== step)
      canvas.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 200 });
    sync();
    label();
    tell();
    if (still) paint();
    wake();
    onStep(story.step, story.lamp);
  }

  function begin(): void {
    if (over) return;
    if (!isReady) asked = true;
    else if (story.step === 0) act(() => story.go(1));
  }
  function next(): void {
    if (over) return;
    if (story.step === 0) begin();
    else if (story.step === 3) leave("start");
    else act(() => story.next());
  }
  function back(): boolean {
    if (over) return false;
    let went = false;
    act(() => {
      went = story.back();
    });
    return went;
  }
  function leave(how: "start" | "skip"): void {
    if (over) return;
    stop();
    onLeave(how);
  }

  /** No input, no frames and no timers. The last picture stays. */
  function stop(): void {
    over = true;
    rest();
    life.abort();
    sizeWatch.disconnect();
    sightWatch.disconnect();
    clearTimeout(sayTimer);
    clearTimeout(fontTimer);
  }

  /* ---------- The start ---------- */

  root.toggleAttribute("data-dark", dark);
  root.toggleAttribute("data-rm", still);
  root.removeAttribute("data-draw");
  if (o.start === "draw") {
    void root.offsetWidth; // the drawing begins again when it ran before
    root.setAttribute("data-draw", "");
  } else story.settle();
  sync();
  label();
  status.replaceChildren();
  layout();
  paint();
  if (o.start === "drawn")
    for (const a of root.getAnimations?.({ subtree: true }) ?? [])
      if ("transitionProperty" in a) a.finish(); // the lamp is lit already

  /* ---------- Input ---------- */

  const { signal } = life;
  // The second tap of a double tap is for the button that was there, so it does nothing. From the
  // keyboard (`detail` is 0) every press counts.
  let tap = { t: -Infinity, x: 0, y: 0 };
  button.addEventListener(
    "click",
    (e) => {
      if (e.detail) {
        const again =
          e.timeStamp - tap.t < 300 && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 30;
        if (again) return;
        tap = { t: e.timeStamp, x: e.clientX, y: e.clientY };
      }
      next();
    },
    { signal },
  );
  for (const el of [lamp, words])
    el.addEventListener("click", () => act(() => story.ignite()), { signal });
  find(".st-skip").addEventListener("click", () => leave("skip"), { signal });

  for (const t of texts)
    t.addEventListener(
      "scroll",
      () => {
        more(t);
        // The day's copy lies on the last text and goes with it.
        if (t.dataset.t === "3" && t !== dayText) dayText.scrollTop = t.scrollTop;
      },
      { signal },
    );

  // One finger is followed. A second one ends the swipe: two fingers are none.
  let down: { id: number; x: number; y: number } | null = null;
  root.addEventListener(
    "pointerdown",
    (e) => {
      down = e.isPrimary === false ? null : { id: e.pointerId, x: e.clientX, y: e.clientY };
    },
    { signal },
  );
  root.addEventListener(
    "pointerup",
    (e) => {
      if (!down || down.id !== e.pointerId) return;
      const dx = e.clientX - down.x;
      const dy = e.clientY - down.y;
      down = null;
      if ((e.target as Element).closest("button")) return;
      if (story.step === 0 && Math.hypot(dx, dy) < 12) {
        // The button turns on under this tap, so the click of the same tap counts as its second.
        tap = { t: e.timeStamp, x: e.clientX, y: e.clientY };
        return begin();
      }
      if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
      if (dx < 0) next();
      else back();
    },
    { signal },
  );
  root.addEventListener(
    "pointercancel",
    () => {
      down = null;
    },
    { signal },
  );
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey || root.closest("[inert]")) return;
      // A held key does one step. Enter would press the button again with each repeat.
      if (e.repeat) {
        if (e.key === "Enter") e.preventDefault();
        return;
      }
      if (e.key === "ArrowRight") next();
      if (e.key === "ArrowLeft") back();
      // Up and Down scroll a text that is larger than its place, wherever the focus is.
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const text = shown();
        if (!text || text.scrollHeight <= text.clientHeight + 1) return;
        e.preventDefault();
        text.scrollTop += e.key === "ArrowDown" ? 40 : -40;
      }
    },
    { signal },
  );
  document.addEventListener(
    "visibilitychange",
    () => {
      rest();
      wake();
    },
    { signal },
  );
  const sizeWatch = new ResizeObserver(() => {
    if (root.clientWidth === view.W && root.clientHeight === view.H) return;
    layout();
    paint();
    wake();
  });
  const sightWatch = new IntersectionObserver((entries) => {
    seen = entries.at(-1)!.isIntersecting;
    if (seen) wake();
    else rest();
  });
  sizeWatch.observe(root);
  sightWatch.observe(root);
  wake();

  const ready = new Promise<void>((resolve, reject) => {
    const start = () => {
      if (over || isReady) return;
      clearTimeout(fontTimer);
      // The texts have their real size now, so everything is measured once more.
      layout();
      paint();
      isReady = true;
      resolve();
      if (asked) begin();
    };
    const attempt = () => {
      try {
        start();
      } catch (e) {
        reject(e);
      }
    };
    fontTimer = setTimeout(attempt, FONT_WAIT);
    void Promise.allSettled(FONTS.map((f) => document.fonts?.load(f))).then(attempt);
  });

  return {
    ready,
    begin,
    next,
    back,
    skip: () => leave("skip"),
    set(v) {
      if (over) return;
      const was = { dark, still, textScale, textZoom };
      ({ dark, still, textScale, textZoom } = { ...was, ...v });
      Object.assign(view, { dark, still });
      story.still = still;
      root.toggleAttribute("data-dark", dark);
      root.toggleAttribute("data-rm", still);
      if (still && !was.still) {
        story.settle();
        sync();
      }
      if (textScale !== was.textScale || textZoom !== was.textZoom) layout();
      else if (dark !== was.dark) paintDay();
      paint();
      wake();
    },
    destroy() {
      stop();
      for (const a of root.getAnimations?.({ subtree: true }) ?? []) a.cancel();
      painter.destroy();
      scene = null;
      sentence = [];
    },
  };
}
