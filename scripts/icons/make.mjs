#!/usr/bin/env node
/**
 * Makes every icon file from art.mjs, and made.json with their hashes. Never run `tauri icon`: it
 * would write its own files over these.
 *
 *   node scripts/icons/make.mjs                  write all files
 *   node scripts/icons/make.mjs --check          draw again and compare, write nothing
 *   node scripts/icons/make.mjs --play <folder>  write play-512.png for the store page
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { crc32, deflateSync, inflateSync } from "node:zlib";
import {
  LOGO_BOX,
  NIGHT,
  PAPER,
  bare,
  lockup,
  logoShapes,
  monoShapes,
  tab,
  tile,
  word,
} from "./art.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const need = createRequire(join(root, "apps/web/package.json"));
const prettier = createRequire(join(root, "package.json"))("prettier");

/** How far a channel may be off in `--check`, for another Chromium. */
const TOLERANCE = 8;
const ALPHA = 6;
const OPAQUE = 2;

const WEB = "apps/web/public";
const SITE = "site";
const DESKTOP = "apps/desktop/src-tauri/icons";
const RES = "apps/desktop/src-tauri/gen/android/app/src/main/res";
const LOGO_TS = "packages/ui/src/logoArt.ts";
const MADE = "scripts/icons/made.json";

// ---------- PNG ----------

