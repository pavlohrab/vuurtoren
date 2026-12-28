/** Where Learn new words leads, from Words and from Today. The page of it goes back to `from`. */
export const learnNewWords = (from: "words" | "today") =>
  ({ to: "/lesson", search: { more: "1", from } }) as const;
