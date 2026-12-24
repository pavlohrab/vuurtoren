# Install Vuurtoren

Vuurtoren is in beta. If something breaks, use the feedback button.

## On your computer

Go to the [latest release](https://github.com/pavlohrab/Vuurtoren/releases/latest) and download the
file for your computer. On Windows it's the `.exe`, on a Mac the `.dmg` (there is one for the new
Macs with an Apple chip and one for the older Intel Macs), and on Linux the `.AppImage` or the
`.deb`. Then open the file and install Vuurtoren like any other app.

The app is not signed yet, so your computer may warn you the first time. On Windows, click
**More info** and then **Run anyway**. On a Mac, close the warning, go to **System Settings →
Privacy & Security** and click **Open Anyway**. On Linux, make the AppImage executable
(`chmod +x Vuurtoren*.AppImage`) and run it.

When Vuurtoren starts for the first time, it downloads its language data, about 390 MB: the
dictionary, the example sentences, the recordings and more. For a computer without internet, take
the installer whose name starts with `Vuurtoren_offline_`, which has all of it inside.

On Linux you can make the sentence structure more exact with SyntaxDot, a better Dutch parser. In
**Settings → Data → Advanced** press **Download SyntaxDot** (about 250 MB). It needs the `zstd`
command, which most Linux systems have. You can also get it by hand, and the app uses it from its
next start:

```sh
d=~/.local/share/app.vuurtoren.desktop/nlp-data/syntaxdot && mkdir -p "$d" && cd "$d"
curl -L https://github.com/tensordot/syntaxdot/releases/download/v0.5.0/syntaxdot-v0.5.0-cpu-x86_64-linux-gnu-gcc.tar.zst | tar --zstd -x
curl -L https://github.com/tensordot/syntaxdot-models/releases/download/nl-l6-h384-20210728/nl-l6-h384-20210728.tar.gz | tar -xz
mv syntaxdot-v0.5.0-cpu-x86_64-linux-gnu-gcc bin && mv nl-l6-h384-20210728 nl
```

## On your phone

Vuurtoren works on Android. Download `Vuurtoren-android.apk` from the
[latest release](https://github.com/pavlohrab/Vuurtoren/releases/latest) on your phone and open it.
Android asks once if your browser may install apps. Allow it. Vuurtoren is also in testing on
Google Play: see the [Android beta](https://vuurtoren.app/beta.html). What the phone can do by itself is
on [On your phone](../phones.md).

On an iPhone or iPad, open [app.vuurtoren.app](https://app.vuurtoren.app) in Safari, then tap
**Share** and **Add to Home Screen**. It opens full screen from there, with the stories, your
words, reviews and practice; your data stays on the phone. To add your own texts, open your
[Vuurtoren server](self-host.md)'s address instead and install that one. Keep it on the Home
Screen: Safari may clear a website's data after seven days without a visit, but not an app's on
the Home Screen.

## The first start

Vuurtoren opens with a short story about the lighthouses on the Dutch coast. Press **Skip** to go
straight to the questions.

**Do you use Anki?** If you say **No**, Vuurtoren keeps your words and your reviews itself, and you
don't need anything else.

If you say **Yes** on a computer, you can move your decks into Vuurtoren with their review history,
or keep using Anki next to it. If you keep using Anki, you review there, and Vuurtoren has no daily
lessons. For both, keep Anki open with the
[AnkiConnect](https://ankiweb.net/shared/info/2055492159) add-on (code `2055492159`). On an Android
phone you bring your Anki cards in as a deck file.

On a phone, Vuurtoren also asks you to connect it to your computer or your server. You can say
**Not now** and do it later in **Settings → Your devices**.

**How much Dutch do you know?** Choose the answer that fits you. If you are not sure, press **Check
my level with 20 words**.

**How many minutes a day do you want to study at most?** It starts at 20, and reading is not counted.
You can change it later in **Settings → Cards and new words → Minutes a day, at most**.

**Start with the most common words?** With **Yes** you get 10 new words on the first day. With
**Not now** you learn only the words you save while you read. This question and the one about
minutes are not there if you keep using Anki.

Then press **Open Today**. A short tour shows you around, and you can press **Skip the tour**.

If you already use Vuurtoren on another device, press **I already use Vuurtoren on another device**
under the first question. The words and settings of that device then come to this one. See
[Sync](sync.md).

## Use it on more devices

To have your words on every device, see [Sync](sync.md). To run your own server, see
[Your own server](self-host.md).
