import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Every CSS file of the app: index.css and the screens' own. */
function cssFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? cssFiles(join(dir, e.name))
      : e.name.endsWith(".css")
        ? [join(dir, e.name)]
        : [],
  );
}
const APP_CSS = ["src/index.css", ...cssFiles("src/screens")];

describe("app motion CSS", () => {
  it.each(APP_CSS)("%s: every --dur-fill motion uses --ease-fill", (f) => {
    expect(readFileSync(f, "utf8")).not.toMatch(/var\(--dur-fill\)\s+var\(--ease-(?!fill)/);
  });
});
