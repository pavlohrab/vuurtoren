/** Lines of 0.5.0. Those not decided yet have neutral words until they are. */
export const NEW_TEXTS = {
  noStory: "There is no new story at your level right now. Choose another text in Library.",
  /** The same in Library's band on a computer. */
  noStoryHere: "There is no new story at your level right now. Choose another text below.",
  /** The same, without a text to choose. Library offers Add text under it. */
  noStoryAtAll: "There is no new story at your level right now.",
  topicBack: "This exercise comes back at the end of the lesson.",
  sayServer: "Speaking needs the server that prepares texts. You can skip this one.",
  todayFailed: "Vuurtoren could not load your lessons for today. Press Try again.",
  goalsFailed: "Vuurtoren could not load your goals. Press Try again.",
  storiesFailed: "Vuurtoren could not load the stories. Press Try again.",
  nextDueOn: (day: string) => `The next one is due on ${day}.`,
  nothingHere: "There is nothing to practice here right now. Choose another exercise.",
  toWrite: (word: string) => `${word} moves up to Write, so next you write it yourself.`,
  todayWaiting: "Today, more to practice",
  moreDue: (n: number) => `Practice ${n} more ${n === 1 ? "word that is" : "words that are"} due`,
  moreDueHint: "This leaves fewer words for the next days.",
  pairsMatched: "You matched all the pairs.",
  leftToday: (n: number) => `${n} left today`,
};
