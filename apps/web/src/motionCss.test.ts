import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/** Every file under `dir` whose name ends with `ext`, tests left out. */
function files(dir: string, ext: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? files(join(dir, e.name), ext)
      : e.name.endsWith(ext) && !e.name.includes(".test.")
        ? [join(dir, e.name)]
        : [],
  );
}
const read = (f: string) => readFileSync(f, "utf8");
const APP_CSS = ["src/index.css", ...files("src/screens", ".css")];
const APP_TSX = files("src", ".tsx");

describe("app motion CSS", () => {
  it.each(APP_CSS)("%s: every --dur-fill motion uses --ease-fill", (f) => {
    expect(read(f)).not.toMatch(/var\(--dur-fill\)\s+var\(--ease-(?!fill)/);
  });
});

describe("reduced motion in the app (D2)", () => {
  it("every dialog, popover, tooltip and menu the app renders itself is marked", () => {
    const tag =
      /<[A-Z][\w.]*\s[^>]*className=\{?[^>]*?"k-(overlay|dialog|popover|tooltip|select-content)(?![\w-])[^"]*"[^>]*>/g;
    for (const f of APP_TSX)
      for (const m of read(f).matchAll(tag)) expect(m[0], f).toContain("data-rm-fade");
  });
});
