# site

vuurtoren.app: static pages that our own Node scripts make. Don't edit the HTML files or `site.css`,
because the next build writes over them.

- `pnpm site:pages` makes the pages and `site.css` from their parts in `src/`.
- `pnpm site:docs` makes the pages in `docs/` from the repository's `docs/` folder.
- `pnpm site:check` tests everything in Chromium and takes about 3 minutes.

The scripts of the pages, such as `site.js`, are plain files and you edit them directly. Commit the built
files too, because Cloudflare Pages publishes this folder as it is. Open `index.html` in a browser to
see the site.

## Publish

Cloudflare Pages: Workers & Pages → Create → Pages → Connect to Git → this repository.

- Build command: none
- Build output directory: `site`

Then Custom domains → `vuurtoren.app`. Every push to `main` publishes it again.

## Android pairing

Publish the site before distributing the Android and desktop builds and the new server web image.
Both QR generators now encode HTTPS. Older scanners only understand the previous format.
The app still reads the old `vuurtoren://connect?` links, and Android still opens them, so the
codes on servers and computers that have not updated keep working for now.

- Serve `/.well-known/assetlinks.json` over HTTPS with status 200, JSON content type and no
  redirects. The fingerprint matches the Google Play signing certificate for version 4003 and
  the APK distributed with 0.4.3. On key rotation, check the **app signing** certificate in Play
  Console and the direct APK with `apksigner verify --print-certs`. Keep all supported release
  fingerprints. The debug key should stay local.
- Cloudflare Pages serves `connect.html` at `/connect`. When Android hands the link to a browser,
  the page shows how to install Vuurtoren. On an iPhone, an iPad and a computer it shows the link
  to copy into Vuurtoren instead. Keep it free of third-party scripts, analytics and HTTP
  redirects that might inherit the pairing fragment.
- After publishing, check `adb shell pm get-app-links app.vuurtoren` on Android 12 or later with
  the signed release installed. Expect `vuurtoren.app: verified`. Scan both a server and a computer
  code with Lens, then with the internal scanner. Check cold launch and an already open app.
  On a phone without Vuurtoren, verify that the page shows Google Play and the APK. Pairing requires another scan after install.
  During closed testing the Play account must be enrolled to install the app.
