/**
 * The loading screen (index.html, public/boot.js, src/start.ts, src/bootSplash.ts), as a person's
 * browser shows it: the tests' browser gets the app at once, so `asPerson` hides that it is one.
 */
import { type Page, expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { passIntro } from "./onboarding.js";

interface Place {
  left: number;
  top: number;
  width: number;
  height: number;
}
interface Places {
  lamp: { x: number; y: number };
  foot: { left: number; right: number; y: number };
  vuurtoren: Place;
  lighthouse: Place;
}
/** Measured on the mock's page, its step 0, at the same sizes. */
const PLACES = JSON.parse(
  readFileSync(new URL("./boot-places.json", import.meta.url), "utf8"),
) as Record<string, Places>;

/** When each script of the build ran, in ms since the page began. */
type Ran = Record<string, number>;
type BootWindow = Window & { __vuurtorenBootAt?: number; ran: Ran };

const asPerson = (page: Page) =>
  page.addInitScript(() =>
    Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false }),
  );

const seenBefore = (page: Page) =>
  page.addInitScript(() => localStorage.setItem("vuurtoren-boot-seen", "1"));

/** Every script of the build writes down when it runs. */
async function noteRuns(page: Page): Promise<void> {
  await page.addInitScript(() => Object.assign(window, { ran: {} }));
  await page.route("**/assets/*.js", async (route) => {
    const res = await route.fetch();
    const name = new URL(route.request().url()).pathname;
    const note = `globalThis.ran && (globalThis.ran[${JSON.stringify(name)}] = performance.now());`;
    await route.fulfill({ response: res, body: note + (await res.text()) });
  });
}

/** The paths of the pages that the browser asks for, in order. */
function documents(page: Page): string[] {
  const paths: string[] = [];
  page.on("request", (request) => {
    if (request.isNavigationRequest()) paths.push(new URL(request.url()).pathname);
  });
  return paths;
}

// Files that still come when a test ends are nobody's concern.
test.afterEach(({ page }) => page.unrouteAll({ behavior: "ignoreErrors" }));

/** The app is on screen: the demo's Today. */
const appOpens = (page: Page) =>
  expect(page.getByRole("heading", { level: 1, name: "Today" })).toBeVisible();

/** The names of the animations that run or wait in the loading screen. */
const animations = (page: Page) =>
  page.evaluate(() =>
    document
      .getElementById("boot")!
      .getAnimations({ subtree: true })
      .filter((a) => a.playState !== "finished")
      .map((a) => (a as CSSAnimation).animationName)
      // The light of a long start goes on until the app is there.
      .filter((name) => name !== "boot-wait"),
  );

/** The app does not come, so the loading screen stays as it is. */
const holdApp = (page: Page) => page.route("**/assets/*.js", () => undefined);

test("the app's code runs only when the lines are drawn", async ({ page }) => {
  await asPerson(page);
  await noteRuns(page);
  await page.goto("/?demo");
  await appOpens(page);
  const { at, ran, asked, start } = await page.evaluate(() => {
    const w = window as unknown as BootWindow;
    const links = [...document.querySelectorAll<HTMLLinkElement>("link[data-app]")];
    const entries = performance.getEntriesByType("resource");
    return {
      at: w.__vuurtorenBootAt!,
      ran: w.ran,
      asked: links.map((l) => entries.find((e) => e.name === l.href)?.startTime ?? Infinity),
      start: new URL(document.querySelector<HTMLScriptElement>("script[type=module]")!.src)
        .pathname,
    };
  });
  const late = Object.entries(ran).filter(([name]) => name !== start);
  expect(late.filter(([, t]) => t < at + 1550)).toEqual([]);
  expect(late.length).toBeGreaterThan(10);
  // All of it came over the network while the lines were drawn.
  expect(asked.length).toBeGreaterThan(2);
  for (const t of asked) expect(t).toBeLessThan(at + 1550);
});

test("a first start draws, stands, and goes", async ({ page }) => {
  await asPerson(page);
  await page.goto("/?demo");
  await expect.poll(() => animations(page)).toContain("boot-line");
  await expect(page.locator("#boot")).toHaveCount(0);
  await appOpens(page);
  expect(await page.evaluate(() => localStorage.getItem("vuurtoren-boot-seen"))).toBe("1");
});

