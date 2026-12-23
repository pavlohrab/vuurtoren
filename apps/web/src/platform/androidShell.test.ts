// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const read = (path: string) =>
  readFileSync(fileURLToPath(new URL(`../../../../${path}`, import.meta.url)), "utf8");
const android = "apps/desktop/src-tauri/gen/android/app/src/main";
const manifest = read(`${android}/AndroidManifest.xml`);
const mainActivity = read(`${android}/java/app/vuurtoren/MainActivity.kt`);
const indexHtml = read("apps/web/index.html");

it("the keyboard resizes the page and the phone may turn", () => {
  expect(manifest).toMatch(/android:windowSoftInputMode="adjustResize"/);
  expect(manifest).not.toMatch(/screenOrientation/);
  expect(indexHtml).toMatch(
    /<meta\s+name="viewport"\s+content="[^"]*interactive-widget=resizes-content/,
  );
});

it("the IME inset is set to zero before the WebView's own handling", () => {
  expect(mainActivity).toMatch(
    /setInsets\(\s*WindowInsetsCompat\.Type\.ime\(\),\s*Insets\.NONE\s*\)/,
  );
});

it("the bar under the keyboard is not handed to the WebView as room to keep", () => {
  // The bottom margin already ends the page above it: env(safe-area-inset-bottom) would add it again.
  expect(mainActivity).toMatch(
    /navigationBars\(\),\s*WindowInsetsCompat\.Type\.displayCutout\(\)[\s\S]*ShellMetrics\.bottomBar\(bar\.bottom, margin\)[\s\S]*ViewCompat\.onApplyWindowInsets\(view, rest\.build\(\)\)/,
  );
});

it("a window that keeps its size still hands the keyboard to the WebView", () => {
  expect(mainActivity).toMatch(
    /if \(margin > 0\) \{?\s*rest\.setInsets\(\s*WindowInsetsCompat\.Type\.ime\(\)/,
  );
  expect(mainActivity).toMatch(/ShellMetrics\.pageInsets\([\s\S]{0,150}?margin,/);
});

it("the margin goes by the window's size, and is worked out again when that changes", () => {
  expect(mainActivity).toMatch(
    /keyboardMargin\(\s*ime\.bottom,\s*window\.decorView\.width,\s*window\.decorView\.height,/,
  );
  expect(mainActivity).toMatch(/decorView\.addOnLayoutChangeListener[\s\S]*?requestApplyInsets/);
});

it("the text follows the font size at start and when it changes", () => {
  expect(mainActivity.match(/textZoom = ShellMetrics\.textZoom\(/g)).toHaveLength(2);
});

it("a recognizer that may not record is not a refusal of the app's own permission", () => {
  // The app checks its own right before it listens, so error 9 is about the recognizer.
  expect(mainActivity).toMatch(/SpeechRecognizer\.ERROR_INSUFFICIENT_PERMISSIONS -> "unavailable"/);
  expect(mainActivity.match(/"permission"/g)).toHaveLength(1);
  expect(mainActivity).toMatch(/listenDone\(id, "", "permission"\)/);
});
