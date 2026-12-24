/**
 * The story of the first start as a screen. React draws the page once and the engine (stage.ts)
 * plays on it from then on. When it is over, the questions take its place, or the page of
 * Settings it was opened from.
 *
 * On a first start it stands under the loading screen, with the same picture, until it is ready.
 * Then the loading screen goes in one frame. Whatever goes wrong here leads to the questions.
 */
import { useQuery } from "@tanstack/react-query";
import { useRouter, useSearch } from "@tanstack/react-router";
import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type Ref,
} from "react";
import { useMotion } from "@app/ui";
import { bootAge, bootDrawn, bootLit, takeOver } from "../../bootSplash.js";
import { useServices } from "../../services/context.js";
import { useAppInfo } from "../../shell/AppInfo.js";
import { useBackClose } from "../../shell/backStack.js";
import { backTransition, forwardTransition, previousHref } from "../../shell/viewTransition.js";
import { coverBars, useDark } from "../../theme.js";
import { ROUTE, SHIP, TOWER_DAY, TOWER_NIGHT } from "./art.js";
import { canDraw } from "./canDraw.js";
import { markIntroSeen } from "./due.js";
import { createStage, type Stage } from "./stage.js";
import type { Step } from "./story.js";
import { INTRO_BUTTONS, INTRO_NAME, INTRO_SENTENCE, INTRO_TEXTS, INTRO_WORDS } from "./texts.js";

/** The page's letter size when nothing has changed it (`html` in styles.css of @app/ui). */
const PAGE_PX = 14.5;
/** The story begins this long after the first frame of the drawing. */
const LOGO_MS = 2400;
/** Where the drawing was not shown just before, the finished logo stands this long. */
const LOGO_AGAIN_MS = 600;
/** A second tap this soon after the first belongs to it (as in stage.ts). */
const DOUBLE_TAP_MS = 300;

const drawn = (html: string) => ({ dangerouslySetInnerHTML: { __html: html } });

/** The page. It takes nothing that changes, so what the engine writes on it stays. */
const Page = memo(function Page({ ref }: { ref: Ref<HTMLDivElement> }) {
  return (
    <div
      ref={ref}
      className="intro"
      role="region"
      aria-label="First start"
      tabIndex={-1}
      data-scene="0"
      data-tone="day"
    >
      <canvas aria-hidden="true" />
      <div className="st-map" aria-hidden="true" {...drawn(ROUTE)} />
      <div
        className="st-tower"
        aria-hidden="true"
        data-off="mist ivy moss rust glass light"
        {...drawn(TOWER_DAY + TOWER_NIGHT)}
      />
      <div className="st-boat" aria-hidden="true" {...drawn(SHIP)} />
      <div className="st-glow" aria-hidden="true">
        <div className="st-halo" />
        <div className="st-flare" />
      </div>
      <h1 className="st-name" aria-label={`${INTRO_NAME.nl}, ${INTRO_NAME.en}`}>
        <b lang="nl">{INTRO_NAME.nl}</b>
        <i>{INTRO_NAME.en}</i>
      </h1>
      <p className="st-words" lang="nl" aria-hidden="true">
        {INTRO_WORDS.map(([nl, en], i) => (
          <Fragment key={nl}>
            {i > 0 && " "}
            <span>
              {nl}
              {en && <i lang="en">{en}</i>}
            </span>
          </Fragment>
        ))}
      </p>
      <p className="st-txt" data-t="1">
        {INTRO_TEXTS[1]}
      </p>
      <p className="st-txt" data-t="2">
        {INTRO_TEXTS[2]}
      </p>
      <p className="st-txt" data-t="2b">
        {INTRO_TEXTS["2b"]}{" "}
        <span className="sr">
          <span lang="nl">{INTRO_SENTENCE.nl}</span> {INTRO_SENTENCE.en}
        </span>
      </p>
      <p className="st-txt" data-t="3">
        {INTRO_TEXTS[3]}
      </p>
      <p className="st-txt st-day" data-t="3" aria-hidden="true">
        {INTRO_TEXTS[3]}
      </p>
      <button className="st-lamp" type="button" tabIndex={-1} aria-hidden="true" />
      <button className="st-btn" type="button">
        <span data-l="next" data-on="">
          {INTRO_BUTTONS.next}
        </span>
        <span data-l="lamp">{INTRO_BUTTONS.lamp}</span>
        <span data-l="start">{INTRO_BUTTONS.start}</span>
      </button>
      <div className="st-top">
        <b />
        <b />
        <b />
        <button className="st-skip" type="button" aria-label={INTRO_BUTTONS.skipName}>
          {INTRO_BUTTONS.skip}
        </button>
      </div>
      <i className="st-probe" hidden />
      <i className="st-line" aria-hidden="true">
        0
      </i>
      <div className="st-say" role="status" />
    </div>
  );
});

/** How much larger the page's letters are than usual, and Android's own: a line of 100 px is
 * higher with those. */
function letters(root: HTMLElement): { textScale: number; textZoom: number } {
  const size = parseFloat(getComputedStyle(document.documentElement).fontSize);
  const line = root.querySelector<HTMLElement>(".st-line")!.offsetHeight;
  return { textScale: size / PAGE_PX || 1, textZoom: line / 100 || 1 };
}

