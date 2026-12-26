// shoot-app.mjs: two runs give the same picture. It needs a running build of the app, so without
// APP_URL it is skipped: APP_URL=http://localhost:4600 node --test site/shoot-app.test.mjs
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import test from "node:test";

const url = process.env.APP_URL;
const skip = url ? false : "set APP_URL to the address of a running build";

test(
  "two runs give the same picture of the reader, twice the screen's size",
  { skip },
  async () => {
    // Only here: without APP_URL nothing needs Playwright.
    const { shoot } = await import("./shoot-app.mjs");
    const dirs = await Promise.all([0, 1].map(() => mkdtemp(join(tmpdir(), "shoot-"))));
    try {
      const files = [];
      for (const dir of dirs) {
        const [{ file }] = await shoot(url, {
          out: dir + sep,
          names: ["reader-narrow"],
          themes: ["light"],
        });
        files.push(await readFile(join(dir, file)));
      }
      assert.ok(files[0].equals(files[1]), "the two pictures differ");
      // An extended WebP keeps its size, less one, at these places.
      assert.equal(files[0].toString("latin1", 12, 16), "VP8X");
      assert.equal(files[0].readUIntLE(24, 3) + 1, 1800);
      assert.equal(files[0].readUIntLE(27, 3) + 1, 1126);
    } finally {
      await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
    }
  },
);
