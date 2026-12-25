// Connect: the page behind the QR code and the link of a server. An iPhone and a computer copy the link and paste it in the
// app. Android opens the link in the app by itself, so whoever sees this page there has no app yet and scans again after installing.
// connect.js finds the device and puts the link of the address in the field. Without it the page is the one for Android.
// An address without a code pairs nothing: connect.js shows the line that says where the code is, and no link.
import * as T from "./app/screens2.mjs";
import { REL, btn, header, footer, main, crop, PLAY } from "./parts.mjs";

// The example in the picture of the app.
const LINK = "https://vuurtoren.app/connect#server=https%3A%2F%2Fsync.example.nl&code=K7QMX-3RTHB",
  IN = LINK.replace("&", "&amp;");
// The app's page Connect with a pairing code, with the link in its field.
const paste = () => {
  const h = T.settingsPair(),
    f = 'value="https://sync.example.nl"';
  if (!h.includes(f)) throw new Error("not in the app's screen: " + f);
  return h.replace(f, `value="${IN}"`);
};
const path = (a) => `<p class="v-lead">Settings → Your devices → <span class="v-nw">${a}</p>`;
export const connectPage = `<div class="v" id="connect" data-page="connect" data-state="android">${header("connect", { slim: true })}${main(
  "connect",
  `<div class="v-top"><div class="v-in v-co">
<section class="v-co-0"><h1 class="v-lead">This page needs the code from your computer or your server. On your computer, open Settings → Your devices → Connect a phone and press Show the QR code. Then scan it with your phone.</h1></section>
<section class="v-co-i" aria-labelledby="co-h"><h1 id="co-h">Copy this link and paste it in&nbsp;Vuurtoren</h1><div class="v-co-c"><input readonly aria-label="Pairing link" autocomplete="off" data-co-link><button type="button" class="v-btn v-btn--p" data-co-copy>Copy the link</button><p role="status" data-co-say></p></div>
<div class="v-co-w">${path("Connect with</span> a&nbsp;pairing code")}${crop(paste(), "Connect with a pairing code in the app: the link is pasted in the field Link or server address", "v-crop--co")}</div>
<p class="v-co-n v-co-pc">If you don't have Vuurtoren on this computer yet, <a href="#dl-h">download it first</a>.</p></section>
<section class="v-co-p" aria-labelledby="co-p"><h1 id="co-p">Install Vuurtoren, then scan the code&nbsp;again</h1><div class="v-co-c">${btn("Google Play (beta)", PLAY, "p")}${btn("Get the APK", REL + "Vuurtoren-android.apk")}</div>
<div class="v-co-w"><p>After installing, open Vuurtoren and scan the code from the app. The code works for 10 minutes. After that, show a new one on your computer or your server.</p>${path(`Connect with</span> a&nbsp;pairing code → <span class="v-nw">Scan the code</span>`)}${crop(T.settingsPair(), "Connect with a pairing code in the app, with the button Scan the code", "v-crop--scn")}</div></section></div></div>`,
)}${footer}</div>`;