test("a later start loads the app at once and shows the finished picture", async ({ page }) => {
  await asPerson(page);
  await seenBefore(page);
  await holdApp(page);
  await page.goto("/?demo", { waitUntil: "commit" });
  await expect(page.locator("#boot .lh-rock")).toBeAttached();
  expect((await animations(page)).filter((name) => name !== "boot-in")).toEqual([]);
  await expect.poll(() => animations(page)).toEqual([]);
  const picture = await page.evaluate(() => {
    const of = (s: string) => getComputedStyle(document.querySelector(`#boot ${s}`)!);
    return {
      fire: of(".lh-fire").fill,
      core: of(".lh-core").opacity,
      beam: of(".boot-beam").opacity,
      glow: of(".boot-glow").opacity,
      name: of(".boot-name i").opacity,
    };
  });
  expect(picture).toEqual({
    fire: "rgb(240, 168, 72)",
    core: "1",
    beam: "0.8",
    glow: "0.5",
    name: "1",
  });
});

test("a later start: the app's code does not wait", async ({ page }) => {
  await asPerson(page);
  await seenBefore(page);
  await noteRuns(page);
  // The first frame comes late, and the code does not wait for it.
  await page.addInitScript(() => {
    window.requestAnimationFrame = () => 0;
  });
  await page.goto("/?demo");
  await expect(page.locator("#root > *").first()).toBeAttached();
  const { at, main } = await page.evaluate(() => {
    const w = window as unknown as BootWindow;
    const app = document.querySelector<HTMLLinkElement>('link[data-app="main"]')!;
    return { at: w.__vuurtorenBootAt ?? Infinity, main: w.ran[new URL(app.href).pathname]! };
  });
  expect(main).toBeLessThan(at + 1550);
  expect(await page.evaluate(() => document.documentElement.className)).toContain("boot-seen");
});

// Whoever waits for the page (a test, the service worker's registration) finds a running app.
for (const [who, prepare] of [
  ["a later start", (page: Page) => asPerson(page).then(() => seenBefore(page))],
  ["a test browser", async () => undefined],
  [
    "reduced motion",
    (page: Page) => asPerson(page).then(() => page.emulateMedia({ reducedMotion: "reduce" })),
  ],
] as const)
  test(`${who}: the app's code has run when the page has loaded`, async ({ page }) => {
    await prepare(page);
    await noteRuns(page);
    await page.addInitScript(() =>
      addEventListener("load", () => {
        const app = document.querySelector<HTMLLinkElement>('link[data-app="main"]')!;
        const { ran } = window as unknown as BootWindow;
        const styled = [...document.styleSheets].some((sheet) => sheet.href);
        Object.assign(window, { atLoad: { ran: !!ran[new URL(app.href).pathname], styled } });
      }),
    );
    await page.goto("/?demo");
    expect(await page.evaluate(() => (window as unknown as { atLoad: object }).atLoad)).toEqual({
      ran: true,
      styled: true,
    });
  });

// The screens' own styles come after the app's and win over them, however the app was loaded.
for (const [who, prepare] of [
  ["a first start", asPerson],
  ["a later start", (page: Page) => asPerson(page).then(() => seenBefore(page))],
  ["a test browser", async () => undefined],
] as const)
  test(`${who}: the app's styles stand before those of its screens`, async ({ page }) => {
    await prepare(page);
    await page.goto("/?demo");
    await expect(page.locator("#boot")).toHaveCount(0, { timeout: 15_000 });
    const [app, ...files] = await page.evaluate(() => [
      document.querySelector<HTMLLinkElement>('link[data-app="styles"]')!.href,
      ...[...document.styleSheets].flatMap((sheet) => (sheet.href ? [sheet.href] : [])),
    ]);
    expect(files.length).toBeGreaterThan(1);
    expect(files.indexOf(app!)).toBe(0);
  });

