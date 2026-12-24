# Sync your devices

Sync copies changes to your words, texts, reviews and reading progress between devices. Each
device keeps its own data, so you can keep reading while it is offline.

## Where your data can sync through

All your devices have to use the same sync option. You can choose one of these.

| Sync through              | Devices                     | Good for                               |
| ------------------------- | --------------------------- | -------------------------------------- |
| **Your computer**         | your Android phone, at home | The easiest: one QR code, no account   |
| Your own server           | computer, phone and browser | You [self-host](self-host.md) a server |
| WebDAV                    | computer and Android phone  | Nextcloud, ownCloud, a NAS             |
| A folder you already sync | computer (desktop app)      | Syncthing, Dropbox, iCloud Drive       |

An iPhone can only sync through your own server.

**Vuurtoren Sync** (sync.vuurtoren.app) is planned. Then you'll just sign in, and your devices sync
without setting anything up.

## Your computer and an Android phone

On the computer, open **Settings → Your devices → Connect a phone** and press **Show the QR code**.
Scan it with the phone. There's no passphrase to make up. Keep the recovery key the computer shows
you once. [On your phone](../phones.md#connect-it-to-your-computer) has every step.

The next sections, from the passphrase to the synced folder, are about the other three ways.

## Your passphrase and recovery key

Vuurtoren encrypts the files it sends through sync. Your server, WebDAV or the synced folder only
stores those files and can't read them. You choose a passphrase on the first device and type the same
one on the others. Save the **recovery key** you get on the first device. You can use it in place of
the passphrase to open your synced data.

## Set it up

1. Connect the device: to [your own server](#your-own-server), to [WebDAV](#webdav-nextcloud) or to
   [a synced folder](#a-synced-folder-syncthing).
2. On your **first device**, choose **Start syncing from this device** and type a passphrase of at
   least 8 characters. A few words you'll remember work well. Save the **recovery key** it shows you.
3. On **every other device**, choose **Join your synced data** and type the same passphrase. Your data
   then downloads.

If you choose **Start syncing from this device** on a second device by mistake, Vuurtoren says so,
for example "This server already has synced data." Then press **Join this data**.

## Your own server

Open your server's address in a browser and sign in. Under **Connect a device**, press **Show the QR
code**.

- **An Android phone:** in Vuurtoren, open **Settings → Your devices → Connect with a pairing code**
  and press **Scan the code**. You can also scan with the camera or Google Lens and tap the link.
  Check that the server name is yours before you press **Connect**.
- **A computer:** open the server's address on that computer and press **Copy the link**. In
  Vuurtoren, paste it under **Settings → Your devices → Connect with a pairing code** and press
  **Connect**.
- **An iPhone:** do the same as on a computer, with the server's address open in Safari on the iPhone.

The code works once and expires after 10 minutes. Keep the link and the QR code private.

You can also connect without a code. In the same place in Vuurtoren (on Android under **Connect
manually**), type the server's address, choose **Username and password** and fill them in. The
password itself isn't saved.

Your server also prepares the texts you add on an Android phone. The desktop app uses it when it can
reach it, and prepares the texts itself when it can't. Your server can read these texts, because it
has to prepare them. If you don't want your computer to send its texts there, open **Settings → Your
devices → Advanced** and turn off **Analyze texts on your server**.

## WebDAV (Nextcloud)

1. In Nextcloud Files, make a folder called `Vuurtoren`.
2. Copy the WebDAV address from Files → Files settings, and add `/Vuurtoren` at the end.
3. Make an app password in Settings → Security → Devices & sessions → Create new app password.
4. In Vuurtoren, open **Settings → Your devices → Advanced**, choose **WebDAV** and fill in the
   address, your username and the app password.

## A synced folder (Syncthing)

1. Make a folder, for example `~/Sync/Vuurtoren`, and share it in Syncthing with your other
   computers.
2. In Vuurtoren on each computer, open **Settings → Your devices → Advanced**, choose **A folder you
   already sync** and pick that folder. Don't pick the folder where Vuurtoren keeps its own data.

Phones can't share a folder like this, so on Android use your own server or WebDAV, and on an iPhone
your own server.

## When two devices change the same thing

If you review a Vuurtoren card on two devices, both answers count when they sync. For a setting
changed on both devices, the latest change wins. If you read different parts of the same book
offline on two devices, syncing can move your progress back to an earlier page.

## Check whether a device has synced

Vuurtoren checks for changes when you open it and while it stays visible. If a change hasn't
arrived, open **Settings → Your devices** to see when that device last synced. Press
**Sync now** to try again when the connection is available. When sync fails, the message names
the sync option you chose: your computer, your server, the folder or the WebDAV address.

## Start new sync

Use this when you want to begin again with an empty server. Open the server's page, open **Start
new sync** and press the button.

The sync data on the server is moved to **Earlier sync data** on the same page. Every device is
logged out and keeps its own data. Then connect every device again:

1. On each device, open **Settings → Your devices** and choose **Stop syncing**. Your data stays on
   the device.
2. Connect the first device with a new pairing code and choose **Start syncing from this device**. It
   sends everything it holds, including the words and texts that came from your other devices.
3. Connect the others with a new pairing code each and choose **Join your synced data**.

To go back to earlier sync data, press **Put back** next to it. Every device is logged out again.
Connect each one with a new pairing code and the passphrase of that data.

**Delete** removes earlier sync data permanently. The server never deletes it by itself, and it takes
up the server's sync space.

If your server runs without a password, no device is logged out. A device that finds different sync
data on the server, or none, stops syncing and says so. Choose **Stop syncing** on it and set up
sync again. If you put its own data back, close Vuurtoren on that device and open it again, and it
goes on syncing.

## Good to know

You can change your passphrase in **Settings → Your devices → Passphrase and recovery key**, and your
other devices keep syncing. If you use your own server, do this on the device that started the sync.

To stop syncing on one device, use **Settings → Your devices → Stop syncing**. Its data stays on it.

If you lose a device, press **Remove** next to it on your server's page. It can't sync until you
connect it again, but the words and texts on it stay there. A server without a password can't do
this.

Make a backup now and then, in **Settings → Data → Make a backup**.
