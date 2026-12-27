# Install Vuurtoren

Vuurtoren is in beta. If something breaks, tell us through **Send feedback** in the sidebar on a
computer or **Settings → This app → Send feedback** on a phone.

## On your computer

Go to the [latest release](https://github.com/pavlohrab/Vuurtoren/releases/latest) and download the
file for your computer. On Windows it's the `.exe`, on a Mac the `.dmg` (there is one for the new
Macs with an Apple chip and one for the older Intel Macs), and on Linux the `.AppImage` or the
`.deb`. Then open the file and install Vuurtoren like any other app.

The app is not signed yet, so your computer may warn you the first time. On Windows, click
**More info** and then **Run anyway**. On a Mac, close the warning, go to **System Settings →
Privacy & Security** and click **Open Anyway**. On Linux, make the AppImage executable
(`chmod +x Vuurtoren*.AppImage`) and run it.

When Vuurtoren starts for the first time, it downloads its language data, about 400 MB: the
dictionary, the example sentences, the recordings and more. For a computer without internet, take
the installer whose name starts with `Vuurtoren_offline_`, which has all of it inside.

## On your phone

Vuurtoren works on Android. It is in testing on Google Play, and the
[Android beta](https://vuurtoren.app/beta.html) page has the steps to join. You can also download
`Vuurtoren-android.apk` from the
[latest release](https://github.com/pavlohrab/Vuurtoren/releases/latest) on your phone and open it.
Android asks once if your browser may install apps. Allow it. [On your phone](../phones.md) has what
you can do on the phone alone and how to connect it to your computer.

On an iPhone or iPad, open [app.vuurtoren.app](https://app.vuurtoren.app) in Safari, then tap
**Share** and **Add to Home Screen**. Always open it from the Home Screen. It has the stories, your
lessons and your words, and your data stays on the phone. Safari may clear a website's data after
seven days without a visit, but not an app's on the Home Screen.

You can't add your own texts on an iPhone. You add them on a computer, and they come to the iPhone
only if you run [your own server](self-host.md).

## The first start

Vuurtoren opens with a short story about the lighthouses on the Dutch coast. Then it asks a few
questions.

**Do you use Anki?** If you say **No**, Vuurtoren keeps your words and your reviews itself, and you
don't need anything else. If you say **Yes** on a computer, you can move your decks into Vuurtoren
with their review history, or keep using Anki next to it. For both, keep Anki open with the
[AnkiConnect](https://ankiweb.net/shared/info/2055492159) add-on (code `2055492159`). If you keep
using Anki, you review there, and Vuurtoren has no daily flashcards or lessons. On a phone or a tablet you bring
your Anki cards in as a deck file. [Anki](anki.md) says more about each choice.

An Android phone then asks you to connect it to your computer or your own server, which it needs to
read new texts. You can say **Not now** and do it later in **Settings → Your devices**.

**How much Dutch do you know?** If you are not sure, press **Check my level with 20 words**.

**How many minutes a day do you want to study at most?** It starts at 20, and reading is not
counted. You can change it later in **Settings → Cards and new words → Minutes a day, at most**.

**Start with the most common A2 words?** The question names the level you chose. With **Yes** you
get 10 new words on the first day. With **Not now** you learn the words you save while you read, and
you can add the common words later (see [New words](words.md#new-words)).

If you already use Vuurtoren on another device, press **I already use Vuurtoren on another device**
under the first question. The words of that device then come to this one. See
[Sync your devices](sync.md).

## Better grammar on Linux

When you tap a word, the **Sentence** tab shows the grammar of the sentence. On Linux it makes fewer
mistakes with SyntaxDot, an extra program that you don't need to start reading. In **Settings → Your
devices → Advanced** press **Download SyntaxDot** (about 250 MB). It needs the `zstd` command, which
most Linux systems have. You can also get it by hand, and the app uses it from its next start:

```sh
d=~/.local/share/app.vuurtoren.desktop/nlp-data/syntaxdot && mkdir -p "$d" && cd "$d"
curl -L https://github.com/tensordot/syntaxdot/releases/download/v0.5.0/syntaxdot-v0.5.0-cpu-x86_64-linux-gnu-gcc.tar.zst | tar --zstd -x
curl -L https://github.com/tensordot/syntaxdot-models/releases/download/nl-l6-h384-20210728/nl-l6-h384-20210728.tar.gz | tar -xz
mv syntaxdot-v0.5.0-cpu-x86_64-linux-gnu-gcc bin && mv nl-l6-h384-20210728 nl
```

## Use it on more devices

To have your words on every device, see [Sync your devices](sync.md).
