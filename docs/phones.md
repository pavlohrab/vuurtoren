# Vuurtoren on your phone

You can read the stories that come with the app, review your cards and open texts already on your
Android phone while you're offline. To read something you added on your computer, let the two
devices sync first.

To add a new text directly on the phone, connect it to a Vuurtoren server. The server works out
the words and grammar and provides translations. Pairing with your computer brings over texts
the computer has already prepared, and the phone can add texts through the computer while both
are on the same Wi-Fi and Vuurtoren is open on the computer.

## What works where

| What you want to do                                  | Phone alone | Paired with a computer                                 | With a Vuurtoren server        |
| ---------------------------------------------------- | ----------- | ------------------------------------------------------ | ------------------------------ |
| Read the app's stories or texts already on the phone | Yes         | Yes                                                    | Yes                            |
| Review your cards or do a grammar lesson             | Yes         | Yes                                                    | Yes                            |
| Get a new text from your computer                    | No          | On the same Wi-Fi                                      | When both can reach the server |
| Add and prepare a new text on your phone             | No          | On the same Wi-Fi, with Vuurtoren open on the computer | Yes                            |

With a server, **Add text → Photo → Scan pages** scans printed pages with Google's scanner. The
photos go only to your server, which reads the text and then deletes them. A phone paired with
your computer can scan too. A scan made while your server or computer can't be reached waits on
the phone under **Saved scans**, and you finish it once it can be reached. See
[Add a text](guide/reading.md#add-a-text).

WebDAV can also carry your words and prepared texts between devices. See
[Sync your devices](guide/sync.md) for the choices.

The voice recordings are an optional download of about 230 MB. Get them in **Settings → Reading**.
Without them the app can use your phone's Dutch voice, if one is installed.

## Connect it to your computer

1. On the computer, open **Settings → Your devices → Connect a phone** and press **Show the QR
   code**.
2. Keep both devices on the same Wi-Fi. On Android, scan with your camera or Google Lens, tap
   the link and confirm your computer's address. If Google Play opens, install or update Vuurtoren
   and scan again. You can also scan inside Vuurtoren in **Settings → Your devices** or during
   setup. If the camera doesn't work, type the address and the code the computer shows.
3. The computer asks "Is this your phone?". Say yes.

The phone syncs when both devices are on the same Wi-Fi and the computer app is running. Then you
can also add a text on the phone in **Add text** (**Paste**, **Web link**, **PDF** or **Photo**),
and the computer prepares it. Away from home, you can still read the texts already on your phone,
and **Add text** says that it needs your computer.

If it stops syncing at home, your computer may have a new address on the Wi-Fi. Show the QR code
again and scan it. To sync from anywhere, use WebDAV or your own server instead, see
[Sync your devices](guide/sync.md).

## Install

Android: download the `.apk` from the
[latest release](https://github.com/pavlohrab/Vuurtoren/releases/latest) and open it. Your phone
asks once if your browser may install apps. You can also join the
[beta on Google Play](https://vuurtoren.app/beta.html).

iPhone or iPad: open [app.vuurtoren.app](https://app.vuurtoren.app) in Safari, tap **Share**,
then **Add to Home Screen**. It keeps your words on the phone. To add your own texts, open your
Vuurtoren server's address in Safari and add that page to the Home Screen instead.

Deleting the app deletes its data on the phone. If you install it again, your data comes back
through sync or from a backup file (**Settings → Data**).
