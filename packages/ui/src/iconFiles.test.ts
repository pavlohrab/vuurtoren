// @vitest-environment node
/**
 * The icon files. scripts/icons/make.mjs draws all of them from art.mjs and writes their hashes to
 * made.json, so a file edited by hand, or a drawing changed without a new run, fails here.
 */
/// <reference types="node" />
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { LOGO_SHAPES } from "./logoArt.js";

const root = resolve("../..");
const RES = "apps/desktop/src-tauri/gen/android/app/src/main/res";
const read = (f: string) => readFileSync(resolve(root, f));
const sha = (f: string) => createHash("sha256").update(read(f)).digest("hex");
const made = () =>
  JSON.parse(read("scripts/icons/made.json").toString()) as {
    art: string;
    files: Record<string, string>;
  };

/** `git` in the repo, one line per entry. `git grep` ends with code 1 when it finds nothing. */
function git(...args: string[]): string[] {
  try {
    return execFileSync("git", args, { cwd: root, encoding: "utf8" }).split("\n").filter(Boolean);
  } catch (e) {
    if ((e as { status?: number }).status === 1) return [];
    throw e;
  }
}

/** Width, height and color type from a PNG's header (6: with alpha, 2: without). */
function pngHead(f: string) {
  const b = read(f);
  return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), type: b[25] };
}

/** The points of the paths, the control points of the curves among them. */
function corners(shapes: readonly { d: string }[]): [number, number][] {
  const points: [number, number][] = [];
  for (const { d } of shapes) {
    let x = 0;
    let y = 0;
    for (const [, command, rest] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
      const n = (rest!.match(/-?(?:\d*\.)?\d+/g) ?? []).map(Number);
      if (command === "H") points.push([(x = n[0]!), y]);
      else if (command === "V") points.push([x, (y = n[0]!)]);
      else if (command === "M" || command === "L" || command === "C")
        for (let i = 0; i < n.length; i += 2) points.push([(x = n[i]!), (y = n[i + 1]!)]);
      else if (command !== "Z") throw new Error(`corners() does not read ${command}`);
    }
  }
  return points;
}

const DENSITIES: [string, number, number][] = [
  ["mdpi", 108, 48],
  ["hdpi", 162, 72],
  ["xhdpi", 216, 96],
  ["xxhdpi", 324, 144],
  ["xxxhdpi", 432, 192],
];
const SIZES: [string, number, number][] = [
  ["apps/web/public/favicon-16.png", 16, 6],
  ["apps/web/public/favicon-32.png", 32, 6],
  ["apps/web/public/icon-192.png", 192, 6],
  ["apps/web/public/icon-512.png", 512, 6],
  ["apps/web/public/icon-maskable-512.png", 512, 2],
  ["apps/web/public/apple-touch-icon.png", 180, 2],
  ["site/favicon-16.png", 16, 6],
  ["site/favicon-32.png", 32, 6],
  ["site/apple-touch-icon.png", 180, 2],
  ["apps/desktop/src-tauri/icons/32x32.png", 32, 6],
  ["apps/desktop/src-tauri/icons/128x128.png", 128, 6],
  ["apps/desktop/src-tauri/icons/128x128@2x.png", 256, 6],
  ["apps/desktop/src-tauri/icons/icon.png", 512, 6],
  ...DENSITIES.flatMap(([d, fore, launcher]): [string, number, number][] => [
    [`${RES}/mipmap-${d}/ic_launcher_foreground.png`, fore, 6],
    [`${RES}/mipmap-${d}/ic_launcher.png`, launcher, 6],
  ]),
];

describe("the icon files", () => {
  it("the drawing has not changed since the files were made", () => {
    expect(sha("scripts/icons/art.mjs")).toBe(made().art);
  });

  it("every file is the one the script made", () => {
    for (const [f, h] of Object.entries(made().files)) expect(sha(f), f).toBe(h);
  });

  it("nothing is missing", () => {
    const names = git("ls-files").filter((f) =>
      /(^|\/)(icon|favicon|apple-touch|logo-|ic_launcher|\d+x\d+)[^/]*\.(png|svg|ico|icns)$/.test(
        f,
      ),
    );
    expect(names.filter((f) => !(f in made().files))).toEqual([]);
  });

  it.each(SIZES)("%s is %i px, color type %i", (f, px, type) => {
    expect(pngHead(f)).toEqual({ w: px, h: px, type });
  });

  it("the old drawing is gone", () => {
    for (const old of ["M9 24h14l3.5 33h-21z", 'x="44.5" y="36"', "#3DDC84"])
      expect(git("grep", "-lF", old, "--", ":!packages/ui/src/iconFiles.test.ts")).toEqual([]);
  });

  it("the tower is inside Android's safe zone and the maskable one", () => {
    for (const [x, y] of corners(LOGO_SHAPES.filter((s) => s.part !== "beam")))
      expect(Math.hypot(x - 54, y - 54)).toBeLessThanOrEqual(33);
  });

  it("the manifest and the pages ask for version 5", () => {
    const manifest = JSON.parse(read("apps/web/public/manifest.webmanifest").toString()) as {
      icons: { src: string }[];
    };
    expect(manifest.icons.map((i) => i.src).filter((s) => !s.endsWith("?v=5"))).toEqual([]);
    expect(manifest.icons.map((i) => i.src)).toContain("/icon.svg?v=5");
    for (const page of ["apps/web/index.html", "apps/web/public/offline.html"])
      expect(read(page).toString(), page).not.toMatch(/\?v=[1-4]"/);
  });
});
