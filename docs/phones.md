# On your phone

You can read the stories that come with the app, do your lessons and review your cards on your phone
alone. On Android this works offline too. To look up words offline, download the dictionary in
**Settings → Reading → Dictionary**.

To read your own texts on the phone, connect it to your computer or to your own server.

## Install

Android: join the [beta on Google Play](https://vuurtoren.app/beta.html), or download the `.apk` from
the [latest release](https://github.com/pavlohrab/Vuurtoren/releases/latest) and open it. Your phone
asks once if your browser may install apps.

iPhone or iPad: open [app.vuurtoren.app](https://app.vuurtoren.app) in Safari, tap **Share**, then
**Add to Home Screen**.

The voice recordings are an optional download of about 230 MB on Android. Get them in **Settings →
Reading → Recordings on this phone**. Without them the app can use your phone's Dutch voice, if one
is installed.

## Your own texts on the phone

| Your phone                            | Gets the texts from your computer | Adds new texts itself                                  |
| ------------------------------------- | --------------------------------- | ------------------------------------------------------ |
| Not connected                         | No                                | No                                                     |
| Android, connected to your computer   | On the same Wi-Fi                 | On the same Wi-Fi, with Vuurtoren open on the computer |
| Android, connected to WebDAV          | Yes                               | No                                                     |
| Android, connected to your own server | Yes                               | Yes                                                    |
| iPhone, connected to your own server  | Yes                               | No                                                     |

An iPhone can't connect to your computer. The steps for WebDAV and for a server are on
[Sync your devices](guide/sync.md). To scan printed pages with an Android phone, see
[Scan pages](guide/reading.md#scan-pages-with-an-android-phone).

## Connect it to your computer

This works with an Android phone. Install Vuurtoren on the phone first.

1. On the computer, open **Settings → Your devices → Connect a phone** and press **Show the QR
   code**.
2. Keep both devices on the same Wi-Fi. Scan the code with your camera or Google Lens, tap the link
   and confirm your computer's address. If Google Play opens, install or update Vuurtoren and scan
   again. You can also scan inside Vuurtoren: open **Settings → Your devices → Connect with a pairing
   code** and press **Scan the code**. If the camera doesn't work, open **Connect manually** there and
   type the address and the code the computer shows.
3. The computer asks "Is this your phone?". Say yes.

The phone syncs when both devices are on the same Wi-Fi and Vuurtoren is open on the computer. To
sync away from home too, use WebDAV or your own server instead (see
[Sync your devices](guide/sync.md)).

## If the phone can't reach your computer

If it stops syncing at home, your computer may have a new address on the Wi-Fi. Press **Show the QR
code** on the computer again and **Scan the code again** on the phone.

The firewall on the computer may be blocking the phone. On Windows the installer asks once to let
your phone in on private networks; say yes. On Linux, **Connect a phone** shows **Allow Vuurtoren**
when the firewall is in the way, and it asks for your password. If you'd rather type it yourself,
allow port 47120. On Fedora:

```sh
sudo firewall-cmd --permanent --add-port=47120/tcp && sudo firewall-cmd --reload
```

and on Ubuntu or Mint:

```sh
sudo ufw allow 47120/tcp
```

## If you delete the app

Deleting the app deletes its data on the phone. If you install it again, your data comes back
through sync or from a backup file (**Settings → Data → Restore a backup**).
