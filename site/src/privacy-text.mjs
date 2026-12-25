// The words of the privacy page: the sentences that the owner accepted on 23 December 2026, in the state of 0.5.0.
// Each one is a promise. Its proof in the code, by its id, is in privacy-proof.mjs.
// fold: it stands behind the fold of its part. p: it starts a paragraph.
// server: which feedback server makes it true, "today" or "new". A row without it is true with both.

// THE SWITCH. The new feedback server (branch feat/feedback-server) is not live. When it is, write
// true here, run "pnpm site:pages" and the proof, and publish the page.
export const NEW_FEEDBACK_SERVER = false;

export const PARTS = [
  {
    id: "top",
    title: "First lines",
    rows: [
      { id: "V37", text: "Vuurtoren is made by Pavlo Hrab." },
      { id: "V1", text: "Your words, texts and progress are stored on your device." },
      { id: "V38", text: "We don't track you." },
      {
        id: "V2",
        text: "Some data does leave your device, and this page says what happens to it.",
      },
      {
        id: "V39",
        text: "What you send us is encrypted on its way, so nobody on the same network can read it.",
      },
    ],
  },
  {
    id: "texts-you-add",
    title: "Texts you add",
    where: "To your computer, or to a server that you set up yourself",
    more: "More about textbooks and web pages",
    rows: [
      {
        id: "V13",
        text: "Vuurtoren has to prepare a text before you can read it with translations. The app on a computer does this itself. An Android phone sends the text, PDF or photo to your computer or to your own server. Your own server is a Vuurtoren server that you set up yourself.",
      },
      // 0.5.0 moved the switch. Accepted with Settings → Data → Advanced.
      {
        id: "V14",
        p: true,
        text: "If your computer syncs with your own server, it sends your texts there too. To stop that, open Settings → Your devices → Advanced and turn off Analyze texts on your server.",
      },
      {
        id: "V15",
        text: "Your server can read these texts, because it has to prepare them. The app can also send words and sentences to your own server while you read, listen or practice.",
      },
      { id: "V41", p: true, text: "We don't get any of this." },
      {
        id: "V16",
        fold: true,
        text: "When your computer prepares a textbook, it keeps the text and small pictures of some pages on that computer until you delete them.",
      },
      {
        id: "V32",
        fold: true,
        p: true,
        text: "When you add a web page, your computer or your own server downloads it from that website. The website can see that Vuurtoren asks for it.",
      },
    ],
  },
  {
    id: "sync",
    title: "Sync",
    where: "To the place you choose, encrypted",
    rows: [
      {
        id: "V17",
        text: "If you turn sync on, your data goes to the place you choose. That can be your computer, your own server, a folder that you already sync, or a WebDAV address (such as Nextcloud). It is encrypted, and only your recovery key, or your passphrase (a long password) if you set one, can open it. We can't read it.",
      },
      {
        id: "V67",
        p: true,
        text: "When you connect a device, its name goes to your computer or your own server, so that you can see it in the list.",
      },
    ],
  },
  {
    id: "scanned-pages",
    title: "Scanned pages",
    where:
      "To your computer or your own server. Google gets data about your device and how you use the scanner",
    rows: [
      {
        id: "V18",
        text: "When you scan pages on Android, the photo of each page goes to your own server, or to your computer when your phone is paired with it.",
      },
      {
        id: "V19",
        text: "We never get this photo. It goes to your AI provider only if you tick Make the sentences better with AI (see AI).",
      },
      {
        id: "V20",
        text: "Your computer or server deletes the photo as soon as it has read the text. Your phone deletes its photos when you add the text or delete the scan.",
      },
      {
        id: "V21",
        p: true,
        text: "Google makes the scanner on Android. Your pages stay on the phone while it scans. The scanner sends Google data about your device and about how you use the scanner.",
      },
    ],
  },
  {
    id: "speaking-and-listening",
    title: "Speaking and listening",
    where:
      "Your phone may send your voice to the company that made its speech recognition, such as Google",
    more: "More about Exam and Talk",
    rows: [
      {
        id: "V22",
        text: "When you say a sentence in Practice on Android, your phone's speech recognition turns it into text. The company that made the speech recognition, for example Google, may get the sound of your voice.",
      },
      { id: "V45", text: "We get a recording only when you add a voice note to your feedback." },
      {
        id: "V23",
        p: true,
        text: "Your device can also read words and sentences aloud with its own voice. That voice may send them over the internet to the company that made it.",
      },
      {
        id: "V43",
        fold: true,
        text: "In Exam, the recording of your answer stays on your device and is deleted when you leave the exam.",
      },
      {
        id: "V44",
        fold: true,
        p: true,
        text: "In Talk you type your messages, so Talk doesn't use the microphone.",
      },
    ],
  },
  {
    id: "ai",
    title: "AI",
    where: "To your AI provider, if you connect one",
    more: "More about the two AI options",
    rows: [
      {
        id: "V24",
        text: "An AI key is a code from a company that offers AI. We call that company your AI provider. If you add your own AI key, what you ask goes straight to your AI provider, and their rules say what they do with it. What you ask can be a sentence, a page to simplify, the topic and notes of a story, your messages in Talk, words from a course unit, or your answers in Practice and Exam. Vuurtoren can also send some of your words and a guess of how many words you know, so that the answer fits your level. The key is stored on your device only.",
      },
      {
        id: "V52",
        p: true,
        text: "Two options send more to your AI provider. English from AI sends the texts you add, and Make the sentences better with AI sends photos of pages.",
      },
      {
        id: "V28",
        p: true,
        text: "Claude is an AI made by Anthropic. If you connect it to the app on your computer, it can read your words, texts and courses, and add new words and texts. What Claude reads goes to Anthropic.",
      },
      {
        id: "V25",
        fold: true,
        text: "If you turn on English from AI, your device sends each text you add after that to your AI provider, with your key. It sends each sentence only once.",
      },
      {
        id: "V26",
        fold: true,
        text: "English from AI doesn't send stories, news, course units or the texts you added before you turned it on.",
      },
      {
        id: "V27",
        fold: true,
        p: true,
        text: "You can tick Make the sentences better with AI when you scan pages or add a photo. Your device then sends each photo, and the text Vuurtoren read from it, to your AI provider with your key. No Vuurtoren server gets your key or sends your photos to an AI provider.",
      },
    ],
  },
  {
    id: "feedback-and-our-form",
    title: "Feedback and our form",
    where:
      "To us, through Cloudflare and Telegram. Your feedback can become public on GitHub, without your name",
    more: "Everything that goes with feedback",
    rows: [
      {
        id: "V4",
        text: "When you send feedback, we get your message, the app version and your kind of device (such as Android 15, Pixel 8). We also get a picture of your screen, with any text on it, and the last errors in the app. A voice note and your name go only if you add them.",
      },
      {
        id: "V60",
        text: "The app sends the name of the screen too, which tells us where in the app you were.",
      },
      {
        id: "V47",
        p: true,
        text: "On a computer, we also get the log, a list of what the program that prepares texts did.",
      },
      { id: "V48", text: "You can leave out the picture, the errors and the log." },
      {
        id: "V53",
        p: true,
        text: "Every message also comes with a code made from your IP address (the number of your internet connection). If you send feedback while you read, we also get a few facts about the text.",
      },
      {
        id: "V7",
        p: true,
        text: "The message goes through Cloudflare, a company that many websites use, and reaches us in Telegram. We answer you in the app.",
      },
      {
        id: "V11",
        server: "today",
        p: true,
        text: "We may put your message, or the text of your voice note, in a public issue on GitHub. An issue is a page where we solve a problem, and everyone can read it. We leave out your name, the picture, the recording and the log. The issue also has a few facts about the app and your device. The address of the screen and the name of a part that you pointed at can hold some of your words.",
      },
      {
        id: "V49",
        server: "new",
        p: true,
        text: "We may put your message, or the text of your voice note, in a public issue on GitHub. An issue is a page where we solve a problem, and everyone can read it. We leave out your name, the picture, the recording and the log. The issue also has a few facts about the app and your device.",
      },
      {
        id: "V8",
        p: true,
        text: "At Cloudflare, we delete your message and what came with it after 90 days.",
      },
      {
        id: "V66",
        text: "After we delete a message, it stays in a backup at Cloudflare for 7 more days.",
      },
      {
        id: "V62",
        server: "today",
        text: "The copy in Telegram has no end date and stays until we delete it.",
      },
      {
        id: "V57",
        server: "new",
        text: "The copy in Telegram is deleted after 90 days at the latest.",
      },
      {
        id: "V9",
        server: "today",
        text: "Your name, and a random number that the app made for your device, stay at Cloudflare until you ask us to delete them.",
      },
      // The server counts our answers too. Accepted without “or our last answer”; the owner's steps (feedback-server-steps.md, 12) have it.
      {
        id: "V10",
        server: "new",
        text: "Your name, and a random number that the app made for your device, are deleted at Cloudflare 90 days after your last message or our last answer.",
      },
      {
        id: "V12",
        p: true,
        text: "The form on the About page sends your name, email and message to us the same way. We answer by email.",
      },
      {
        id: "V61",
        text: "We delete what you send with the form in the same way as a feedback message.",
      },
      {
        id: "V42",
        fold: true,
        text: "If you point at a part of the screen, we get a picture of that part instead, and its name. The name can be the words you see there.",
      },
      {
        id: "V6",
        fold: true,
        p: true,
        text: "If you send feedback while you read, we also get a code for the text, the page number and your reading settings. We get some numbers about the text too, such as how many words are marked. You can leave these out.",
      },
      {
        id: "V64",
        fold: true,
        p: true,
        text: "Cloudflare also turns a voice note into text. If you have no internet, the app sends your feedback later. After your first feedback, the app checks every minute for our answer while it is on your screen. It uses the random number of your device, so that you get your own answers.",
      },
      {
        id: "V56",
        fold: true,
        p: true,
        text: "The code made from your IP address helps us stop someone who sends too many messages. It doesn't show the address itself, and we delete it after 90 days. We do the same for the form on this site.",
      },
      {
        id: "V54",
        server: "today",
        fold: true,
        p: true,
        text: "A public issue also holds the app version, your kind of device, the errors, the address of the screen and the name of the part you pointed at. The last two can hold a few of your words.",
      },
      {
        id: "V55",
        server: "new",
        fold: true,
        p: true,
        text: "A public issue also holds the app version, your kind of device, the errors and the name of the screen.",
      },
    ],
  },
  {
    id: "downloads-and-updates",
    title: "Downloads and updates",
    where: "Our download server, Cloudflare and GitHub see your IP address",
    more: "How the app looks for updates",
    rows: [
      {
        id: "V29",
        text: "The app downloads news, recordings and language data from data.vuurtoren.app, and this website gets the story and the news of the day from there. Like any website, that server sees your IP address.",
      },
      {
        id: "V30",
        text: "That server, this website and the browser app go through Cloudflare, so Cloudflare sees your IP address too. The app itself comes from GitHub or Google Play.",
      },
      {
        id: "V65",
        p: true,
        text: "The app on a computer and the Android app from GitHub ask GitHub for new versions, and on Android you can turn that off.",
      },
      {
        id: "V31",
        fold: true,
        text: "The app on a computer asks GitHub every time it starts. The Android app from GitHub asks once a day. To stop that on Android, open Settings → Data → Advanced and turn off Tell me about new versions. GitHub sees your IP address each time the app asks.",
      },
      {
        id: "V68",
        p: true,
        text: "On Linux, the button Download SyntaxDot gets a program from GitHub that finds the structure of a sentence.",
      },
    ],
  },
  {
    id: "delete-your-data",
    title: "Delete your data",
    rows: [
      {
        id: "V34",
        text: "Deleting the app deletes its data on the phone. On a computer, open Settings → Data to see where the file with your words, texts and progress is, and delete that file. Your AI key, your feedback and the pages of textbooks are in the folders named app.vuurtoren.desktop, so delete those too. In a browser, delete the website data of app.vuurtoren.app. Synced data stays in the place you chose until you delete it there.",
      },
      {
        id: "V69",
        p: true,
        text: "When you restore a backup on a computer, your old data file stays beside the new one, so delete the old file too.",
      },
      {
        id: "V70",
        p: true,
        text: "Your computer keeps the key for sync in its own password store, such as Keychain on a Mac, or in the app's folder. Press Stop syncing before you delete the app, and the key is deleted too.",
      },
      // 0.5.0 moved the button to This app, on the first page of Settings. Accepted with Settings → Data.
      {
        id: "V35",
        p: true,
        text: "If you want us to delete feedback, open Settings in the app and press Send feedback, because we can then see which messages are yours. Do this before you delete the app. If you used the form on this site, write to pavlo@vuurtoren.app.",
      },
      { id: "V36", p: true, text: "If you have a question, write to pavlo@vuurtoren.app." },
    ],
  },
];

/** The paragraphs of a part, each a list of rows: the open ones, or the ones behind its fold. */
export function paragraphs(part, { fold = false, live = NEW_FEEDBACK_SERVER } = {}) {
  const out = [];
  for (const row of part.rows) {
    if (Boolean(row.fold) !== fold || (row.server && (row.server === "new") !== live)) continue;
    if (row.p || !out.length) out.push([row]);
    else out.at(-1).push(row);
  }
  return out;
}