const chunk = (type, data) => {
  const body = Buffer.concat([Buffer.from(type), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
};

/** The size, color type and RGBA pixels of an 8-bit PNG without interlacing. */
function decode(png) {
  let at = 8;
  const data = [];
  let w, h, type;
  while (at < png.length) {
    const length = png.readUInt32BE(at);
    const name = png.toString("latin1", at + 4, at + 8);
    const body = png.subarray(at + 8, at + 8 + length);
    if (name === "IHDR") {
      w = body.readUInt32BE(0);
      h = body.readUInt32BE(4);
      type = body[9];
      if (body[8] !== 8 || (type !== ALPHA && type !== OPAQUE) || body[12] !== 0)
        throw new Error("a PNG this script does not read");
    }
    if (name === "IDAT") data.push(body);
    at += length + 12;
  }
  const n = type === ALPHA ? 4 : 3;
  const raw = inflateSync(Buffer.concat(data));
  const line = w * n;
  const px = Buffer.alloc(h * line);
  for (let y = 0; y < h; y++) {
    const filter = raw[y * (line + 1)];
    for (let x = 0; x < line; x++) {
      const i = y * line + x;
      const a = x >= n ? px[i - n] : 0;
      const b = y > 0 ? px[i - line] : 0;
      const c = x >= n && y > 0 ? px[i - line - n] : 0;
      const p = a + b - c;
      const [pa, pb, pc] = [Math.abs(p - a), Math.abs(p - b), Math.abs(p - c)];
      const guess = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter];
      px[i] = (raw[y * (line + 1) + 1 + x] + guess) & 255;
    }
  }
  const rgba = Buffer.alloc(w * h * 4, 255);
  for (let i = 0; i < w * h; i++) px.copy(rgba, i * 4, i * n, i * n + n);
  return { w, h, type, rgba };
}

/** A PNG of the pixels, with alpha or without. */
function encode({ w, h, rgba }, type) {
  const n = type === ALPHA ? 4 : 3;
  const raw = Buffer.alloc(h * (w * n + 1));
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (type === OPAQUE && rgba[i + 3] !== 255) throw new Error("a clear pixel in an opaque PNG");
      rgba.copy(raw, y * (w * n + 1) + 1 + x * n, i, i + n);
    }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head[8] = 8;
  head[9] = type;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", head),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

// ---------- ICO and ICNS: a short header with the PNG files behind it ----------

function ico(images) {
  const head = Buffer.alloc(6 + images.length * 16);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let at = head.length;
  images.forEach(({ size, png }, i) => {
    const e = 6 + i * 16;
    head[e] = head[e + 1] = size % 256; // 0 stands for 256
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(png.length, e + 8);
    head.writeUInt32LE(at, e + 12);
    at += png.length;
  });
  return Buffer.concat([head, ...images.map((i) => i.png)]);
}

function icns(images) {
  const entry = (type, data) => {
    const head = Buffer.alloc(8);
    head.write(type, "latin1");
    head.writeUInt32BE(data.length + 8, 4);
    return Buffer.concat([head, data]);
  };
  return entry("icns", Buffer.concat(images.map(({ type, png }) => entry(type, png))));
}

/** The PNG files inside an ICO or ICNS, with what names each. */
function unpack(file, buffer) {
  if (file.endsWith(".ico"))
    return Array.from({ length: buffer.readUInt16LE(4) }, (_, i) => {
      const e = 6 + i * 16;
      const from = buffer.readUInt32LE(e + 12);
      const png = buffer.subarray(from, from + buffer.readUInt32LE(e + 8));
      return { name: String(buffer[e]), png };
    });
  const out = [];
  for (let at = 8; at < buffer.length; at += buffer.readUInt32BE(at + 4))
    out.push({
      name: buffer.toString("latin1", at, at + 4),
      png: buffer.subarray(at + 8, at + buffer.readUInt32BE(at + 4)),
    });
  return out;
}

const samePixels = (a, b) =>
  a.w === b.w &&
  a.h === b.h &&
  a.type === b.type &&
  a.rgba.every((v, i) => Math.abs(v - b.rgba[i]) <= TOLERANCE);

function same(file, made, there) {
  if (file.endsWith(".png")) return samePixels(decode(made), decode(there));
  if (file.endsWith(".ico") || file.endsWith(".icns")) {
    const [a, b] = [unpack(file, made), unpack(file, there)];
    return (
      a.length === b.length &&
      a.every((x, i) => x.name === b[i].name && samePixels(decode(x.png), decode(b[i].png)))
    );
  }
  return made.equals(there);
}

// ---------- The files ----------

/** `render(svg, size, type)` gives a PNG of the drawing at that size. */
async function files(render) {
  const out = new Map();
  const png = async (file, svg, size, type = ALPHA) => out.set(file, await render(svg, size, type));

  const paper = (options) => tile(PAPER, options);
  const maskable = paper({ box: [12.75, 12.75, 82.5, 82.5], corner: 0 });

  out.set(`${WEB}/favicon.svg`, tab(PAPER, 32));
  await png(`${WEB}/favicon-16.png`, tab(PAPER), 16);
  await png(`${WEB}/favicon-32.png`, tab(PAPER), 32);
  out.set(`${WEB}/icon.svg`, paper());
  await png(`${WEB}/icon-192.png`, paper(), 192);
  await png(`${WEB}/icon-512.png`, paper(), 512);
  await png(`${WEB}/icon-maskable-512.png`, maskable, 512, OPAQUE);
  // The iPhone rounds it itself.
  await png(`${WEB}/apple-touch-icon.png`, paper({ corner: 0 }), 180, OPAQUE);
  out.set(
    `${WEB}/logo-mark.svg`,
    bare(PAPER, { box: LOGO_BOX.split(" ").map(Number), night: NIGHT }),
  );
  for (const name of ["favicon.svg", "favicon-16.png", "favicon-32.png", "apple-touch-icon.png"])
    out.set(`${SITE}/${name}`, out.get(`${WEB}/${name}`));
  out.set("deploy/devices/favicon.svg", paper());
  out.set("docs/images/logo-light.svg", lockup(PAPER, "#2e2721"));
  out.set("docs/images/logo-dark.svg", lockup(NIGHT, "#d6cdbf"));

  // Tauri refuses a PNG without alpha.
  await png(`${DESKTOP}/32x32.png`, paper(), 32);
  await png(`${DESKTOP}/128x128.png`, paper(), 128);
  await png(`${DESKTOP}/128x128@2x.png`, paper(), 256);
  await png(`${DESKTOP}/icon.png`, paper(), 512);

  const small = await render(tab(PAPER), 16, ALPHA);
  const at = async (size) => ({ size, png: await render(paper(), size, ALPHA) });
  const icoImages = [{ size: 16, png: small }];
  for (const size of [24, 32, 48, 64, 256]) icoImages.push(await at(size));
  out.set(`${DESKTOP}/icon.ico`, ico(icoImages));
  out.set(
    `${SITE}/favicon.ico`,
    ico([
      { size: 16, png: small },
      { size: 32, png: out.get(`${SITE}/favicon-32.png`) },
      await at(48),
    ]),
  );
  const icnsImages = [{ type: "icp4", png: small }];
  for (const [type, size] of [
    ["icp5", 32],
    ["ic11", 32],
    ["ic12", 64],
    ["ic07", 128],
    ["ic08", 256],
    ["ic13", 256],
    ["ic09", 512],
    ["ic14", 512],
    ["ic10", 1024],
  ])
    icnsImages.push({ type, png: (await at(size)).png });
  out.set(`${DESKTOP}/icon.icns`, icns(icnsImages));

  const foreground = bare(PAPER, { box: [0, 0, 108, 108] });
  for (const [density, fore, launcher] of [
    ["mdpi", 108, 48],
    ["hdpi", 162, 72],
    ["xhdpi", 216, 96],
    ["xxhdpi", 324, 144],
    ["xxxhdpi", 432, 192],
  ]) {
    await png(`${RES}/mipmap-${density}/ic_launcher_foreground.png`, foreground, fore);
    await png(`${RES}/mipmap-${density}/ic_launcher.png`, paper(), launcher);
  }
  out.set(`${RES}/values/ic_launcher_background.xml`, background());
  out.set(`${RES}/drawable/ic_launcher_monochrome.xml`, monochrome());
  out.set(`${RES}/mipmap-anydpi-v26/ic_launcher.xml`, adaptive());
  out.set(LOGO_TS, await logoTs());
  return out;
}

const XML = '<?xml version="1.0" encoding="utf-8"?>';
const ANDROID = 'xmlns:android="http://schemas.android.com/apk/res/android"';

const background = () => `${XML}
<resources>
  <color name="ic_launcher_background">${PAPER.bg.toUpperCase()}</color>
</resources>
`;

/** For Android's themed icons, which take only the shape and color it themselves. */
const monochrome = () => `${XML}
<vector ${ANDROID}
  android:width="108dp"
  android:height="108dp"
  android:viewportWidth="108"
  android:viewportHeight="108">
${monoShapes
  .map(
    (s) => `  <path
    android:fillColor="#FF000000"${s.evenOdd ? '\n    android:fillType="evenOdd"' : ""}
    android:pathData="${s.d}"/>`,
  )
  .join("\n")}
</vector>
`;

const adaptive = () => `${XML}
<adaptive-icon ${ANDROID}>
  <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
  <background android:drawable="@color/ic_launcher_background"/>
  <monochrome android:drawable="@drawable/ic_launcher_monochrome"/>
</adaptive-icon>
`;

/** The same drawing for the app's React mark. */
async function logoTs() {
  const source = `// Written by scripts/icons/make.mjs from scripts/icons/art.mjs. Don't edit it by hand.
export const LOGO_SHAPES: readonly { d: string; part: "ink" | "wall" | "fire" | "beam" }[] = ${JSON.stringify(logoShapes)};
export const LOGO_BOX = ${JSON.stringify(LOGO_BOX)};
export const WORD_PATH = ${JSON.stringify(word.d)};
export const WORD_WIDTH = ${word.width};
`;
  const filepath = join(root, LOGO_TS);
  return prettier.format(source, { ...(await prettier.resolveConfig(filepath)), filepath });
}

// ---------- Running ----------

const sha = (buffer) => createHash("sha256").update(buffer).digest("hex");

async function main() {
  const [mode, folder] = process.argv.slice(2);
  if (mode && mode !== "--check" && mode !== "--play")
    throw new Error(`unknown argument ${mode}: --check or --play <folder>`);
  if (mode === "--play" && !folder) throw new Error("--play needs a folder");

  const browser = await need("@playwright/test").chromium.launch();
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    const render = async (svg, size, type) => {
      await page.setViewportSize({ width: size, height: size });
      await page.setContent(
        `<style>html,body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`,
      );
      const shot = await page.screenshot({ omitBackground: type === ALPHA });
      return encode(decode(shot), type);
    };

    if (mode === "--play") {
      mkdirSync(resolve(folder), { recursive: true });
      // The store rounds the corners itself.
      const png = await render(tile(PAPER, { corner: 0 }), 512, ALPHA);
      writeFileSync(resolve(folder, "play-512.png"), png);
      return;
    }

    const made = await files(render);
    const art = sha(readFileSync(new URL("./art.mjs", import.meta.url)));
    if (mode === "--check") {
      const wrong = [...made]
        .filter(([file, data]) => {
          const path = join(root, file);
          return !existsSync(path) || !same(file, Buffer.from(data), readFileSync(path));
        })
        .map(([file]) => file);
      if (JSON.parse(readFileSync(join(root, MADE), "utf8")).art !== art) wrong.push(MADE);
      for (const file of wrong) console.error(`differs: ${file}`);
      console.log(`${made.size} files drawn, ${wrong.length} differ`);
      if (wrong.length > 0) process.exitCode = 1;
      return;
    }

    const hashes = {};
    for (const [file, data] of made) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      writeFileSync(join(root, file), data);
      hashes[file] = sha(Buffer.from(data));
    }
    writeFileSync(join(root, MADE), `${JSON.stringify({ art, files: hashes }, null, 2)}\n`);
    console.log(`${made.size} files written`);
  } finally {
    await browser.close();
  }
}

await main();
