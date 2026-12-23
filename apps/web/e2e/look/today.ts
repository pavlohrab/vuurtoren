import { type Screen, h1 } from "./shared.js";

export const SCREENS: Screen[] = [{ id: "today", open: (page) => h1(page, "Read") }];
