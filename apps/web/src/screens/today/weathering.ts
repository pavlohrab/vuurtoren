/** The weather on the lighthouse: which layers a stage has, and which are left of them. */
import { awayStage } from "@app/core";
import type { Weather } from "../../services/todayTypes.js";
import type { Layer, Piece } from "./weatherArt.js";

type Stage = Weather["stage"];

/** What each repair takes away, from the first one on: flashcards, a lesson or a text. */
const STEPS: Record<Stage, readonly (readonly Layer[])[]> = {
  0: [],
  1: [["moss"], ["glass"]],
  2: [["moss"], ["rust"], ["glass"]],
  3: [["mist", "ivy"], ["moss"], ["rust"], ["glass"]],
};

/** The layers of a stage. The lamp comes back with the last of them. */
export const layersOf = (stage: Stage): Layer[] => (stage ? [...STEPS[stage].flat(), "light"] : []);

/** The stage of the days away, and the layers that went since. */
export interface Drawn {
  stage: 1 | 2 | 3;
  off: Layer[];
}

/** How many layers went since the days away, of a lighthouse that weathered to `from`. */
const goneOf = (weather: Weather, from: Stage) => from - weather.stage;
/** What an older, longer break left can be worse than the stage of the last one. */
const fromOf = (weather: Weather): Stage =>
  Math.max(awayStage(weather.days), weather.stage) as Stage;

export function drawnOf(weather: Weather | null): Drawn | null {
  const stage = weather ? fromOf(weather) : 0;
  if (!weather || stage === 0) return null;
  const off = weather.lit ? layersOf(stage) : STEPS[stage].slice(0, goneOf(weather, stage)).flat();
  return { stage, off };
}

export const isOn = ({ layer, from, only }: Piece, { stage, off }: Drawn): boolean =>
  !off.includes(layer) && (only ? only === stage : (from ?? 1) <= stage);

/** The stage in which the last repair was made, by which the beam flickers. 0 is a steady light. */
export function flickerOf(weather: Weather | null): Stage {
  if (!weather || weather.lit) return 0;
  const from = fromOf(weather);
  return Math.min(from, from - goneOf(weather, from) + 1) as Stage;
}

/** The light of the beam's cone at that stage. */
const CONE = [1, 0.9, 0.75, 0.6] as const;
export const coneLevel = (weather: Weather | null): number => CONE[flickerOf(weather)];

/** Whether a layer went, or the lamp came on, since the lighthouse stood as `before`. */
export const isRepaired = (before: Weather | null, now: Weather | null): boolean =>
  !!before &&
  !!now &&
  before.days === now.days &&
  (now.stage < before.stage || (now.lit && !before.lit));
