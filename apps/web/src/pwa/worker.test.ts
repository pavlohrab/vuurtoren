// @vitest-environment node
/** The service worker (sw/sw.js) when a page is asked for without a network. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const source = readFileSync(resolve(import.meta.dirname, "../../sw/sw.js"), "utf8")
  .replace('"__VUURTOREN_SW_VERSION__"', '"test"')
  .replace("__VUURTOREN_SW_PRECACHE__", "[]");

/** As the cache holds it when the server redirected the address: the host drops `.html`. */
const redirected = (body: string) =>
  Object.defineProperty(new Response(body, { headers: { "x-kept": "yes" } }), "redirected", {
    value: true,
  });

/** The worker's answer to a page asked for without a network. */
function answer(path: string): Promise<Response> {
  const stored: Record<string, Response> = {
    "/index.html": redirected("app"),
    "/offline.html": redirected("offline"),
  };
  let fetched!: (event: unknown) => void;
  const self = {
    location: { origin: "https://app.test" },
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      if (type === "fetch") fetched = listener;
    },
  };
  const caches = {
    open: () => Promise.resolve({ match: (url: string) => Promise.resolve(stored[url]) }),
  };
  const fetch = () => Promise.reject(new TypeError("no network"));
  // The script as the browser runs it, with a scope of its own.
  new Function("self", "caches", "fetch", source)(self, caches, fetch);
  let response!: Promise<Response>;
  fetched({
    request: { method: "GET", mode: "navigate", url: `https://app.test${path}` },
    respondWith: (r: Promise<Response>) => (response = r),
  });
  return response;
}

describe("a page without a network", () => {
  // A browser refuses a redirected answer for opening a page.
  for (const [path, body] of [
    ["/library", "app"],
    ["/offline.html", "offline"],
    // Where the host sends the line above.
    ["/offline", "offline"],
  ] as const)
    it(`${path} gets an answer the browser accepts`, async () => {
      const response = await answer(path);
      expect(response.redirected).toBe(false);
      expect(response.headers.get("x-kept")).toBe("yes");
      expect(await response.text()).toBe(body);
    });
});