test.describe("the picture stands where the mock has it", () => {
  for (const [size, want] of Object.entries(PLACES))
    for (const styled of [false, true])
      test(`${size}${styled ? ", with the app's own styles" : ""}`, async ({ page }) => {
        const [width, height] = size.split("x").map(Number) as [number, number];
        await page.setViewportSize({ width, height });
        await asPerson(page);
        await holdApp(page);
        await page.goto("/", { waitUntil: "commit" });
        await expect(page.locator("#boot .lh-rock")).toBeAttached();
        // The app's styles come while the picture still stands.
        if (styled)
          await page.evaluate(async () => {
            const css = document.querySelector<HTMLLinkElement>('link[as="style"]')!;
            const link = Object.assign(document.createElement("link"), {
              rel: "stylesheet",
              href: css.href,
            });
            await new Promise((done) => {
              link.onload = done;
              document.head.append(link);
            });
          });
        await expect.poll(() => animations(page)).toEqual([]);
        const got = await page.evaluate(async (): Promise<Places> => {
          await document.fonts.ready;
          const rect = (s: string) => document.querySelector(`#boot ${s}`)!.getBoundingClientRect();
          const text = (s: string): Place => {
            const range = document.createRange();
            range.selectNodeContents(document.querySelector(`#boot ${s}`)!);
            const { left, top, width, height } = range.getBoundingClientRect();
            return { left, top, width, height };
          };
          const lamp = rect(".lh-core");
          const rock = rect(".lh-rock");
          return {
            lamp: { x: lamp.left + lamp.width / 2, y: lamp.top + lamp.height / 2 },
            foot: { left: rock.left, right: rock.right, y: rock.bottom },
            vuurtoren: text(".boot-name b"),
            lighthouse: text(".boot-name i"),
          };
        });
        for (const part of Object.keys(want) as (keyof Places)[])
          for (const [side, at] of Object.entries(want[part])) {
            const mine = (got[part] as unknown as Record<string, number>)[side]!;
            expect(Math.abs(mine - at), `${part} ${side}: ${mine}, mock ${at}`).toBeLessThan(0.5);
          }
      });
});

test("reduced motion: no running animation", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await asPerson(page);
  await holdApp(page);
  await page.goto("/?demo", { waitUntil: "commit" });
  await expect(page.locator("#boot .lh-rock")).toBeAttached();
  expect(await animations(page)).toEqual([]);
  await expect(page.locator("#boot .boot-name b")).toHaveCSS("opacity", "1");
  await page.unrouteAll();
  await page.goto("/?demo");
  await appOpens(page);
  await expect(page.locator("#boot")).toHaveCount(0);
});

test("a test browser gets the app at once", async ({ page }) => {
  await noteRuns(page);
  await page.addInitScript(() => {
    window.requestAnimationFrame = () => 0;
  });
  await page.goto("/?demo");
  await expect(page.locator("#root > *").first()).toBeAttached();
  await expect(page.locator("#boot")).toHaveCount(0);
});

