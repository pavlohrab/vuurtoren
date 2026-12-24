import test from "node:test";
import assert from "node:assert/strict";
import { privacy } from "./privacy.mjs";
import { paragraphs, PARTS } from "./privacy-text.mjs";

const rows = PARTS.flatMap((p) => p.rows);
const shown = (live) =>
  PARTS.flatMap((p) => [false, true].flatMap((fold) => paragraphs(p, { fold, live }).flat())).map(
    (r) => r.id,
  );
const plain = (html) => html.replace(/<[^>]+>/g, "").replaceAll("&nbsp;", " ");

test("every link to a part of the page of 23 December still works", () => {
  // "#top" leads to the top of any page.
  for (const id of [
    "texts-you-add",
    "sync",
    "scanned-pages",
    "speaking-and-listening",
    "ai",
    "feedback-and-our-form",
    "downloads-and-updates",
    "delete-your-data",
  ])
    assert.equal(privacy().split(` id="${id}"`).length, 2, id);
});

test("the switch changes the four sentences about the feedback server, and nothing else", () => {
  const [now, later] = [shown(false), shown(true)];
  assert.deepEqual(
    now.filter((id) => !later.includes(id)),
    ["V11", "V62", "V9", "V54"],
  );
  assert.deepEqual(
    later.filter((id) => !now.includes(id)),
    ["V49", "V57", "V10", "V55"],
  );
});

test("each sentence that is true stands on the page once, letter by letter", () => {
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length);
  for (const live of [false, true]) {
    const text = plain(privacy(live));
    for (const id of shown(live))
      assert.equal(text.split(rows.find((r) => r.id === id).text).length - 1, 1, id);
  }
});
