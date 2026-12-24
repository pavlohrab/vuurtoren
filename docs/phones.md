# Vuurtoren on your phone

You can read the stories that come with the app, do your lessons and review your cards on your phone
alone. On Android this works offline too. To look up words offline, download the dictionary in
**Settings → Reading → Dictionary**.

To read your own texts on an Android phone, connect it to your computer or to a Vuurtoren server. The
phone then gets the texts you added on the computer, and you can also add new ones on the phone. On
an iPhone you can't add texts.

## What works where

| What you want to do                                    | Android alone | Android with your computer                             | Android with a Vuurtoren server | iPhone or iPad       |
| ------------------------------------------------------ | ------------- | ------------------------------------------------------ | ------------------------------- | -------------------- |
| Read the app's stories or texts already on the phone   | Yes           | Yes                                                    | Yes                             | Yes                  |
| Do your lessons, review your cards, read about grammar | Yes           | Yes                                                    | Yes                             | Yes                  |
| Get a new text from your computer                      | No            | On the same Wi-Fi                                      | When both can reach the server  | With your own server |
| Add a new text on your phone                           | No            | On the same Wi-Fi, with Vuurtoren open on the computer | Yes                             | No                   |

With a server or your computer, **Add text → Photo → Scan pages** scans printed pages with Google's
scanner. The photos go to that server or computer, which reads the text and then deletes them. They
go to your AI provider too only if you tick **Make the sentences better with AI**. A scan made while
your server or computer can't be reached waits on the phone under **Saved scans**, and you finish it
once it can be reached. See [Add a text](guide/reading.md#add-a-text).

WebDAV can also carry your words and texts between a computer and an Android phone. See
[Sync your devices](guide/sync.md) for the choices.

The voice recordings are an optional download of about 230 MB on Android. Get them in **Settings →
Reading → Recordings on this phone**. Without them the app can use your phone's Dutch voice, if one is
installed.

## Connect an Android phone to your computer

1. On the computer, open **Settings → Your devices → Connect a phone** and press **Show the QR
   code**.
2. Keep both devices on the same Wi-Fi. Scan the code with your camera or Google Lens, tap the link
   and confirm your computer's address. If Google Play opens, install or update Vuurtoren and scan
   again. You can also scan inside Vuurtoren: open **Settings → Your devices → Connect with a pairing
   code** and press **Scan the code**. If the camera doesn't work, open **Connect manually** there and
   type the address and the code the computer shows.
3. The computer asks "Is this your phone?". Say yes.

The phone syncs when both devices are on the same Wi-Fi and the computer app is running.

If it stops syncing at home, your computer may have a new address on the Wi-Fi. Press **Show the QR
code** on the computer again and **Scan the code again** on the phone. To sync from anywhere, use
WebDAV or your own server instead, see [Sync your devices](guide/sync.md).

## Install

Android: join the [beta on Google Play](https://vuurtoren.app/beta.html), or download the `.apk` from
the [latest release](https://github.com/pavlohrab/Vuurtoren/releases/latest) and open it. Your phone
asks once if your browser may install apps.

iPhone or iPad: open [app.vuurtoren.app](https://app.vuurtoren.app) in Safari, tap **Share**,
then **Add to Home Screen**. It keeps your words on the phone. To read texts from your computer there,
connect both to [your own server](guide/sync.md#your-own-server).

Deleting the app deletes its data on the phone. If you install it again, your data comes back
through sync or from a backup file (**Settings → Data → Restore a backup**).
