import { render } from "@testing-library/react";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UpLink } from "./UpLink.js";

const links = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock("@tanstack/react-router", async (real) => ({
  ...(await real<typeof import("@tanstack/react-router")>()),
  Link: (p: Record<string, unknown>) => (links.push(p), (<a>{p.children as ReactNode}</a>)),
}));

function tsx(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? tsx(join(dir, e.name))
      : e.name.endsWith(".tsx") && !e.name.includes(".test.")
        ? [join(dir, e.name)]
        : [],
  );
}
const SCREENS_TSX = tsx("src/screens");
const read = (f: string) => readFileSync(f, "utf8");

describe("UpLink", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("a Back link carries the back type, and nothing where types are missing", () => {
    vi.stubGlobal("CSS", { supports: () => true });
    render(<UpLink to="/settings">All settings</UpLink>);
    expect(links.at(-1)).toMatchObject({ to: "/settings" });
    const { viewTransition } = links.at(-1) as {
      viewTransition: { types: (i: object) => unknown };
    };
    expect(viewTransition.types({ toLocation: { pathname: "/settings" } })).toEqual(["back"]);
    vi.stubGlobal("CSS", { supports: () => false });
    render(<UpLink to="/settings">All settings</UpLink>);
    expect(links.at(-1)).toMatchObject({ viewTransition: false });
  });
  it("a Back link replaces the screen, so a later history Back never slides the wrong way", () => {
    render(<UpLink to="/settings">All settings</UpLink>);
    expect(links.at(-1)).toMatchObject({ to: "/settings", replace: true });
  });
  it("no Back link is a plain Link", () => {
    const plain = /<Link\b[^>]*>\s*(<ArrowLeft|<ChevronLeft|Back to |<span aria-hidden>‹)/g;
    expect(SCREENS_TSX.flatMap((f) => [...read(f).matchAll(plain)].map(() => f))).toEqual([]);
  });
});
