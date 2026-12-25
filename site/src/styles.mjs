// The whole style sheet before the build takes out what no page uses: our fonts, the app's own sheets
// as they were on 24 December 2026 (site/src/app/, frozen, so that a change of the app doesn't change
// the site), then the site's.
import { readFileSync } from "node:fs";
import { ART_CSS } from "./app/art.mjs";
import { SPRING } from "./app/spring.mjs";
import { LAYER_CSS } from "./app/weather.mjs";

const read = (file) => readFileSync(new URL(file, import.meta.url), "utf8");
const app = (names) => names.map((n) => read(`./app/${n}.css`));

const face = (family, file, weight, style = "normal") =>
  `@font-face{font-family:"${family}";font-style:${style};font-weight:${weight};font-display:swap;src:url(fonts/${file}.woff2) format("woff2")}`;
const FONTS = [
  face("Inter Variable", "inter-latin", "100 900"),
  face("Literata Variable", "literata-wght-latin", "200 900"),
  face("Literata Variable", "literata-wght-italic-latin", "200 900", "italic"),
  face("Instrument Sans Variable", "instrument-sans-latin", "400 700"),
  face("Bricolage Grotesque", "bricolage-grotesque-latin", "200 800"),
];

// The covers of the stories and the grain of the paper, once each: a page or a sheet names the variable.
export const IMAGES = {
  "cover-artwork": "--img-cov",
  "cover-artwork-stories": "--img-cov-s",
  "cover-artwork-daily": "--img-cov-d",
  "paper-grain": "--img-grain",
  "paper-grain-night": "--img-grain-n",
};
const PICTURES = `:root{${Object.entries(IMAGES)
  .map(([file, name]) => `${name}:url(img/${file}.webp)`)
  .join(";")}}`;

const { sheet, card, pop } = SPRING;
const MOTION = `:root{--dur-reward:500ms;--spring-sheet:${sheet.css};--spring-sheet-d:${sheet.ms}ms;--spring-card:${card.css};--spring-card-d:${card.ms}ms;--spring-pop:${pop.css};--spring-pop-d:${pop.ms}ms}`;

// The order is the mock's: a later sheet corrects an earlier one.
export const STYLES = [
  ...FONTS,
  PICTURES,
  ...app(["app"]),
  ART_CSS,
  ...app(["app2", "app3", "app4", "card", "app5"]),
  LAYER_CSS,
  // The app sets --lv on the element itself. The fallback is for a page whose pictures have no beam.
  ...app(["weather"]).map((css) => css.replace("var(--lv)", "var(--lv, 1)")),
  ...app(["today", "lesson", "words", "counts", "library", "progress", "settings"]),
  ...app(["rest", "add", "reader", "computer", "answers"]),
  MOTION,
  read("./styles/site.css"),
  read("./styles/pages.css"),
  read("./styles/pages-2.css"),
  read("./styles/look-051.css"),
].join("\n");
