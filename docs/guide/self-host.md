# Your own server

Run a Vuurtoren server if you want to add new texts from your phone or sync when your computer
is off. The server prepares texts for the phone and stores encrypted sync files. If you just
want to read on your phone what you added on your computer, you can
[pair the two devices](../phones.md#connect-it-to-your-computer) instead.

At the server's address you'll find **Your devices**, where you can sign in and connect or remove
devices. The server downloads its language data from `data.vuurtoren.app` when it needs it.

## What you need

Use a NAS, a mini PC or a cloud server that stays on. Install Docker with Compose and allow at
least 3 GB of memory for the language tools, or 2 GB with `VUURTOREN_LAYOUT=rules` (see
[Scans on a small server](#scans-on-a-small-server)). Phones connect to the server over HTTPS. You can
use a Cloudflare Tunnel or a reverse proxy with a certificate.

The server image is about 1 GB, because it includes a better Dutch parser for the Sentence tab you
see when you tap a word. That parser only runs on Intel or AMD processors. On an ARM server, like a
Raspberry Pi, the Sentence tab makes a few more mistakes.

### Which language server

Set `VUURTOREN_NLP_VARIANT` in `.env` to pick one. Leave it empty for the standard one.

| Variant | What it has                                                                        | Pick it when                              |
| ------- | ---------------------------------------------------------------------------------- | ----------------------------------------- |
| (empty) | Everything: photos and scans, Dutch speech, the better parser                      | Most servers                              |
| `-slim` | No photos and no Dutch speech from the server; scans use the words the phone found | You don't need those, and want it smaller |
| `-full` | The standard one with the dictionary, sentences and translation inside             | The server has no internet access         |

All three download what they lack on the first start (`-full` only the voices and speech
recognition, `-slim` not the Dutch voice, which it can't use). Settings → Data → Advanced → Server
status on a device shows what is still missing.

### Scans on a small server

The standard and `-full` servers read scans and photos of pages with a layout detector. It finds
the headings and leaves running heads, footers and page numbers out of the text. Its model is
137 MB and is part of the image. While it reads a page, the language server uses about 500 MB
more memory. On our test computer a page took 6 to 8 seconds with 2 threads and about 10 seconds
with 4, against 5 seconds without the detector.

On a server with little memory, set `VUURTOREN_LAYOUT=rules` in `.env` (the default is
`detector`). The server then reads scans without the detector, as it did before: it finds fewer
headings and leaves more page numbers and running heads in the text.

## Start it

1. Get `deploy/compose.yml` and `deploy/.env.example` from the repository.
2. Make a password hash:

   ```sh
   docker run --rm -it ghcr.io/pavlohrab/vuurtoren-api:latest hash-password
   ```

3. Copy `.env.example` to `.env` and fill in your username, the hash and a free port.
4. Start it:

   ```sh
   docker compose -f compose.yml up -d
   ```

   In Dockge: a new stack, paste `compose.yml` and the `.env`, then **Deploy**.

5. Point your HTTPS address at `http://<server-ip>:<port>`. With a Cloudflare Tunnel: Zero Trust
   → Networks → Tunnels → your tunnel → Public hostnames → Add.

On the first start the language server downloads its data and prepares the grammar examples,
which takes a few minutes. You can watch it with `docker compose logs -f nlp`.

## Connect your devices

1. Open your server's address in a browser and sign in. You see **Your devices**.
2. **First device** (your computer or your phone): in the app, open Settings → Your devices. On a
   computer or an iPhone, open **Connect with a pairing code** and choose **Username and password**.
   In the Android app, open **Connect manually** and choose **Username and password**. Type the
   address, your username and password. Then choose **Start syncing from this device** and a
   passphrase. Keep the recovery key it shows.
3. **Every other device:** connect the same way, or scan the QR code from **Show the QR code** on the
   server's page with the Android phone. Then **Join your synced data** with the same passphrase.
   Your words and texts download.

If a device says "This server already holds Vuurtoren sync data", another device already started
sync here. Choose **Join your synced data** on it instead.

If you lose a device, remove it on the server's page, and it can no longer sync.

## Back it up

The encrypted sync files are in the `api-data` volume. Copy it now and then, for example with
`docker run --rm -v vuurtoren_api-data:/data -v "$PWD":/out alpine tar czf /out/vuurtoren-sync.tgz /data`.
Every device also keeps a full copy of your data.

## Move it to another server

Stop the old server and restore a copy of the `api-data` volume (made above) on the new
one before its first start:
`docker run --rm -v vuurtoren_api-data:/data -v "$PWD":/in alpine tar xzf /in/vuurtoren-sync.tgz -C /`.
Keep `vuurtoren/vault.json` and every folder under `vuurtoren/devices` together: without the vault
your devices can't open the data. Then point your devices at the new address.

Make a copy of the `api-data` volume before you reset or delete anything on a server. To begin
again with an empty server, see [Start new sync](sync.md#start-new-sync).

## Update

```sh
docker compose -f compose.yml pull && docker compose -f compose.yml up -d
```

In Dockge: **Update**. Your devices and sync files stay.

## Before images are published

Build the images on your computer and load them on the server:

```sh
deploy/push-images.sh user@server
```

Then use **Restart** in Dockge instead of **Update**.
