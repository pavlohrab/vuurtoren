# deploy

The Vuurtoren server: sync for your devices and a language server for phones. The full guide is
[docs/guide/self-host.md](../docs/guide/self-host.md). Its "Which language server" section explains the
three images (standard, `-slim`, `-full`).

| File                                    | What it is                                                                                           |
| --------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `compose.yml`                           | The server: `web` (the Your devices page and routes), `api` (sign-in, sync), `nlp` (language server) |
| `.env.example`                          | Its settings: user, password hash, port, Cloudflare                                                  |
| `devices/`                              | The Your devices page                                                                                |
| `web.Dockerfile`, `nginx.conf.template` | The `web` image                                                                                      |
| `data-host/`                            | A file server for the language packs (data.vuurtoren.app)                                            |
| `push-images.sh`                        | Build the images here and load them on a server, without a registry                                  |
| `news/`                                 | The daily news job: `compose.yml`, `run.sh`, `.env.example`                                          |
| `compose.dev.yml`                       | Development: the language server on `127.0.0.1:8000`                                                 |

## Start

```sh
cp deploy/.env.example deploy/.env   # fill in the user and the password hash
docker compose -f deploy/compose.yml up -d
```

Make the password hash with
`docker run --rm -it ghcr.io/pavlohrab/vuurtoren-api:latest hash-password`. Put HTTPS in front of
the port (a Cloudflare Tunnel or a reverse proxy) and open the address: it shows **Your devices**.
Sign-in is off when `.env` has no password hash and no token, so keep that for a server on
localhost only.

## Check it

```sh
VUURTOREN_USER=me VUURTOREN_PASSWORD=… scripts/doctor.sh https://vuurtoren.example.org
```

It checks the page, sign-in, the sync folder and the language server with its data.

## Troubleshooting

| You see                             | Look at                                                                             |
| ----------------------------------- | ----------------------------------------------------------------------------------- |
| the page does not load              | `docker compose -f deploy/compose.yml ps`, and the tunnel's address and port        |
| the password is refused             | the hash in `.env` (the whole `scrypt:…` line, no spaces); open the page over HTTPS |
| phones cannot add texts             | `docker compose -f deploy/compose.yml logs nlp`: its data may still be downloading  |
| the language data does not download | that data.vuurtoren.app is reachable from the server, or set `VUURTOREN_PACKS_URL`  |

## Start new sync

On the **Your devices** page, **Start new sync** moves the sync data aside, lists it as earlier sync
data and logs out every device. Unused pairing codes are cleared too, and with sign-in off no device
is logged out. A browser that opens the app on the server's own address, and a client that uses the
token in `.env`, are not logged out, and they see that the server no longer holds the sync data. To
connect a device again, choose **Stop syncing** in its Settings → Your devices, then scan the code
from **Show the QR code** or paste its link. One device then chooses **Start syncing from this
device**, and the others choose **Join your synced data**. The earlier sync data is listed under
**Earlier sync data** with its date and size. **Put back** makes it the sync data again, after
moving the current data aside, and logs out every device. **Delete** removes it for good. Earlier
sync data counts toward the server's sync space, so delete what you no longer need. It is kept in
folders called `vuurtoren-replaced-<time>` next to the sync data in the `api-data` volume, so it is
stored with the rest of that volume.

## The data host

`data-host/compose.yml` serves the language packs as plain files at data.vuurtoren.app:
`packs-<version>/<name>-<version>.tar.gz`, built with `server/nlp/scripts/build_packs.py`. The
apps and servers download from there.

## Daily news

Each morning the job reads two Dutch news feeds and writes up to five short news texts in easy
Dutch, and one story at A2 and B1, with an AI model. It puts them in the data host's folder, under
`news/nl/`. The app shows them on Read.

Put the `deploy/news` folder on the server. To see it in Dockge, put it in Dockge's stacks
folder as `vuurtoren-news/`. Copy `.env.example` to `.env` and fill it in: the provider key, a
work folder, and the data host's folder (`VUURTOREN_DATA_FOLDER`), as absolute paths. The `.env`
holds the key, so run `chmod 600 .env`. Then add a cron job as root (on TrueNAS:
Tasks → Cron Jobs):

```sh
30 6 * * * /mnt/…/stacks/vuurtoren-news/run.sh
```

The cron time and the day's date both use the server's timezone, so set it to
Europe/Amsterdam. Don't run the job again on a day that has already published.

The log is `news.log` in the work folder. A day publishes when there are three news texts
or a story. Otherwise nothing is published and yesterday's news stays.

The job runs the `vuurtoren-news` and `vuurtoren-nlp` images from ghcr. `run.sh` pulls them at
the start of each run, so a release reaches the job the next morning. When a pull fails, the job
runs with the images it has. In Dockge you edit `.env`, and Update pulls the new images without
starting the job. Don't press Update while the job runs, because it removes the language server.
