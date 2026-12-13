/**
 * The server's Your devices page (deploy/devices) against a fake API in the test: the page's
 * files are served as they are, every /api call is answered here. The fake can answer 502 like
 * nginx in front of an API that is down, or fail the request as a lost connection does.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { type Page, type Route, expect, test } from "@playwright/test";

const ORIGIN = "http://devices.test";
const ROOT = fileURLToPath(new URL("../../../deploy/devices/", import.meta.url));
const QR = createRequire(import.meta.url).resolve("qrcode-generator");
const TYPES: Record<string, string> = {
  html: "text/html",
  js: "text/javascript",
  css: "text/css",
  svg: "image/svg+xml",
};

interface Api {
  /** "up", "down" (502 from the proxy) or "offline" (the request fails). */
  state: "up" | "down" | "offline";
  authEnabled: boolean;
  signedIn: boolean;
  tokens: { id: string; label: string; createdAt: number; lastUsedAt: number | null }[];
  archives: { name: string; at: string; bytes: number }[];
}

async function devicesPage(page: Page, over: Partial<Api> = {}): Promise<Api> {
  const api: Api = {
    state: "up",
    authEnabled: true,
    signedIn: true,
    tokens: [{ id: "t1", label: "Computer A", createdAt: Date.now(), lastUsedAt: Date.now() }],
    archives: [{ name: "vuurtoren-replaced-1", at: "2026-12-13T10:00:00Z", bytes: 4096 }],
    ...over,
  };
  await page.route(`${ORIGIN}/**`, async (route: Route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    if (!url.pathname.startsWith("/api/")) {
      const file = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
      const path = file === "qrcode.js" ? QR : `${ROOT}${file}`;
      return route.fulfill({
        contentType: TYPES[file.split(".").pop()!] ?? "text/plain",
        body: readFileSync(path),
      });
    }
    if (api.state === "offline") return route.abort("internetdisconnected");
    if (api.state === "down") {
      return route.fulfill({
        status: 502,
        contentType: "text/html",
        body: "<html><body><h1>502 Bad Gateway</h1></body></html>",
      });
    }
    const ok = (body: object) => route.fulfill({ json: { ok: true, ...body } });
    if (url.pathname === "/api/auth/login") {
      api.signedIn = true;
      return ok({});
    }
    if (api.authEnabled && !api.signedIn) {
      return route.fulfill({ status: 401, json: { ok: false, error: "Sign-in required." } });
    }
    switch (`${method} ${url.pathname}`) {
      case "GET /api/auth/me":
        return ok({ authEnabled: api.authEnabled, user: api.authEnabled ? "anna" : null });
      case "GET /api/auth/sync-tokens":
        return ok({ tokens: api.tokens });
      case "GET /api/sync/archived":
        return ok({ archives: api.archives });
      case "DELETE /api/sync/archived":
        api.archives = api.archives.filter((a) => a.name !== url.searchParams.get("name"));
        return ok({});
      case "POST /api/sync/start-new":
        api.tokens = [];
        return ok({ moved: "vuurtoren-replaced-2", loggedOut: api.authEnabled ? 1 : null });
      case "POST /api/sync/pair-code":
        return ok({ code: "ABCDE-FGHJK", expiresAt: Date.now() + 600_000 });
    }
    return route.fulfill({ status: 404, json: { ok: false, error: "Not found." } });
  });
  return api;
}

test.describe("the server's Your devices page", () => {
  test("loaded while the API is down, it says so and works after a reload", async ({ page }) => {
    const api = await devicesPage(page, { state: "down" });
    await page.goto(ORIGIN);
    const error = page.getByRole("alert");
    await expect(error).toHaveText("The server did not answer. Reload this page in a minute.");
    await expect(page.getByRole("heading", { name: "Your devices" })).toBeHidden();

    api.state = "up";
    await page.reload();
    await expect(page.getByText("Computer A")).toBeVisible();
    await expect(page.locator("#error")).toBeHidden();
  });

  test("an action that cannot reach the server says so in plain words", async ({ page }) => {
    const api = await devicesPage(page);
    await page.goto(ORIGIN);
    await expect(page.getByText("Computer A")).toBeVisible();
    api.state = "offline";
    await page.getByRole("button", { name: "Show the QR code" }).click();
    await expect(page.locator("#error")).toHaveText(
      "The server did not answer. Try again in a minute.",
    );
  });

  test("Start new sync is a disclosure with a marker, and Delete says what it did", async ({
    page,
  }) => {
    await devicesPage(page);
    await page.goto(ORIGIN);
    const summary = page.locator("#start-new summary");
    const marker = await summary.evaluate((el) => getComputedStyle(el, "::before").content);
    expect(marker).not.toBe("none");
    await summary.click();
    await page.getByRole("button", { name: "Delete" }).click();
    await page.locator("#confirm-ok").click();
    await expect(page.locator("#start-new-result")).toHaveText(
      "The earlier sync data was deleted.",
    );
    await expect(page.getByText("No earlier sync data.")).toBeVisible();
  });

  test("with sign-in off, the dialog says no device is logged out", async ({ page }) => {
    await devicesPage(page, { authEnabled: false, signedIn: false });
    await page.goto(ORIGIN);
    await expect(page.getByText("Computer A")).toBeVisible();
    // Signing out means nothing here.
    await expect(page.getByRole("button", { name: "Sign out" })).toBeHidden();
    await page.locator("#start-new summary").click();
    await page.locator("#start-new-button").click();
    const dialog = page.getByRole("dialog");
    // Pavlo's text stays as it is; one line is added under it.
    await expect(dialog).toContainText("All your devices will be logged out");
    await expect(dialog.locator("#confirm-more")).toHaveText(
      "Sign-in is off on this server, so no device is logged out. To sync again, stop syncing on each device and set it up again.",
    );
  });

  test("with sign-in on, the dialog adds nothing", async ({ page }) => {
    await devicesPage(page);
    await page.goto(ORIGIN);
    await page.locator("#start-new summary").click();
    await page.locator("#start-new-button").click();
    await expect(page.locator("#confirm-more")).toBeHidden();
  });
});
