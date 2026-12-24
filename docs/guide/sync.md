# Sync your devices

Sync copies changes to your words, texts, reviews and reading progress between devices. Each
device keeps its own data, so you can keep reading while it is offline.

## Your passphrase and recovery key

Vuurtoren encrypts the files it sends through sync. Your server, WebDAV or the synced folder only
stores those files and can't read them. Save the **recovery key** when you set up sync. You can use
it in place of the passphrase to open your synced data.

## Where your data can sync through

All your devices have to use the same sync option. You can choose one of these.

| Sync through              | Devices                     | Good for                               |
| ------------------------- | --------------------------- | -------------------------------------- |
| **Your computer**         | your Android phone, at home | The easiest: one QR code, no account   |
| Your own Vuurtoren server | computer, phone and browser | You [self-host](self-host.md) a server |
| WebDAV                    | computer and Android phone  | Nextcloud, ownCloud, a NAS             |
| A folder you already sync | computer (desktop app)      | Syncthing, Dropbox, iCloud Drive       |

**Vuurtoren Sync** (sync.vuurtoren.app) is planned. Then you'll just sign in, and your devices sync
without setting anything up.

## Set it up

Everything happens in **Settings → Your devices**.

For your computer and an Android phone, press **Show the QR code** under **Connect a phone** on the
computer, and scan the QR code with the phone. There's no passphrase to make up. Keep the recovery
key the computer shows you once. More on [Vuurtoren on your phone](../phones.md).

For your own server, connect each device first (see [Your own server](#your-own-server)). WebDAV and
a folder are under **Advanced** on the same page.

On your **first device**, which is a computer or a phone (never the server):

1. Choose **Start syncing from this device** and type a passphrase of at least 8 characters. A few
   words you'll remember work well.
2. Save the **recovery key** it shows you.

On **every other device**, choose **Join your synced data** and type the same passphrase. Your data
then downloads.

If one of your devices already syncs, always choose **Join your synced data** on the others. If you
choose Start there by mistake, Vuurtoren says so, for example "This server already has synced data."
Then press **Join this data**.

## Your own server

Open your server in a browser, sign in and press **Show the QR code** under **Connect a device**.

- On Android, scan with the camera or Google Lens and tap the link. Check that the server name
  matches yours before choosing **Connect**. If Google Play opens, install or update Vuurtoren
  and scan again. You can also open **Settings → Your devices → Connect with a pairing code** in
  Vuurtoren and press **Scan the code**.
- On a computer or an iPhone, press **Copy the link** and paste it into **Settings → Your devices →
  Connect with a pairing code**.

The code works once and expires after 10 minutes. It never holds your passphrase. Keep the link
and the QR code private. If you prefer to keep the code inside Vuurtoren, use the app's scanner.

You can also type the server's address and choose **Username and password** in the same place, on
Android under **Connect manually**. The device gets its own access, and the password itself isn't
saved.

An Android phone that syncs with your server also uses it to prepare the texts you add on the phone.
A phone paired with your computer uses the computer for that, while both are on the same Wi-Fi and
Vuurtoren is open on the computer. The desktop app also uses your server when it can reach it, and
prepares the texts itself when it can't. An iPhone and the browser app get your texts through sync,
but can't add new ones.

## Start new sync

Use this when you want to begin again with an empty server. Open the server's page, open **Start
new sync** and press the button.

The sync data on the server is moved aside, and you can find it under **Earlier sync data** with its
date and size. Every device is logged out and keeps its own data. Pairing codes that were not used
stop working.

Connect every device again. On each device, open **Settings → Your devices** and choose **Stop
syncing**. Your data stays on the device. Then connect it with a new pairing code, as described
above. The first device that connects is offered **Start syncing from this device**, and the others
are offered **Join your synced data**. The first device sends everything it holds, including the words
and texts that came from devices you don't connect again.

Next to an entry under **Earlier sync data**, **Put back** moves the current sync data aside and
makes that earlier sync data the sync data again. Every device is logged out. Connect each one
again with a new pairing code and the passphrase of that data.

Next to an entry under **Earlier sync data**, **Delete** removes it permanently. The server never
deletes it by itself, and it counts toward the server's sync space, so delete what you no longer
need.

With sign-in off no device is logged out. A device that finds different sync data on the server, or
none, stops syncing and says so. Choose **Stop syncing** on it and set up sync again. If you put its
own data back, close Vuurtoren on that device and open it again, and it goes on syncing.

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

Phones can't share a folder like this, so on Android use your server or WebDAV, and on an iPhone
use your server.

## When two devices change the same thing

If you review a Vuurtoren card on two devices, both answers count when they sync. For a setting
changed on both devices, the latest change wins. If you read different parts of the same book
offline on two devices, syncing can move your progress back to an earlier page.

## Check whether a device has synced

Vuurtoren checks for changes when you open it and while it stays visible. If a change hasn't
arrived, open **Settings → Your devices** to see when that device last synced. Press
**Sync now** to try again when the connection is available. When sync fails, the message names
the sync option you chose: your computer, your server, the folder or the WebDAV address.

## Good to know

You can change your passphrase in **Settings → Your devices → Passphrase and recovery key**, and your
other devices keep syncing. On
your server, only the device that started the sync can change the passphrase or make a new recovery
key. After Put back, or when that device stops syncing, the next device that changes the passphrase
takes over. If you lose your passphrase, type the recovery key where
Vuurtoren asks for the passphrase. To stop syncing on one device, use **Settings → Your devices →
Stop syncing**; its data stays on it. If the device can reach your server when you stop syncing, the
server's page no longer lists it.

If you lose a device, press **Remove** next to it on the server's page. The
server logs that device out, so it can't sync until you connect it again. The words and texts on
the device stay there. With sign-in off the page has no device list, and the server can't log a
device out.

When your phone connects to your computer at home (**Settings → Your devices → Connect a phone**), the
computer listens on port 47120. If a firewall on the computer blocks it, the phone can't reach it,
so allow that port. On Windows the installer asks once to let your phone in on private networks;
say yes. On Linux, Connect a phone shows **Allow Vuurtoren** when the firewall is in the way, and it
asks for your password. If you'd rather type it yourself, on Fedora:

```sh
sudo firewall-cmd --permanent --add-port=47120/tcp && sudo firewall-cmd --reload
```

and on Ubuntu or Mint:

```sh
sudo ufw allow 47120/tcp
```

And keep a backup now and then, in **Settings → Data → Make a backup**.
