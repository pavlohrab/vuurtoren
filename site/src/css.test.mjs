import test from "node:test";
import assert from "node:assert/strict";
import { prune, namesIn } from "./css.mjs";

const html = '<div id="top" class="a b"><p class="c">x</p></div>';
const run = (css, js = "") =>
  prune(css, namesIn([html], [js]))
    .replace(/\s+/g, " ")
    .trim();

test("a rule stays when its classes and ids are in a page", () => {
  assert.equal(run(".a .c{x:1}#top.b{x:2}"), ".a .c{x:1} #top.b{x:2}");
});

test("a rule for a class or id that no page has goes", () => {
  assert.equal(run(".gone{x:1}.a .gone{x:1}#gone{x:1}p{x:2}"), "p{x:2}");
});

test("of a list of selectors only the ones in use stay", () => {
  assert.equal(run(".a,.gone,.b:hover{x:1}"), ".a,.b:hover{x:1}");
});

test("a class that a script sets counts as used", () => {
  assert.equal(run(".v-tip{x:1}", 'el.className = "v-tip"'), ".v-tip{x:1}");
});

test("a word in a comment of a script does not count", () => {
  assert.equal(run(".x-tip{x:1}", "// the x-tip\nlet a = 1;"), "");
});

test(":is needs one selector in use, :not and :where(:not) need none", () => {
  assert.equal(run(":is(.a,.gone) p{x:1}"), ":is(.a,.gone) p{x:1}");
  assert.equal(run(":is(.gone,.lost) p{x:1}"), "");
  assert.equal(run("p:not(.gone){x:1}"), "p:not(.gone){x:1}");
  assert.equal(run(".a:has(> .gone){x:1}"), "");
});

test("a media query stays only with rules in it, and nested rules stay with their rule", () => {
  assert.equal(run("@media (x){.gone{x:1}}@media (y){.a{x:1}.gone{x:1}}"), "@media (y){.a{x:1}}");
  assert.equal(run(".a{& .t{x:1} x:2}"), ".a{& .t{x:1} x:2}");
});

test("keyframes go when no rule that stays names them", () => {
  const css =
    "@keyframes in{to{x:1}}@keyframes out{to{x:1}}.a{animation:in 1s}.gone{animation:out 1s}";
  assert.equal(run(css), "@keyframes in{to{x:1}} .a{animation:in 1s}");
});

test("comments go, and braces in strings and urls don't end a rule", () => {
  assert.equal(run('/* } */.a{content:"}/*";b:url("x;}")}'), '.a{content:"}/*";b:url("x;}")}');
});
