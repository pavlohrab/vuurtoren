// Looks up the proof of each sentence of the privacy page in the code. Run it on the code of a release:
//   node site/src/privacy-proof.mjs [<the app's repository>] [<the repository of the new feedback server>]
// A proof is [file, text on a line, what it shows]. { today, new } is for the two feedback servers.
// ["paths", /pattern/, what it shows, "none"] proves that nothing like it is there. A line without a text is a page
// of another company, to read by hand. V36 and V37, the owner's address and name, are his to check, and so is
// a tracker that Cloudflare adds (V38). V66 is Cloudflare's own rule for the free plan (D1 Time Travel).
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NEW_FEEDBACK_SERVER, PARTS } from "./privacy-text.mjs";

export const PROOF = {
  V67: [
    [
      "apps/web/src/sync/connect.ts",
      "? { code: link.code, name: label, wait: true }",
      "the name goes along",
    ],
    ["apps/web/src/services/liveSync.ts", "devices: s?.devices ?? [],", "the list"],
  ],
  V68: [
    ["apps/web/src/screens/settings/ServerStatus.tsx", "Download SyntaxDot", "the button"],
    [
      "server/nlp/src/vuurtoren_nlp/syntaxdot_get.py",
      "https://github.com/tensordot/syntaxdot/releases/download/",
      "from GitHub",
    ],
  ],
  V69: [
    ["apps/desktop/src-tauri/src/db.rs", "`vuurtoren.sqlite.before-restore`", "the old file stays"],
  ],
  V70: [
    [
      "apps/desktop/src-tauri/src/keys.rs",
      "the macOS Keychain, the Windows Credential Manager",
      "the password store",
    ],
    [
      "apps/desktop/src-tauri/src/keys.rs",
      "the key goes to a file in the app's data folder",
      "or the app's folder",
    ],
    ["apps/web/src/services/liveSync.ts", "await keys.forget();", "Stop syncing deletes it"],
  ],
  V1: [
    [
      "apps/web/src/screens/settings/DataSettings.tsx",
      "are stored in one file on this computer",
      "on a computer",
    ],
    ["apps/web/src/screens/settings/DataSettings.tsx", "are stored on this phone", "on a phone"],
    [
      "apps/web/src/screens/settings/DataSettings.tsx",
      "are stored in this browser",
      "in a browser",
    ],
  ],
  V38: [
    [
      ["apps", "packages"],
      "googletagmanager|google-analytics|gtag\\(|cloudflareinsights|plausible\\.io|matomo|posthog|@sentry|sentry\\.io|firebase-analytics|firebase-crashlytics|mixpanel|amplitude",
      "no tracker and no crash reporter in the app",
      "none",
    ],
    [
      ["site"],
      "googletagmanager|google-analytics|gtag\\(|cloudflareinsights|plausible\\.io|matomo|posthog|@sentry|sentry\\.io|firebase-analytics|firebase-crashlytics|mixpanel|amplitude",
      "nor on the website",
      "none",
    ],
  ],
  V2: [
    [
      "apps/web/src/services/liveSettings.ts",
      "const importNlp = async",
      "a phone sends a new text away",
    ],
    ["apps/web/src/feedback/feedback.ts", "`${urlBase()}/v1/report`", "feedback leaves the device"],
  ],
  V39: [
    [
      "apps/web/src/feedback/feedback.ts",
      '"https://issue.vuurtoren.app"',
      "feedback goes over https",
    ],
    ["site/about.js", "https://issue.vuurtoren.app/v1/contact", "the form goes over https"],
    [
      "apps/desktop/src-tauri/gen/android/app/build.gradle.kts",
      'manifestPlaceholders["usesCleartextTraffic"] = "false"',
      "the Android release refuses other connections",
    ],
  ],
  V13: [
    [
      "apps/web/src/services/liveSettings.ts",
      "The language server for adding a text: the paired computer's on a phone",
      "where a phone sends a new text",
    ],
    [
      "apps/web/src/services/liveSettings.ts",
      'return { where: "none", url, fetch }',
      "a phone has no program of its own for this",
    ],
    [
      "server/nlp/src/vuurtoren_nlp/routes/imports.py",
      '@router.post("/extract/pdf"',
      "the PDF is read there",
    ],
    [
      "apps/desktop/src-tauri/src/sidecar.rs",
      "http://127.0.0.1:{}",
      "a computer has its own program for it",
    ],
    [
      "server/nlp/src/vuurtoren_nlp/app.py",
      'os.environ.get("VUURTOREN_CORS_ORIGINS", "http://localhost:5173")',
      "the server prepares texts only for this browser address, so not for app.vuurtoren.app",
    ],
    [
      "server/nlp/src/vuurtoren_nlp/app.py",
      'allow_headers=["Content-Type"]',
      "and it doesn't accept the sign-in that the browser app sends along",
    ],
    [
      "deploy/web.Dockerfile",
      "not served here",
      "the server has no app of its own to open in a browser",
    ],
    ["docs/guide/self-host.md", "Run your own Vuurtoren server", "what your own server is"],
  ],
  V14: [
    [
      "apps/web/src/services/liveSettings.ts",
      "serverLanguageServer && s.analyseOnServer !== false",
      "on unless you turn it off",
    ],
    [
      "apps/web/src/screens/settings/devices/DevicesAdvanced.tsx",
      "Analyze texts on your server",
      "the switch",
    ],
    [
      "apps/web/src/screens/settings/devices/DevicesAdvanced.tsx",
      'label="Advanced"',
      "it stands under Advanced",
    ],
    [
      "apps/web/src/screens/settings/places.ts",
      'analyseOnServer: { section: "devices", fold: "advanced" }',
      "on the page Your devices",
    ],
    ["apps/web/src/screens/settings/places.ts", 'devices: "Your devices"', "the name of that page"],
  ],
  V15: [
    [
      "apps/web/src/services/liveSync.ts",
      "computer (a phone linked to its computer asks it only to add texts",
      "a phone doesn't send its computer words and sentences while you read",
    ],
    [
      "server/nlp/src/vuurtoren_nlp/routes/text.py",
      '@router.post("/analyze/text"',
      "the server gets the readable text",
    ],
    [
      "packages/nlp-client/src/client.ts",
      "`/speech?text=${encodeURIComponent(text)}",
      "a sentence to read aloud",
    ],
    [
      "apps/web/src/services/livePairs.ts",
      "(await deps.nlp()).pairs(items)",
      "sentences while you read",
    ],
    ["packages/nlp-client/src/client.ts", 'this.practiceBatched("/forms"', "words for Practice"],
    [
      "apps/web/src/App.tsx",
      "installOwnVoice(services.ownVoice",
      "Vuurtoren's own voice, when a computer has none",
    ],
  ],
  V16: [
    [
      "apps/desktop/src-tauri/src/sidecar.rs",
      "VUURTOREN_COURSE_CACHE_DIR",
      "the folder on the computer",
    ],
    [
      "server/nlp/src/vuurtoren_nlp/course.py",
      'path.with_suffix(".webp").write_bytes(preview)',
      "the small picture",
    ],
    [
      "server/nlp/src/vuurtoren_nlp/course.py",
      "preview = preview_webp(page_img, COURSE_PREVIEW_LONG_SIDE",
      "only for a page with doubtful words",
    ],
    [
      "server/nlp/src/vuurtoren_nlp/course.py",
      'tmp.write_text(json.dumps(body), "utf-8")',
      "the text",
    ],
    [
      ["server/nlp/src/vuurtoren_nlp/course.py"],
      "unlink|rmtree|os\\.remove",
      "nothing deletes them by itself",
      "none",
    ],
  ],
  V32: [
    [
      "server/nlp/src/vuurtoren_nlp/routes/imports.py",
      "return UrlExtraction(**extract_from_url(req.url))",
      "the server or the computer opens the page",
    ],
    ["server/nlp/src/vuurtoren_nlp/extract_url.py", "Fetch a web page safely", "how"],
    [
      "server/nlp/src/vuurtoren_nlp/extract_url.py",
      '"User-Agent": "VuurtorenReader/1.0',
      "the website sees who asks",
    ],
  ],
  V17: [
    [
      "packages/db/src/sync/place.ts",
      'export type PlaceKind = "server" | "computer" | "folder" | "webdav"',
      "the four places",
    ],
    ["packages/db/src/sync/crypto.ts", "AES-256-GCM key", "every file is encrypted"],
    [
      "packages/db/src/sync/crypto.ts",
      "passphrase (Argon2id), one by a recovery key",
      "what opens it",
    ],
    [
      "packages/db/src/sync/crypto.ts",
      "passphrase (`null`: a computer starting sync for its own phone) only the recovery key locks it;",
      "a passphrase may not be set",
    ],
  ],
  V18: [
    [
      "apps/web/src/services/liveTexts.ts",
      "const photo = blobOf((await scanner.photo(scan.id, n, READ_SIDE)).src)",
      "the photo of each page, which is sent on the next lines",
    ],
    [
      "apps/web/src/services/liveSettings.ts",
      "const importNlp = async",
      "to the paired computer or the server",
    ],
  ],
  V19: [
    [
      "apps/web/src/services/liveTexts.ts",
      "if (!opts.careful || !careful || !opts.review) return {}",
      "nothing goes to the AI without the tick",
    ],
    [
      "apps/web/src/services/liveTexts.ts",
      "outcome = await careful(page",
      "with the tick, each page goes",
    ],
  ],
  V20: [
    [
      "server/nlp/src/vuurtoren_nlp/errors.py",
      "await file.close()",
      "the upload is closed at once",
    ],
    ["server/nlp/src/vuurtoren_nlp/routes/imports.py", "nothing is written to", "read in memory"],
    ["server/nlp/src/vuurtoren_nlp/routes/imports.py", "del photo, img, read", "and dropped"],
    [
      "apps/web/src/services/liveTexts.ts",
      "?.discard(input.scan.id)",
      "the phone deletes them when the text is in",
    ],
    [
      "apps/web/src/screens/Import.tsx",
      "Leaving the check screen for good: the scan is removed from the phone",
      "or when you delete the scan",
    ],
  ],
  V21: [
    [
      "apps/desktop/src-tauri/gen/android/app/build.gradle.kts",
      "play-services-mlkit-document-scanner",
      "Google's scanner",
    ],
    [
      "apps/desktop/src-tauri/gen/android/app/build.gradle.kts",
      "com.google.mlkit:text-recognition",
      "Google's text recognition, on the phone",
    ],
    [
      "https://developers.google.com/ml-kit/terms",
      null,
      "“ML Kit does not send that data and the resultant outputs to Google servers”, and the usage data that it does send",
    ],
    [
      "https://developers.google.com/ml-kit/android-data-disclosure",
      null,
      "which data about the device. This page doesn't name the document scanner.",
    ],
  ],
  V22: [
    [
      "apps/web/src/services/live.ts",
      "canListen: () => androidListenAvailable()",
      "only an Android phone gets the exercise",
    ],
    [
      "apps/web/src/platform/androidListen.ts",
      "if (!bridge) return false",
      "everywhere else it is off",
    ],
    [
      "packages/core/src/practice/lesson.ts",
      'if (kind === "say" && !speaking) continue',
      "without it, no lesson has the exercise",
    ],
    [
      "apps/desktop/src-tauri/gen/android/app/src/main/java/app/vuurtoren/MainActivity.kt",
      "SpeechRecognizer.createSpeechRecognizer(this)",
      "the phone's own recognition",
    ],
    [
      "apps/desktop/src-tauri/gen/android/app/src/main/java/app/vuurtoren/MainActivity.kt",
      "RecognizerIntent.EXTRA_PREFER_OFFLINE, true",
      "the app asks for offline, the phone decides",
    ],
  ],
  V43: [
    [
      "apps/web/src/exam/recorder.ts",
      "stored or uploaded; the caller makes an object URL",
      "memory only",
    ],
    [
      "apps/web/src/screens/exam/SpeakingSession.tsx",
      "Audio lives only in memory: release it when the session ends",
      "gone when you leave",
    ],
    [
      "apps/web/src/screens/exam/SpeakingSession.tsx",
      "answer: transcript,",
      "the AI gets what you typed",
    ],
  ],
  V44: [
    [
      ["apps/web/src/screens/Converse.tsx"],
      "getUserMedia|MediaRecorder|androidListen|SpeechRecogni|\\.listening|onHear",
      "no microphone in Talk",
      "none",
    ],
    [
      "apps/web/src/services/liveAI.ts",
      "async sendConversationMessage(id, text)",
      "a message is text",
    ],
  ],
  V45: [
    [
      "apps/web/src/feedback/feedback.ts",
      'form.set("voice", files.voice',
      "the voice note is sent",
    ],
    [
      ["apps/web/src/services/", "apps/web/src/exam"],
      "issue\\.vuurtoren\\.app|v1/report",
      "nothing else in Practice, Exam or Talk goes to us",
      "none",
    ],
  ],
  V23: [
    [
      "apps/desktop/src-tauri/gen/android/app/src/main/java/app/vuurtoren/MainActivity.kt",
      "tts = TextToSpeech(this)",
      "the voice of the phone",
    ],
    [
      "apps/web/src/audio/play.ts",
      "new SpeechSynthesisUtterance(text)",
      "the voice of the browser or the computer",
    ],
  ],
  V24: [
    [
      "apps/web/src/services/liveAI.ts",
      "const inner = createProvider(config, deps.fetch)",
      "straight from the device",
    ],
    [
      "apps/web/src/services/liveAI.ts",
      "return explainSentence(await provider(), sentence",
      "a sentence",
    ],
    ["apps/web/src/services/liveAI.ts", "async aiSimplify(text)", "a page"],
    ["apps/web/src/services/liveAI.ts", "const result = await runTurn(", "Talk"],
    [
      "apps/web/src/services/liveAI.ts",
      "checkInTime(await provider(), ask, left)",
      "Practice, without your words",
    ],
    [
      "apps/web/src/services/liveAI.ts",
      "return examFeedback(await provider(), input)",
      "Exam, without your words",
    ],
    [
      "apps/web/src/services/liveAI.ts",
      "knownLemmas: selectKnownLemmas(words, c.topic, 300)",
      "some of your words",
    ],
    [
      "packages/ai/src/tasks.ts",
      "The learner knows about ${opts.vocabEstimate} Dutch words",
      "how many you know",
    ],
    ["packages/ai/src/keystore.ts", "storage.setItem(PREFIX + provider", "the key, on the device"],
    [
      "apps/web/src/services/liveAI.ts",
      "const topic = input.topic.trim();",
      "the topic of a story",
    ],
    [
      "apps/web/src/services/liveAI.ts",
      "...(input.style ? { style: input.style } : {}),",
      "its notes",
    ],
    [
      "apps/web/src/services/liveAI.ts",
      "repo.unitWords(courseId, unitN),",
      "words from a course unit",
    ],
  ],
  V25: [
    [
      "apps/web/src/services/liveExtras.ts",
      "const sentences = await withAI(client, text.content, text.tokens, x.sentences)",
      "the sentences go",
    ],
    [
      "apps/web/src/services/liveExtras.ts",
      "Sent once: a failure, an empty answer or a closed app",
      "once",
    ],
    [
      "apps/web/src/services/liveExtras.ts",
      ".filter(([sent]) => !fromAI.has(sent))",
      "sentences that already have their English are left out",
    ],
    [
      "apps/web/src/services/liveSettings.ts",
      "{ translationSourceSince: Date.now() }",
      "from then on",
    ],
  ],
  V26: [
    [
      "apps/web/src/services/liveExtras.ts",
      "t.createdAt >= since && !/^(story|news|course):/",
      "what is left out",
    ],
  ],
  V27: [
    [
      "apps/web/src/screens/Import.tsx",
      "const [careful, setCareful] = useState(false)",
      "off until you tick it",
    ],
    [
      "apps/web/src/screens/Import.tsx",
      "The page photos and the text we read go to {carefulStatus.provider}",
      "what goes",
    ],
    [
      "apps/web/src/services/liveAI.ts",
      "return correctPage(await provider(true), page, opts)",
      "from the device to the provider",
    ],
  ],
  V52: [
    [
      "apps/web/src/services/liveExtras.ts",
      "const sentences = await withAI(client, text.content, text.tokens, x.sentences)",
      "English from AI sends the sentences",
    ],
    [
      "apps/web/src/services/liveAI.ts",
      "return correctPage(await provider(true), page, opts)",
      "the tick sends the photo and its text",
    ],
  ],
  V28: [
    ["packages/mcp-tools/src/register.ts", '"get_known_words"', "words"],
    ["packages/mcp-tools/src/register.ts", '"get_text"', "texts"],
    ["packages/mcp-tools/src/register.ts", '"get_unit"', "courses"],
    ["packages/mcp-tools/src/register.ts", '"save_text"', "a new text"],
    [
      "packages/mcp-tools/src/register.ts",
      '"suggest_words_for_anki"',
      "new words, which you confirm",
    ],
    ["apps/mcp/src/server.ts", '"add_to_anki"', "a new card, when you ask for it"],
    [
      "apps/web/src/screens/settings/ClaudeCodeSettings.tsx",
      "Without an API key, Claude Code and Claude Desktop can use Vuurtoren with your Claude",
      "the two apps of Anthropic that can connect",
    ],
    [
      "https://code.claude.com/docs/en/data-usage",
      null,
      "“To interact with the LLM, Claude Code sends data over the network. This data includes all user prompts and model outputs.” Anthropic's page is about Claude Code.",
    ],
  ],
  V4: [
    ["apps/web/src/feedback/feedback.ts", "version: appVersionLabel()", "version"],
    ["apps/web/src/feedback/feedback.ts", '"Android 15, Pixel 8", "Linux, desktop app"', "device"],
    [
      "apps/web/src/feedback/feedback.ts",
      "...(name ? { name } : {})",
      "a name only if there is one",
    ],
    [
      "apps/web/src/feedback/FeedbackSheet.tsx",
      'draft?.noScreen ? "none" : "window"',
      "the picture goes by default",
    ],
    [
      "apps/web/src/feedback/FeedbackSheet.tsx",
      "useState(draft?.withErrors ?? true)",
      "the errors go by default",
    ],
    [
      "apps/web/src/feedback/FeedbackSheet.tsx",
      "useState<Blob | null>(draft?.voice ?? null)",
      "no voice note by default",
    ],
  ],
  V53: [
    [
      "server/feedback/src/index.ts",
      "const ip = await addressHash(",
      "the code from the IP address",
    ],
    [
      "apps/web/src/feedback/FeedbackSheet.tsx",
      "const logText = [reading ?",
      "the facts about the text, only while you read",
    ],
  ],
  V48: [
    ["apps/web/src/feedback/FeedbackSheet.tsx", 'onClick={() => setMode("none")}', "the picture"],
    ["apps/web/src/feedback/FeedbackSheet.tsx", "nlpLog && withLog ? await nlpLog()", "the log"],
    [
      "apps/web/src/feedback/FeedbackSheet.tsx",
      "withErrors: withErrors && lastError !== undefined",
      "the errors",
    ],
  ],
  V42: [
    [
      "apps/web/src/feedback/capture.ts",
      "export async function pictureAround",
      "the picture of that part",
    ],
    ["apps/web/src/feedback/capture.ts", ".slice(0, 60)", "the name can be the text on it"],
  ],
  V7: [
    [
      "apps/web/src/feedback/feedback.ts",
      '"https://issue.vuurtoren.app"',
      "the address of our program at Cloudflare",
    ],
    ["server/feedback/README.md", "Cloudflare", "it runs there"],
    [
      {
        today: "server/feedback/src/index.ts",
        new: "server/feedback/src/sent.ts",
      },
      {
        today: "https://api.telegram.org/bot",
        new: "https://api.telegram.org/bot",
      },
      "Telegram",
    ],
    [
      "apps/web/src/feedback/feedback.ts",
      "export async function fetchReplies",
      "the answers come to the app",
    ],
  ],
  V64: [
    [
      "server/feedback/src/index.ts",
      "@cf/openai/whisper",
      "a voice note becomes text at Cloudflare",
    ],
    ["apps/web/src/feedback/feedback.ts", 'return "kept"', "kept without internet"],
    ["apps/web/src/feedback/FeedbackSheet.tsx", "window.setInterval(ask, 60_000)", "every minute"],
    [
      "apps/web/src/feedback/FeedbackSheet.tsx",
      'if (document.visibilityState !== "visible") return',
      "while it is on your screen",
    ],
    ["apps/web/src/feedback/feedback.ts", "if (!id) return []", "only after the first feedback"],
    [
      "apps/web/src/feedback/feedback.ts",
      "/v1/replies?to=${encodeURIComponent(id)}",
      "the number gets the answers for this device",
    ],
  ],
  V8: [
    [
      {
        today: "server/feedback/src/index.ts",
        new: "server/feedback/src/sent.ts",
      },
      {
        today: "const before = Date.now() - 90 * 86_400_000",
        new: "const cloudflareAge = () => Date.now() - 90 * DAY",
      },
      "90 days",
    ],
    [
      {
        today: "server/feedback/src/index.ts",
        new: "server/feedback/src/sent.ts",
      },
      {
        today: "DELETE FROM reports WHERE created < ?",
        new: "DELETE FROM reports WHERE id IN",
      },
      "the message",
    ],
    [
      {
        today: "server/feedback/src/index.ts",
        new: "server/feedback/src/sent.ts",
      },
      {
        today: "await env.FILES.delete(",
        new: "await env.FILES?.delete(",
      },
      "the files",
    ],
  ],
  V62: [
    [
      ["server/feedback/src/index.ts"],
      "deleteMessage|deleteForumTopic",
      "nothing deletes in Telegram",
      "none",
    ],
  ],
  V56: [
    [
      "server/feedback/src/logic.ts",
      'crypto.subtle.digest("SHA-256", data)',
      "the code is made with SHA-256 and a secret of our server",
    ],
    ["server/feedback/src/index.ts", "LIMITS.perHour)", "against too many messages"],
    [
      {
        today: "server/feedback/src/index.ts",
        new: "server/feedback/src/sent.ts",
      },
      {
        today: "DELETE FROM reports WHERE created < ?",
        new: "DELETE FROM reports WHERE id IN",
      },
      "it goes with the message after 90 days",
    ],
    [
      "server/feedback/src/index.ts",
      "INSERT INTO contacts (created, ip, name, email, message)",
      "the form does the same",
    ],
  ],
  V9: [
    [
      "server/feedback/src/index.ts",
      "INSERT INTO testers (device, name, topic, created)",
      "the name and the number",
    ],
    [["server/feedback/src/"], "DELETE FROM testers", "nothing deletes them", "none"],
  ],
  V11: [
    ["server/feedback/src/logic.ts", "export function issueBody", "what is in the issue"],
    ["server/feedback/src/logic.ts", "`Screen: ${report.screen}`", "the full address"],
    ["server/feedback/src/logic.ts", "[`Pointed at: ${report.picked}`]", "the name of the part"],
    ["server/feedback/src/logic.ts", "Voice note: ${transcript}", "the text of the voice note"],
    ["server/feedback/src/logic.ts", "No name, no email, no picture", "what is left out"],
    ["apps/web/src/router.tsx", "/talk?words=a,b&topic=", "an address with words"],
    ["apps/web/src/router.tsx", "&q=&word=<key>", "an address with a search"],
  ],
  V54: [
    ["server/feedback/src/logic.ts", "export function issueBody", "what is in the issue"],
    ["server/feedback/src/logic.ts", "`Screen: ${report.screen}`", "the full address"],
    ["server/feedback/src/logic.ts", "[`Pointed at: ${report.picked}`]", "the name of the part"],
    ["server/feedback/src/logic.ts", "Voice note: ${transcript}", "the text of the voice note"],
    ["server/feedback/src/logic.ts", "No name, no email, no picture", "what is left out"],
    ["apps/web/src/router.tsx", "/talk?words=a,b&topic=", "an address with words"],
    ["apps/web/src/router.tsx", "&q=&word=<key>", "an address with a search"],
  ],
  V12: [
    ["site/about.js", "https://issue.vuurtoren.app/v1/contact", "the form"],
    [
      {
        today: "server/feedback/src/index.ts",
        new: "server/feedback/src/index.ts",
      },
      {
        today: "text: contactMessage(c)",
        new: "const text = contactMessage(c)",
      },
      "Telegram gets it",
    ],
    ["server/feedback/src/logic.ts", "Answer by email.", "the answer goes by email"],
  ],
  V61: [
    [
      "server/feedback/src/index.ts",
      "INSERT INTO contacts (created, ip, name, email, message)",
      "kept at Cloudflare",
    ],
    [
      {
        today: "server/feedback/src/index.ts",
        new: "server/feedback/src/sent.ts",
      },
      {
        today: "DELETE FROM contacts WHERE created < ?",
        new: "DELETE FROM contacts WHERE created <= ?",
      },
      "90 days, as feedback",
    ],
  ],
  V29: [
    ["apps/web/src/services/news.ts", "https://data.vuurtoren.app", "news"],
    [
      "apps/desktop/src-tauri/src/audio.rs",
      'None => "https://data.vuurtoren.app"',
      "recordings on a phone",
    ],
    [
      "apps/desktop/src-tauri/src/dictionary.rs",
      'None => "https://data.vuurtoren.app"',
      "language data on a phone",
    ],
    [
      "server/nlp/src/vuurtoren_nlp/packs.py",
      'DEFAULT_PACKS_BASE = "https://data.vuurtoren.app"',
      "both on a computer",
    ],
    [
      "apps/web/src/services/stories.ts",
      "content/stories/stories.json",
      "the stories are inside the app",
    ],
    ["site/today.js", "https://data.vuurtoren.app/news/nl/today.json", "this website too"],
  ],
  V30: [
    [".github/workflows/demo.yml", "pages deploy apps/web/dist", "the browser app"],
    ["site/README.md", "Cloudflare", "this website"],
    ["deploy/data-host/compose.yml", "point a Cloudflare Tunnel hostname at", "data.vuurtoren.app"],
    ["docs/guide/install.md", "Google Play", "the app itself"],
    ["docs/guide/install.md", "Vuurtoren-android.apk", "or from GitHub"],
  ],
  V65: [
    [
      "apps/desktop/src-tauri/src/desktop.rs",
      "https://github.com/pavlohrab/Vuurtoren/releases/latest/download/latest.json",
      "a computer asks GitHub",
    ],
    [
      "apps/desktop/src-tauri/src/desktop.rs",
      "Look for an update once per start",
      "at every start",
    ],
    [
      "apps/web/src/updates.ts",
      "https://api.github.com/repos/pavlohrab/Vuurtoren/releases/latest",
      "the Android app asks GitHub",
    ],
    [
      "apps/web/src/updates.ts",
      'currentDevice().kind === "android" && APP_STORE === ""',
      "only the app from GitHub",
    ],
    ["apps/web/src/updates.ts", "now - state.checkedAt >= DAY", "once a day"],
    ["apps/web/src/screens/library/UpdateCard.tsx", "Tell me about new versions", "the setting"],
  ],
  V31: [
    [
      "apps/desktop/src-tauri/src/desktop.rs",
      "https://github.com/pavlohrab/Vuurtoren/releases/latest/download/latest.json",
      "a computer asks GitHub",
    ],
    [
      "apps/desktop/src-tauri/src/desktop.rs",
      "Look for an update once per start",
      "at every start",
    ],
    [
      "apps/web/src/updates.ts",
      "https://api.github.com/repos/pavlohrab/Vuurtoren/releases/latest",
      "the Android app asks GitHub",
    ],
    [
      "apps/web/src/updates.ts",
      'currentDevice().kind === "android" && APP_STORE === ""',
      "only the app from GitHub",
    ],
    ["apps/web/src/updates.ts", "now - state.checkedAt >= DAY", "once a day"],
    ["apps/web/src/screens/library/UpdateCard.tsx", "Tell me about new versions", "the setting"],
    ["apps/web/src/screens/settings/places.ts", 'data: "Data"', "the page Data"],
    [
      "apps/web/src/screens/settings/data/DataAdvanced.tsx",
      "<UpdateSetting",
      "the setting stands under Advanced there",
    ],
  ],
  V34: [
    [
      "packages/db/src/sync/place.ts",
      'export type PlaceKind = "server" | "computer" | "folder" | "webdav"',
      "the four places for synced data",
    ],
    [
      "apps/desktop/src-tauri/gen/android/app/src/main/AndroidManifest.xml",
      'android:allowBackup="false"',
      "Android keeps no copy",
    ],
    ["docs/phones.md", "Deleting the app deletes its data on the phone", "the docs say the same"],
    [
      "packages/ai/src/keystore.ts",
      "storage.setItem(PREFIX + provider",
      "the AI key is in the app's own storage",
    ],
    [
      "apps/web/src/feedback/feedback.ts",
      'const MINE = "vuurtoren.feedback.mine"',
      "the feedback too",
    ],
    [
      "apps/desktop/src-tauri/src/sidecar.rs",
      'l.cache_dir.join("course")',
      "the pages of course books",
    ],
    [
      "apps/desktop/src-tauri/tauri.conf.json",
      '"identifier": "app.vuurtoren.desktop"',
      "the name of the folders",
    ],
    [
      "apps/web/src/desktop/DesktopData.tsx",
      'data-testid="data-file-path"',
      "Data shows where the file is",
    ],
    [
      "apps/web/src/screens/settings/DataSettings.tsx",
      "<DesktopDataFile file={data.file} />",
      "on the page Data",
    ],
  ],
  V35: [
    ["apps/web/src/feedback/feedback.ts", "replyTo: replyId()", "feedback has a random number"],
    [["apps/web/src/feedback/feedback.ts"], "email", "and no email address", "none"],
    [
      "apps/web/src/feedback/feedback.ts",
      "localStorage.setItem(REPLY_ID, made)",
      "the number is kept in the app only",
    ],
    [
      "apps/desktop/src-tauri/gen/android/app/src/main/AndroidManifest.xml",
      'android:allowBackup="false"',
      "and Android keeps no copy of it",
    ],
    ["apps/web/src/feedback/FeedbackSheet.tsx", 'label="Send feedback"', "the row in Settings"],
    [
      "apps/web/src/screens/settings/ThisApp.tsx",
      "<FeedbackRow />",
      "it stands under This app, on the first page",
    ],
  ],
  V41: [
    [
      "apps/web/src/services/liveSettings.ts",
      "DEMO_SITE && (url === DEFAULT_NLP_URL",
      "the browser app without the address of a server",
    ],
    [
      "apps/web/src/services/liveSettings.ts",
      "Promise.reject(new Error(NO_LANGUAGE_SERVER))",
      "its requests fail before anything is sent",
    ],
    [
      "apps/web/src/services/liveSettings.ts",
      'if (demo) return { where: "alone", url, fetch }',
      "all of them use that",
    ],
  ],
  V60: [
    [
      "apps/web/src/feedback/FeedbackSheet.tsx",
      "select: (s) => screenName(s.location.pathname)",
      "the name of the screen goes, not its address",
    ],
    [
      "apps/web/src/feedback/screenName.ts",
      'FIRST_PART.get(first) ?? "Other"',
      "only names from a fixed list",
    ],
  ],
  V47: [
    [
      "apps/web/src/feedback/FeedbackSheet.tsx",
      "useState(draft?.withLog ?? true)",
      "the log goes by default",
    ],
    [
      "apps/desktop/src-tauri/src/desktop.rs",
      "pub fn nlp_log",
      "the last 200 KB, only on a computer",
    ],
    [
      "server/nlp/tests/test_sidecar_log.py",
      "def test_",
      "a test holds that no request is in the log",
    ],
  ],
  V6: [
    [
      "apps/web/src/screens/reader/useTextFacts.ts",
      "setReadingFacts({",
      "the facts, from here down",
    ],
    [
      "apps/web/src/screens/reader/useTextFacts.ts",
      "highlighted: plan.introduce.length",
      "the marked words",
    ],
    [
      "apps/web/src/feedback/FeedbackSheet.tsx",
      "Facts about the text you are reading",
      "the button to leave them out",
    ],
    [
      "apps/web/src/feedback/FeedbackSheet.tsx",
      "overText && withReading ? readingFacts() : null",
      "without it they are not read",
    ],
  ],
  V49: [
    ["server/feedback/src/logic.ts", "export function issueBody", "what is in the issue"],
    [
      "server/feedback/src/logic.ts",
      "No name, no email, no picture, no address and",
      "what is left out",
    ],
    [
      "server/feedback/src/index.ts",
      'if (what === "public")',
      "it is public only after the owner has read it",
    ],
  ],
  V55: [
    [
      "server/feedback/src/logic.ts",
      "`Screen: ${issueScreen(report.screen)}`",
      "only the name of the screen, also from an older app",
    ],
    [
      "server/feedback/src/logic.ts",
      "report.errors.map(withoutQuoted)",
      "the errors, without what they quote",
    ],
  ],
  V57: [
    ["server/feedback/src/sent.ts", "const telegramAge = () => Date.now() - 89 * DAY", "89 days"],
    ["server/feedback/src/sent.ts", '"deleteMessages"', "the messages"],
    ["server/feedback/src/sent.ts", '"deleteForumTopic"', "the topics"],
  ],
  V10: [
    [
      "server/feedback/src/sent.ts",
      "DELETE FROM testers WHERE device IN",
      "the name and the number go",
    ],
    [
      "server/feedback/src/sent.ts",
      "SELECT 1 FROM replies WHERE reply_to = t.device",
      "not while an answer is there",
    ],
    [
      "server/feedback/src/sent.ts",
      "SELECT 1 FROM sent WHERE device = t.device AND created > ?2",
      "or a younger message",
    ],
  ],
};

