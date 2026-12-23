import { type Screen, h1, openLibrary } from "./shared.js";

export const SCREENS: Screen[] = [
  { id: "today", open: (page) => h1(page, /^(Today|Read)$/) },
  { id: "library", open: (page) => openLibrary(page) },
];
