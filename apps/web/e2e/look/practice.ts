import { type Screen, h1, nav } from "./shared.js";

export const SCREENS: Screen[] = [
  {
    id: "practice",
    open: async (page, phone) => {
      await nav(page, phone, "Practice");
      await h1(page, "Practice");
    },
  },
];