const here = fileURLToPath(new URL("../..", import.meta.url));
const [app = here, feedback = app] = process.argv.slice(2).map((d) => resolve(d));
const which = NEW_FEEDBACK_SERVER ? "new" : "today";
let bad = 0;
const say = (id, ok, text) => {
  if (!ok) bad++;
  console.log(`${ok ? "ok  " : "GONE"} ${id} ${text}`);
};
for (const { id, server } of PARTS.flatMap((p) => p.rows)) {
  if (!PROOF[id]) console.log(`look ${id} no line in the code shows this`);
  for (const [files, text, shows, none] of PROOF[id] ?? []) {
    if (text === null) {
      console.log(`look ${id} ${shows}: ${files}`);
      continue;
    }
    // The other server's sentences are proved in its own code.
    const at = server ?? which;
    const pick = (v) => (v && typeof v === "object" && !Array.isArray(v) ? v[at] : v);
    const [paths, words] = [[pick(files)].flat(), pick(text)];
    const own = paths[0].startsWith("site");
    const root = own
      ? here
      : at === "new" && paths[0].startsWith("server/feedback")
        ? feedback
        : app;
    if (none) {
      let hits = "";
      try {
        hits = execFileSync(
          "git",
          [
            "-C",
            root,
            "grep",
            "-nE",
            words,
            "--",
            ...paths,
            ":!*.test.*",
            ":!site/src/privacy-proof.mjs",
          ],
          { encoding: "utf8" },
        );
      } catch (e) {
        if (e.status !== 1) throw e;
      }
      say(id, !hits, `${shows}: ${hits.trim() || "nothing found in " + paths.join(", ")}`);
      continue;
    }
    let line = 0;
    try {
      line =
        readFileSync(join(root, paths[0]), "utf8")
          .split("\n")
          .findIndex((l) => l.includes(words)) + 1;
    } catch {
      // The file is gone.
    }
    say(id, line, `${shows}: ${paths[0]}:${line || words}`);
  }
}
console.log(bad ? `${bad} proofs are gone` : "ok: every proof is there");
process.exitCode = bad ? 1 : 0;
