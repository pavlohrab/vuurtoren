/**
 * The server's page (deploy/devices) against a fake API in the test: the page's
 * files are served as they are, every /api call is answered here. The fake can answer 502 like
 * nginx in front of an API that is down, or fail the request as a lost connection does.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { type Page, type Route, expect, test } from "@playwright/test";

import { connectLink } from "../src/sync/connect.js";
import { qrPath } from "../src/screens/settings/QrCode.js";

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

test.describe("the server's page", () => {
  test("the server QR and copied HTTPS link carry the same pairing fragment", async ({ page }) => {
    await devicesPage(page);
    await page.goto(ORIGIN);
    await page.getByRole("button", { name: "Show the QR code" }).click();
    const expected = connectLink(ORIGIN, "ABCDE-FGHJK");
    await expect(page.locator("#code-link")).toHaveValue(expected);
    await expect(page.locator("#qr svg path")).toHaveAttribute("d", qrPath(expected).d);
  });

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

  test("at 390 with several devices, an action error is in view", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const tokens = Array.from({ length: 8 }, (_, i) => ({
      id: `t${i}`,
      label: `Device ${i + 1}`,
      createdAt: Date.now(),
      lastUsedAt: Date.now(),
    }));
    const api = await devicesPage(page, { tokens });
    await page.goto(ORIGIN);
    await expect(page.getByText("Device 8")).toBeAttached();
    api.state = "offline";
    const error = page.locator("#error");
    // An action at the top of the page.
    await page.getByRole("button", { name: "Show the QR code" }).click();
    await expect(error).toHaveText("The server did not answer. Try again in a minute.");
    await expect(error).toBeInViewport();
    // And one far down the page: the line comes into view.
    api.state = "up";
    await page.getByRole("button", { name: "Remove" }).last().click();
    await expect(page.locator("#confirm-title")).toHaveText("Remove “Device 8”?");
    api.state = "offline";
    await page.locator("#confirm-ok").click();
    await expect(error).toHaveText("The server did not answer. Try again in a minute.");
    await expect(error).toBeInViewport();
  });

  test("Start new sync is a disclosure with a marker, and Delete says what it did", async ({
    page,
  }) => {
    await devicesPage(page);
    await page.goto(ORIGIN);
    const summary = page.locator("#start-new summary");
    const marker = (prop: "content" | "transform") =>
      summary.evaluate((el, p) => getComputedStyle(el, "::before")[p], prop);
    expect(await marker("content")).not.toBe("none");
    const closed = await marker("transform");
    await summary.click();
    // It turns from pointing right to pointing down.
    await expect.poll(() => marker("transform")).not.toBe(closed);
    await expect(
      page.getByText(
        "Start new sync moves the sync data on this server aside and logs out every device. The data can be recovered.",
      ),
    ).toBeVisible();
    await expect(
      page.getByText(
        "On Android, scan the QR code with your camera, Google Lens or Vuurtoren. If you land on Google Play, install or update Vuurtoren, then scan again. In the app, go to Settings → Your devices → Scan the code. On a computer or iPhone, copy the link and paste it under Connect with a pairing code.",
      ),
    ).toBeVisible();
    await page.getByRole("button", { name: "Delete" }).click();
    await page.locator("#confirm-ok").click();
    await expect(page.locator("#start-new-result")).toHaveText(
      "The earlier sync data was deleted.",
    );
    await expect(page.getByText("Sync data that was moved aside is listed here.")).toBeVisible();
  });

  test("Delete names the earlier sync data by its date, when it has one", async ({ page }) => {
    const archives = [
      { name: "vuurtoren-replaced-2", at: "2026-12-13T10:00:00Z", bytes: 4096 },
      { name: "vuurtoren-replaced-1", at: "", bytes: 4096 },
    ];
    await devicesPage(page, { archives });
    await page.goto(ORIGIN);
    await page.locator("#start-new summary").click();
    const title = page.locator("#confirm-title");
    const rows = page.locator("#archives li");
    const date = await rows.first().locator("strong").textContent();
    expect(date).toMatch(/2026/);
    await rows.first().getByRole("button", { name: "Delete" }).click();
    await expect(title).toHaveText(`Delete the earlier sync data from ${date}?`);
    await page.locator("#confirm button[value=cancel]").click();
    await rows.last().getByRole("button", { name: "Delete" }).click();
    await expect(title).toHaveText("Delete this earlier sync data?");
  });

  test("with sign-in on, the dialogs say every device is logged out", async ({ page }) => {
    await devicesPage(page);
    await page.goto(ORIGIN);
    await page.locator("#start-new summary").click();
    await page.locator("#start-new-button").click();
    await expect(page.locator("#confirm-title")).toHaveText(
      "Are you sure? All your devices will be logged out from the server, so you will need to reconnect them.",
    );
    await expect(page.locator("#confirm-note")).toHaveText(
      "Data will be backed up, you will need to delete it manually.",
    );
  });

  test("with sign-in off, the dialogs say to set up sync again", async ({ page }) => {
    await devicesPage(page, { authEnabled: false, signedIn: false });
    await page.goto(ORIGIN);
    await expect(page.getByRole("heading", { name: "Your devices" })).toBeVisible();
    // Signing out means nothing here.
    await expect(page.getByRole("button", { name: "Sign out" })).toBeHidden();
    await page.locator("#start-new summary").click();
    await page.locator("#start-new-button").click();
    await expect(page.locator("#confirm-title")).toHaveText(
      "Are you sure? The sync data on this server will be moved aside, so you will need to set up sync again on every device.",
    );
    await expect(page.locator("#confirm-note")).toHaveText(
      "Data will be backed up, you will need to delete it manually.",
    );
    await page.locator("#confirm button[value=cancel]").click();
    await page.getByRole("button", { name: "Put back" }).click();
    await expect(page.locator("#confirm-title")).toHaveText(
      "Put this earlier sync data back? Any device that syncs different data must set up sync again, with the passphrase of this earlier data.",
    );
    await expect(page.locator("#confirm-note")).toHaveText(
      "The current sync data will be moved aside first.",
    );
  });

  test("with sign-in off the page shows no device list", async ({ page }) => {
    // With sign-in off the tokens live in memory and their last use is never noted, so a list
    // would say only when a device was added, and be empty after a restart, while devices sync.
    const api = await devicesPage(page);
    await page.goto(ORIGIN);
    const devices = page.getByRole("heading", { name: "Devices", exact: true });
    await expect(devices).toBeVisible();
    await expect(page.getByRole("button", { name: "Remove" })).toHaveCount(1);
    api.authEnabled = false;
    await page.reload();
    await expect(page.getByRole("heading", { name: "Your devices" })).toBeVisible();
    await expect(devices).toBeHidden();
    await expect(page.getByText("Computer A")).toBeHidden();
    await expect(page.getByText("Press Show the QR code above to connect a device.")).toBeHidden();
  });
});

test("the web fallback leads to installing without forwarding the pairing details", async ({
  page,
}) => {
  // Only Android's part of the page leads to Google Play.
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (Linux; Android 16)" }),
  );
  const asked: string[] = [];
  const types = { css: "text/css", js: "text/javascript", html: "text/html" };
  // Every request to the website is answered from the files of `site/`.
  await page.route("https://vuurtoren.app/**", (route) => {
    const req = route.request();
    asked.push(`${req.url()} ${req.headers()["referer"] ?? ""} ${req.postData() ?? ""}`);
    const path = new URL(req.url()).pathname.replace(/^\/connect$/, "/connect.html");
    const type = types[path.split(".").at(-1) as keyof typeof types];
    if (!type) return route.fulfill({ status: 404 });
    const body = readFileSync(new URL(`../../../site${path}`, import.meta.url));
    return route.fulfill({ contentType: type, body });
  });
  await page.goto(
    "https://vuurtoren.app/connect#server=https%3A%2F%2Fhome.example.org&code=ABCDE-FGHJK",
  );
  await page
    .locator("#connect .v-co-p")
    .getByRole("link", { name: /Google Play/ })
    .click();
  await expect(page).toHaveURL("https://vuurtoren.app/beta.html#play-h");
  expect(await page.evaluate(() => document.referrer)).toBe("");
  expect(asked.length).toBeGreaterThan(1);
  for (const a of asked) expect(a).not.toMatch(/ABCDE|home\.example/);
});
