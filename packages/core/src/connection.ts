/**
 * True when a request never reached its server: the words `fetch` fails with in Chromium,
 * Firefox and WebKit. A language server's "unreachable" error carries them too.
 */
export const lostConnection = (message: string): boolean =>
  /Failed to fetch|NetworkError|Load failed|network error/i.test(message);
