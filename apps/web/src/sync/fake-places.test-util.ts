/** Fake sync places for tests: a Vuurtoren server's /api/sync and a WebDAV server. */
export type Files = Map<string, Uint8Array>;
const bytesOf = async (body: BodyInit | null | undefined) =>
  body ? new Uint8Array(await new Response(body).arrayBuffer()) : new Uint8Array();
const names = (files: Files, dir: string) => {
  const prefix = dir ? `${dir}/` : "";
  const out = new Set<string>();
  for (const p of files.keys())
    if (p.startsWith(prefix)) out.add(p.slice(prefix.length).split("/")[0]!);
  return [...out].sort();
};

/** /api/sync of a Vuurtoren server. */
export function fakeServer(files: Files, token: string): typeof fetch {
  return (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (new Headers(init.headers).get("authorization") !== `Bearer ${token}`) {
      return new Response("{}", { status: 401 });
    }
    const path = url.searchParams.get("path") ?? "";
    // SY-R: the data moves aside, never deleted.
    if (url.pathname === "/api/sync/archive") {
      const live = [...files.keys()].filter((k) => k.startsWith("vuurtoren/"));
      if (!live.length) return Response.json({ ok: true, archive: null });
      const name = `vuurtoren-replaced-${[...files.keys()].filter((k) => k.endsWith("/vault.json") && k !== "vuurtoren/vault.json").length + 1}`;
      for (const k of live) {
        files.set(`${name}/${k.slice("vuurtoren/".length)}`, files.get(k)!);
        files.delete(k);
      }
      return Response.json({ ok: true, archive: name });
    }
    // RC5: an archive back as the live data; what is there now moves aside first.
    if (url.pathname === "/api/sync/restore") {
      const name = url.searchParams.get("name") ?? "";
      if (![...files.keys()].some((k) => k.startsWith(`${name}/`)))
        return new Response("{}", { status: 404 });
      for (const k of [...files.keys()].filter((k) => k.startsWith("vuurtoren/"))) {
        files.set(`vuurtoren-failed/${k.slice("vuurtoren/".length)}`, files.get(k)!);
        files.delete(k);
      }
      for (const k of [...files.keys()].filter((k) => k.startsWith(`${name}/`))) {
        files.set(`vuurtoren/${k.slice(name.length + 1)}`, files.get(k)!);
        files.delete(k);
      }
      return Response.json({ ok: true });
    }
    if (url.pathname === "/api/sync/list") {
      return Response.json({ ok: true, names: names(files, url.searchParams.get("dir") ?? "") });
    }
    const method = init.method ?? "GET";
    if (method === "GET") {
      const b = files.get(path);
      return b ? new Response(b as BodyInit) : new Response("{}", { status: 404 });
    }
    if (method === "PUT") files.set(path, await bytesOf(init.body));
    if (method === "DELETE") files.delete(path);
    return Response.json({ ok: true });
  }) as typeof fetch;
}

/** A WebDAV server at https://dav.example/files/anna (folders must exist before PUT). */
export function fakeDav(files: Files, dirs: Set<string>): typeof fetch {
  const ROOT = "/files/anna";
  return (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (!new Headers(init.headers).get("authorization")?.startsWith("Basic ")) {
      return new Response("", { status: 401 });
    }
    const rel = decodeURIComponent(url.pathname.slice(ROOT.length)).replace(/^\/|\/$/g, "");
    switch (init.method) {
      case "PROPFIND": {
        if (rel && !dirs.has(rel)) return new Response("", { status: 404 });
        const hrefs = [rel, ...names(files, rel).map((n) => (rel ? `${rel}/${n}` : n))]
          .map(
            (p) =>
              `<D:response><D:href>${ROOT}/${p.split("/").map(encodeURIComponent).join("/")}</D:href></D:response>`,
          )
          .join("");
        return new Response(
          `<?xml version="1.0"?><D:multistatus xmlns:D="DAV:">${hrefs}</D:multistatus>`,
          { status: 207 },
        );
      }
      case "MKCOL":
        if (dirs.has(rel)) return new Response("", { status: 405 });
        dirs.add(rel);
        return new Response("", { status: 201 });
      case "PUT": {
        const parent = rel.split("/").slice(0, -1).join("/");
        if (parent && !dirs.has(parent)) return new Response("", { status: 409 });
        files.set(rel, await bytesOf(init.body));
        return new Response("", { status: 201 });
      }
      case "DELETE":
        files.delete(rel);
        return new Response(null, { status: 204 });
      case "MOVE": {
        const to = decodeURIComponent(
          new URL(new Headers(init.headers).get("destination")!).pathname.slice(ROOT.length),
        ).replace(/^\/|\/$/g, "");
        const moved = [...files.keys()].filter((k) => k === rel || k.startsWith(`${rel}/`));
        if (!moved.length) return new Response("", { status: 404 });
        for (const k of moved) {
          files.set(to + k.slice(rel.length), files.get(k)!);
          files.delete(k);
        }
        for (const d of [...dirs]) {
          if (d !== rel && !d.startsWith(`${rel}/`)) continue;
          dirs.add(to + d.slice(rel.length));
          dirs.delete(d);
        }
        return new Response("", { status: 201 });
      }
      default: {
        const b = files.get(rel);
        return b ? new Response(b as BodyInit) : new Response("", { status: 404 });
      }
    }
  }) as typeof fetch;
}