test.describe("the loading screen never holds the app", () => {
  /** The file of src/main.tsx. */
  const mainFile = async (page: Page) => {
    const html = await (await page.request.get("/")).text();
    return /href="([^"]+)"[^>]* data-app="main"/.exec(html)![1]!;
  };
  const startFile = async (page: Page) => {
    const html = await (await page.request.get("/")).text();
    return /<script type="module"[^>]* src="([^"]+)"/.exec(html)![1]!;
  };

  for (const [what, file] of [
    ["the app's file", mainFile],
    ["start.ts", startFile],
  ] as const) {
    test(`${what} does not load once: it comes with the second try`, async ({ page }) => {
      await asPerson(page);
      let asked = 0;
      let failing = true;
      await page.route(`**${await file(page)}`, (route) => {
        asked += 1;
        return failing ? route.abort() : route.continue();
      });
      page.on("framenavigated", () => {
        if (asked > 0) failing = false;
      });
      await page.goto("/?demo");
      await appOpens(page);
      await expect(page.locator("#boot")).toHaveCount(0);
      expect(asked).toBeGreaterThan(1);
    });

    test(`${what} does not load at all: the offline page, and Try again`, async ({ page }) => {
      await asPerson(page);
      const url = `**${await file(page)}`;
      await page.route(url, (route) => route.abort());
      await page.goto("/?demo", { waitUntil: "commit" });
      await expect(page.getByRole("heading", { name: "Vuurtoren could not start" })).toBeVisible();
      await page.unroute(url);
      await page.getByRole("link", { name: "Try again" }).click();
      // It opens the app without the demo: a new person's setup, after the intro.
      await passIntro(page);
      await expect(page.getByRole("heading", { name: "Do you use Anki?" })).toBeVisible();
      await expect(page.locator("#boot")).toHaveCount(0);
      // The next failure gets its second try again.
      expect(await page.evaluate(() => sessionStorage.getItem("vuurtoren-boot-retry"))).toBeNull();
    });
  }

  test("the app's code stops with an error", async ({ page }) => {
    await asPerson(page);
    await page.route(`**${await mainFile(page)}`, (route) =>
      route.fulfill({ contentType: "text/javascript", body: 'throw new Error("broken");' }),
    );
    await page.goto("/?demo", { waitUntil: "commit" });
    await expect(page.getByRole("link", { name: "Try again" })).toBeVisible();
  });

  test("a later start whose styles come late: the app waits for them", async ({ page }) => {
    await asPerson(page);
    await seenBefore(page);
    await noteRuns(page);
    let sent = false;
    await page.route("**/assets/main-*.css", async (route) => {
      await new Promise((done) => setTimeout(done, 1000));
      sent = true;
      await route.continue();
    });
    let early = false;
    const main = await mainFile(page);
    await page.exposeFunction("mainRan", () => (early ||= !sent));
    await page.addInitScript((name) => {
      const ran = {} as Ran;
      Object.assign(window, {
        ran: new Proxy(ran, {
          set(to, key: string, at: number) {
            if (key === name) (window as unknown as { mainRan: () => void }).mainRan();
            to[key] = at;
            return true;
          },
        }),
      });
    }, main);
    await page.goto("/?demo");
    await appOpens(page);
    expect(early).toBe(false);
    await expect(page.locator("#boot")).toHaveCount(0);
  });

  for (const [when, prepare] of [
    ["a first start", asPerson],
    ["a later start", (page: Page) => asPerson(page).then(() => seenBefore(page))],
  ] as const) {
    test(`${when} whose styles fail once: one reload, and the app opens`, async ({ page }) => {
      await prepare(page);
      const loads = documents(page);
      // Every request of the first page load fails.
      await page.route("**/assets/main-*.css", (route) =>
        loads.length > 1 ? route.continue() : route.abort(),
      );
      await page.goto("/?demo", { waitUntil: "commit" });
      await appOpens(page);
      await expect(page.locator("#boot")).toHaveCount(0);
      expect(loads).toEqual(["/", "/"]);
    });

    test(`${when} whose styles never come: the offline page`, async ({ page }) => {
      await prepare(page);
      const loads = documents(page);
      await page.route("**/assets/main-*.css", (route) => route.abort());
      await page.goto("/?demo", { waitUntil: "commit" });
      await expect(page.getByRole("heading", { name: "Vuurtoren could not start" })).toBeVisible();
      expect(loads).toEqual(["/", "/", "/offline.html"]);
    });
  }

  // Vite wraps an import() in its own step, which loads the styles. A handler chained on the
  // import ends up inside that step and never hears that the styles failed, so start.ts awaits it.
  // The one `.then` that may stand there is Vite's own, which picks what the file exports.
  test("the built start.ts has no handler chained on the app's import", async ({ page }) => {
    const code = await (await page.request.get(await startFile(page))).text();
    expect(code).toMatch(
      /await \w+\(\(\)=>import\(.\.\/main-[\w-]+\.js.\)(\.then\((\w+)=>\2\.\w+\))?,/,
    );
  });

  test("a later start whose code stops with an error", async ({ page }) => {
    await asPerson(page);
    await seenBefore(page);
    await page.route(`**${await mainFile(page)}`, (route) =>
      route.fulfill({ contentType: "text/javascript", body: 'throw new Error("broken");' }),
    );
    await page.goto("/?demo", { waitUntil: "commit" });
    await expect(page.getByRole("link", { name: "Try again" })).toBeVisible();
  });

  test("without boot.js the app opens", async ({ page }) => {
    await asPerson(page);
    await page.route("**/boot.js", (route) => route.abort());
    await page.goto("/?demo");
    await appOpens(page);
    await expect(page.locator("#boot")).toHaveCount(0);
  });

  // The drawing waits for boot.js to start it, so without boot.js there is nothing to wait for.
  test("without boot.js the app does not wait for a drawing", async ({ page }) => {
    await asPerson(page);
    await page.route("**/boot.js", (route) => route.abort());
    // The clock stands still: a start that waits for any time never ends.
    await page.addInitScript(() => {
      performance.now = () => 0;
    });
    await page.goto("/?demo");
    await expect(page.locator("#root > *").first()).toBeAttached();
  });

  test("without the beam's picture the app opens", async ({ page }) => {
    await asPerson(page);
    await page.route("**/boot-beam.webp", (route) => route.abort());
    await page.goto("/?demo");
    await appOpens(page);
    await expect(page.locator("#boot")).toHaveCount(0);
  });

  test("a storage that refuses", async ({ page }) => {
    await asPerson(page);
    await page.addInitScript(() => {
      for (const name of ["localStorage", "sessionStorage"])
        Object.defineProperty(window, name, {
          get() {
            throw new DOMException("refused", "SecurityError");
          },
        });
    });
    await page.goto("/?demo");
    await expect(page.locator("#root > *").first()).toBeAttached();
    await expect(page.locator("#boot")).toHaveCount(0);
  });

  test("a tab in the background, which gets no frames", async ({ page }) => {
    await asPerson(page);
    await page.addInitScript(() => {
      const real = window.requestAnimationFrame.bind(window);
      const waiting: FrameRequestCallback[] = [];
      window.requestAnimationFrame = (f) => waiting.push(f);
      Object.assign(window, {
        comeBack: () => {
          window.requestAnimationFrame = real;
          waiting.forEach((f) => real(f));
        },
      });
    });
    await page.goto("/?demo");
    await expect(page.locator("#root > *").first()).toBeAttached();
    await page.evaluate(() => (window as unknown as { comeBack: () => void }).comeBack());
    await expect(page.locator("#boot")).toHaveCount(0);
    await appOpens(page);
  });

  // The way to the offline page must end, whatever comes back for its address.
  test.describe("code that throws does not go round", () => {
    const breaks = (page: Page) =>
      page.addInitScript(() =>
        Object.defineProperty(document, "getElementById", {
          value() {
            throw new Error("broken");
          },
        }),
      );
    /** A loop would have loaded many more pages by then. */
    const settle = (page: Page) => page.waitForTimeout(3000);

    test("with the service worker and no network: the offline page", async ({ page, context }) => {
      await page.goto("/?demo");
      await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
      await context.setOffline(true);
      await breaks(page);
      const loads = documents(page);
      await page.goto("/", { waitUntil: "commit" });
      await settle(page);
      expect(loads).toEqual(["/", "/", "/offline.html"]);
      await expect(page.getByRole("heading", { name: "Vuurtoren could not start" })).toBeVisible();
    });

    for (const [when, prepare, want] of [
      ["as it is", async () => undefined, ["/", "/", "/offline.html"]],
      [
        "with a storage that refuses",
        (page: Page) =>
          page.addInitScript(() =>
            Object.defineProperty(window, "sessionStorage", {
              get() {
                throw new DOMException("refused", "SecurityError");
              },
            }),
          ),
        ["/", "/offline.html"],
      ],
      [
        "without boot.js",
        (page: Page) => page.route("**/boot.js", (route) => route.abort()),
        ["/", "/offline.html"],
      ],
    ] as const)
      // The tests' browser waits for no drawing, so a loop would spin at once.
      test(`the offline address answers with the app, ${when}`, async ({ page }) => {
        await breaks(page);
        await prepare(page);
        const app = await (await page.request.get("/")).text();
        await page.route("**/offline.html", (route) =>
          route.fulfill({ contentType: "text/html", body: app }),
        );
        const loads = documents(page);
        await page.goto("/", { waitUntil: "commit" });
        await settle(page);
        expect(loads).toEqual(want);
      });
  });
});
