/** Lines of 0.5.0 that are not decided yet, with neutral words until they are. */
export const NEW_TEXTS = {
  noStory: "Nothing open. Pick a story in Library, or add a text of your own.",
  topicBack: "It comes back at the end of the lesson.",
  sayServer: "Speaking needs the server that prepares texts. You can skip this one.",
  todayFailed: "Today's lessons could not be loaded.",
  storiesFailed: "The stories could not be loaded.",
  nextDueOn: (day: string) => `The next one is due on ${day}.`,
  nothingHere: "There is nothing to practice here yet.",
  toWrite: (word: string) => `${word} moves up to Write.`,
  todayWaiting: "Today, lessons waiting",
  leftToday: (n: number) => `${n} left today`,
};
