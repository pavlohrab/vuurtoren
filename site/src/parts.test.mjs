import assert from "node:assert/strict";
import { test } from "node:test";
import { LOGO_BOX, NIGHT, PAPER, logoShapes } from "../../scripts/icons/art.mjs";
import { mark } from "./parts.mjs";

test("the header has the lighthouse of the app, for light and for dark", () => {
  assert.equal(mark.split(`viewBox="${LOGO_BOX}"`).length, 3);
  for (const { d } of logoShapes) assert.equal(mark.split(`d="${d}"`).length, 3);
  for (const colors of [PAPER, NIGHT]) assert.ok(mark.includes(`fill="${colors.ink}"`));
});
