import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { type Plugin, type ProxyOptions, minify } from "vite";
import { TOWER_DAY } from "./src/screens/intro/art.js";
import { buildShelf } from "./src/services/storyShelfBuild.js";

/**
 * Dev proxies keep the browser same-origin:
 *  - /nlp  -> the NLP service (docker/nginx does the same in production)
 *  - /api  -> the Vuurtoren API, only when VUURTOREN_API_TARGET is set, e.g.
 *    http://127.0.0.1:8787. Then this dev server's address works as a server address in
 *    Settings → Your devices.
 *  - /anki -> AnkiConnect on this machine. The Origin header is removed so AnkiConnect's
 *    default webCorsOriginList (http://localhost, no port) does not reject the dev server.
 */
const stripOrigin: ProxyOptions["configure"] = (proxy) => {
  proxy.on("proxyReq", (req) => req.removeHeader("origin"));
};

const apiTarget = process.env["VUURTOREN_API_TARGET"];

/** The product version (root package.json) and the commit (VUURTOREN_COMMIT, else git). */
const rootPackage = JSON.parse(
  readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
) as { version: string };
// Local builds too, so a feedback report says which code the tester had.
const commit = (process.env["VUURTOREN_COMMIT"] ?? gitCommit()).slice(0, 7);

function gitCommit(): string {
  try {
    return execFileSync("git", ["rev-parse", "--short=7", "HEAD"], { encoding: "utf8" }).trim();
  } catch {
    return "";
  }
}

/**
 * The story shelf's summary: `virtual:story-shelf`, the stories' cards and word shapes, made from
 * content/stories/stories.json, so Read shows the covers without loading every story.
 */
function storyShelf(): Plugin {
  const id = "virtual:story-shelf";
  const file = new URL("../../content/stories/stories.json", import.meta.url);
  return {
    name: "vuurtoren-story-shelf",
    resolveId: (source) => (source === id ? `\0${id}` : null),
    load(source) {
      if (source !== `\0${id}`) return null;
      this.addWatchFile(file.pathname);
      const shelf = buildShelf(JSON.parse(readFileSync(file, "utf8")));
      return `export default ${JSON.stringify(shelf)};`;
    },
  };
}

/**
 * The service worker (installable app): sw/sw.js with the app shell's file list and a
 * version hash filled in, emitted as /sw.js on build. Fonts: only the latin subsets are
 * precached (the others load and are cached on first use). The dev server has no worker.
 */
function vuurtorenServiceWorker(): Plugin {
  const publicDir = new URL("./public/", import.meta.url);
  return {
    name: "vuurtoren-sw",
    apply: "build",
    enforce: "post",
    generateBundle(_options, bundle) {
      const built = Object.keys(bundle).filter(
        (f) =>
          f === "index.html" ||
          /\.(js|css|wasm)$/.test(f) ||
          (/\.woff2$/.test(f) && /-latin(-ext)?-/.test(f)),
      );
      const pub = readdirSync(publicDir).filter((f) => !f.startsWith("."));
      const files = [...built, ...pub].sort();
      const hash = createHash("sha256");
      for (const f of files) hash.update(f);
      for (const f of pub) hash.update(readFileSync(new URL(f, publicDir)));
      const index = bundle["index.html"];
      if (index?.type === "asset") hash.update(index.source);
      const source = readFileSync(new URL("./sw/sw.js", import.meta.url), "utf8")
        .replace('"__VUURTOREN_SW_VERSION__"', JSON.stringify(hash.digest("hex").slice(0, 12)))
        .replace("__VUURTOREN_SW_PRECACHE__", JSON.stringify(files.map((f) => `/${f}`)));
      this.emitFile({ type: "asset", fileName: "sw.js", source });
    },
  };
}

/**
 * The loading screen draws the intro's own lighthouse, so index.html gets it from the same file,
 * without its size: the page gives it one.
 */
function bootTower(): Plugin {
  const place = /<!-- TOWER_DAY[^>]*-->/;
  return {
    name: "vuurtoren-boot-tower",
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        if (!place.test(html)) throw new Error("index.html has no place for the lighthouse");
        return html.replace(place, () => TOWER_DAY);
      },
    },
  };
}

