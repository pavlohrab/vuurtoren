// The Android beta: the three steps on Google Play beside the app, then the APK and where feedback goes.
import * as A from "./app/screens.mjs";
import * as T from "./app/screens2.mjs";
import { REL, btn, header, footer, main, band, phone } from "./parts.mjs";

// The line V51 of the privacy text.
const GROUP =
  "If you join the testers' group on Google, we can see the name and email address of your Google account.";
const step = (n, t, p, b) =>
  `<li><span class="v-num" aria-hidden="true">${n}</span><div><h3>${t}</h3>${p ? `<p>${p}</p>` : ""}</div>${b}</li>`;
// Google Play stands first. Until the app is public there it works only for testers, so every button for
// Google Play on the site leads to these steps (PLAY in parts.mjs). One filled button: the first step.
const get = `<section class="v-bt v-top" aria-labelledby="play-h"><div class="v-in"><div class="v-bt-t"><h1>Android&nbsp;beta</h1><p class="v-lead">Vuurtoren for Android is in testing on Google Play. You can also download the <a href="#apk-h">APK</a> from GitHub.</p><p class="v-bt-i">On an iPhone, Vuurtoren runs in the browser. See the <a href="#iph-h">iPhone guide</a>.</p></div>
<div class="v-bt-s"><h2 id="play-h">Three steps on Google&nbsp;Play.</h2><p>Do the steps in this order on your phone, with the Google account you use in Google Play. Please keep the app for at least two weeks.</p>
<ol class="v-rows v-go3">${step(1, "Join the group", "", btn("Join the group", "https://groups.google.com/g/vuurtoren-testers", "p"))}${step(2, "Become a tester", "Open the test page and tap Become a tester.", btn("Become a tester", "https://play.google.com/apps/testing/app.vuurtoren"))}${step(3, "Install", "", btn("Open Google Play", "https://play.google.com/store/apps/details?id=app.vuurtoren"))}</ol><p class="v-bt-n">${GROUP}</p></div>
<div class="v-bt-p">${phone(T.still(A.library(), { tab: "library" }), "The Library on an Android phone: stories for your level and your own texts")}</div></div></section>`;

const apk = band(
  "apk",
  `<div class="v-split"><h2 id="apk-h">Or download the&nbsp;APK.</h2><div><p class="v-lead">Without Google Play, install the APK from GitHub. It is the same app.</p><div class="v-act">${btn("Get the APK", REL + "Vuurtoren-android.apk")}</div><p class="v-bt-n">Your phone asks once if your browser may install apps. Allow it.</p></div></div>`,
);

const tell = `<section class="v-sec v-sec--end" aria-labelledby="fb-h"><div class="v-in v-iph v-bt-f"><div class="v-iph-p">${phone(T.feedbackSheet(T.still(A.today("nat", 0), { tab: "today" })).replace('class="sheet "', 'class="sheet " inert'), "Send feedback on a phone: a field for your message, and a picture of the screen that you can leave out")}</div><div><h2 id="fb-h">Your feedback helps.</h2><p class="v-lead">Vuurtoren is still in beta, so some things will change. If something breaks, tell me through <b>Send feedback</b> in the sidebar on a computer or <b>Settings → This app → Send feedback</b> on your phone. I reply in the same place.</p></div></div></section>`;

export const betaPage = `<div class="v" id="beta" data-page="beta">${header("beta")}${main("beta", get + apk + tell)}${footer}</div>`;
