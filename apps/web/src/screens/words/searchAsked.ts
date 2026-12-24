/** Find a word on Sort new words: Words opens next, and its search field takes the focus. */
let asked = false;

export function askForSearch(): void {
  asked = true;
}

/** Whether the field was asked for, once. */
export function searchAsked(): boolean {
  const was = asked;
  asked = false;
  return was;
}