/**
 * start.ts loads the app only when the loading screen has drawn its lines. These links let the
 * app's script, the scripts it imports and its styles come over the network meanwhile. The dev
 * server needs none.
 */
function appPreload(): Plugin {
  const main = /\/src\/main\.tsx$/;
  return {
    name: "vuurtoren-app-preload",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler(_html, { bundle = {} }) {
        const chunks = Object.values(bundle).filter((f) => f.type === "chunk");
        const app = chunks.find((c) => main.test(c.facadeModuleId ?? ""));
        if (!app) throw new Error("The build has no file for src/main.tsx");
        const link = (attrs: Record<string, string | boolean>) => ({
          tag: "link",
          attrs: { crossorigin: true, ...attrs },
          injectTo: "head" as const,
        });
        // Everything the app needs before its first line runs; a set grows while it is read.
        const names = new Set([app.fileName]);
        for (const name of names)
          chunks.find((c) => c.fileName === name)?.imports.forEach((f) => names.add(f));
        const needed = chunks.filter((c) => names.has(c.fileName));
        const styles = new Set(needed.flatMap((c) => [...(c.viteMetadata?.importedCss ?? [])]));
        return [
          ...[...styles].map((f) =>
            link({ rel: "preload", as: "style", href: `/${f}`, "data-app": "styles" }),
          ),
          ...needed.map((c) =>
            link({
              rel: "modulepreload",
              href: `/${c.fileName}`,
              "data-app": c === app ? "main" : "import",
            }),
          ),
        ];
      },
    },
  };
}

/** Vite copies public/boot.js as it is, and every start loads it: the build makes it small. */
function smallBootScript(): Plugin {
  return {
    name: "vuurtoren-small-boot-script",
    apply: "build",
    async writeBundle({ dir }) {
      const source = readFileSync(new URL("./public/boot.js", import.meta.url), "utf8");
      const { code } = await minify("boot.js", source);
      writeFileSync(`${dir}/boot.js`, code);
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    storyShelf(),
    bootTower(),
    appPreload(),
    smallBootScript(),
    vuurtorenServiceWorker(),
  ],
  define: {
    __VUURTOREN_VERSION__: JSON.stringify(rootPackage.version),
    __VUURTOREN_COMMIT__: JSON.stringify(commit),
    // A store build (VUURTOREN_STORE=play) leaves updates to its store (updates.ts).
    __VUURTOREN_STORE__: JSON.stringify(process.env.VUURTOREN_STORE ?? ""),
  },
  server: {
    port: 5173,
    proxy: {
      ...(apiTarget ? { "/api": { target: apiTarget } } : {}),
      "/nlp": {
        target: process.env["VUURTOREN_NLP_TARGET"] ?? "http://127.0.0.1:8000",
        rewrite: (p) => p.replace(/^\/nlp/, ""),
        configure: stripOrigin,
      },
      "/anki": {
        target: process.env["VUURTOREN_ANKI_TARGET"] ?? "http://127.0.0.1:8765",
        rewrite: (p) => p.replace(/^\/anki/, ""),
        configure: stripOrigin,
      },
    },
  },
  // sqlite-wasm resolves its .wasm via import.meta.url; pre-bundling breaks that (see packages/db/README.md)
  // The FSRS optimizer finds its .wasm the same way.
  optimizeDeps: {
    exclude: ["@sqlite.org/sqlite-wasm", "@open-spaced-repetition/binding-wasm32-wasip1"],
  },
  // Workers (database, package reading, optimizer) are ES modules with top-level await.
  worker: { format: "es" },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test-setup.ts"],
    css: false,
    // Screen tests render whole pages (stories and their data included); on a busy machine 5 s is
    // too tight. A real hang still fails.
    testTimeout: 15_000,
    // NumberFlow asks esm-env whether it runs in a browser. Vitest answers no, so it would also
    // write its number into the page as text for the server; tests then read every count twice.
    // jsdom is our browser here.
    alias: [{ find: /^esm-env\/browser$/, replacement: "esm-env/node" }],
    server: { deps: { inline: ["@number-flow/react", "number-flow", "esm-env"] } },
  },
});