/** The next page can have a button where Start or Skip was, and a double tap would press it. */
function ignoreSecondTap(): void {
  const stop = (e: MouseEvent) => {
    if (!e.detail) return; // from the keyboard
    e.preventDefault();
    e.stopPropagation();
  };
  window.addEventListener("click", stop, true);
  setTimeout(() => window.removeEventListener("click", stop, true), DOUBLE_TAP_MS);
}

export function Intro() {
  const router = useRouter();
  const services = useServices();
  const { demo } = useAppInfo();
  const fromSettings = useSearch({ from: "/intro" }).from === "settings";
  const dark = useDark();
  const still = !useMotion();
  const root = useRef<HTMLDivElement>(null);
  const stage = useRef<Stage | null>(null);
  const left = useRef(false);
  /** Back has a step to go to. */
  const [further, setFurther] = useState(false);

  const leave = useCallback(() => {
    if (left.current) return;
    left.current = true;
    ignoreSecondTap();
    if (!fromSettings) {
      const viewTransition = forwardTransition();
      const gone = router.navigate({ to: "/welcome", replace: true, viewTransition });
      // The loading screen still stands when the intro never took over from it.
      void gone.finally(takeOver);
    } else if (/^\/settings(\?|$)/.test(previousHref(router.history) ?? "")) router.history.back();
    else void router.navigate({ to: "/settings", replace: true, viewTransition: backTransition() });
  }, [router, fromSettings]);
  const stepped = useEffectEvent((step: Step) => {
    setFurther(step > 1);
    // The questions come next, so they are there when the story ends.
    if (step === 1 && !fromSettings) void router.preloadRoute({ to: "/welcome" });
  });
  /** Start, Skip or a pairing link: this device doesn't show it by itself again. */
  const seen = useEffectEvent(() => {
    if (!fromSettings && !demo) markIntroSeen();
  });
  const create = useEffectEvent((page: HTMLElement) => {
    let step: Step = 0;
    let high = false;
    const bars = () => coverBars(step === 1 || step === 2 || (step === 3 && !high) ? true : null);
    return createStage(page, {
      dark,
      still,
      ...letters(page),
      start: fromSettings ? "draw" : "drawn",
      onStep(to) {
        step = to;
        bars();
        stepped(to);
      },
      onHigh(to) {
        high = to;
        bars();
      },
      onLeave() {
        seen();
        leave();
      },
    });
  });

  // Root's useConnectLinks puts a link here that arrives during the first start.
  const link = useQuery({
    queryKey: ["sync", "pending-link"],
    queryFn: () => services.pendingConnectLink(),
    enabled: false,
  });
  const invited = !!link.data && !fromSettings && !demo;
  useEffect(() => {
    if (!invited) return;
    seen();
    leave();
  }, [invited, leave]);

  const failed = useCallback(
    (e: unknown) => {
      console.warn("The intro can't be drawn:", e);
      leave();
    },
    [leave],
  );

  // Before the first paint, because the engine puts everything in its place.
  useLayoutEffect(() => {
    if (!canDraw()) return leave();
    const page = root.current!;
    let made: Stage;
    try {
      made = create(page);
    } catch (e) {
      return failed(e);
    }
    stage.current = made;
    let begin: ReturnType<typeof setTimeout>;
    let frame = 0;
    let gone = false;
    const show = (logo: number) => {
      page.inert = false;
      page.focus({ preventScroll: true });
      begin = setTimeout(() => made.begin(), logo);
    };
    // The page is inert until it takes over, so a failure before that must lead on.
    made.ready.catch((e: unknown) => !gone && failed(e));
    const loading = !fromSettings && !!document.getElementById("boot");
    if (loading) {
      // It lets taps through, and there is nothing to tap yet.
      page.inert = true;
      void Promise.all([made.ready, bootDrawn()])
        .then(bootLit)
        .then(() => {
          if (gone) return;
          frame = requestAnimationFrame(() => {
            try {
              made.set({}); // draws a frame
            } catch (e) {
              return failed(e);
            }
            takeOver();
            const age = bootAge();
            show(age === Infinity ? LOGO_AGAIN_MS : Math.max(0, LOGO_MS - age));
          });
        })
        .catch(failed);
    } else show(fromSettings ? LOGO_MS : LOGO_AGAIN_MS);
    const measure = () => made.set(letters(page));
    window.addEventListener("resize", measure);
    return () => {
      gone = true;
      cancelAnimationFrame(frame);
      clearTimeout(begin);
      window.removeEventListener("resize", measure);
      made.destroy();
      stage.current = null;
      coverBars(null);
    };
  }, [leave, failed, fromSettings]);
  useEffect(() => {
    try {
      stage.current?.set({ dark, still });
    } catch (e) {
      failed(e);
    }
  }, [dark, still, failed]);

  // The page after it is there now, and its heading gets the focus.
  useEffect(() => {
    const page = root.current!;
    return () => {
      if (page.isConnected) return; // strict mode mounts twice
      // On a phone a section of Settings hides the page's title.
      const heading = [...document.querySelectorAll<HTMLElement>("main :is(h1, h2)")].find(
        (h) => h.checkVisibility?.() ?? true,
      );
      if (!heading) return;
      if (!heading.hasAttribute("tabindex")) heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    };
  }, []);

  useBackClose(further || fromSettings, () => {
    if (!stage.current?.back() && fromSettings) leave();
  });

  return <Page ref={root} />;
}
