import { describe, expect, it } from "vitest";
import { type PlaceKind, placeName } from "./place.js";

describe("the name of the place you chose", () => {
  it.each<[PlaceKind, string, string, string]>([
    ["server", "your server", "this server", "on this server"],
    ["computer", "your computer", "your computer", "on your computer"],
    ["folder", "the folder", "this folder", "in this folder"],
    ["webdav", "the WebDAV address", "this WebDAV address", "at this WebDAV address"],
  ])("%s", (kind, the, here, inside) => {
    expect(placeName(kind)).toBe(the);
    expect(placeName(kind, "this")).toBe(here);
    expect(placeName(kind, "in")).toBe(inside);
  });

  it("starts a sentence with a capital", () => {
    expect(placeName("server", "This")).toBe("This server");
    expect(placeName("webdav", "The")).toBe("The WebDAV address");
    expect(placeName("computer", "The")).toBe("Your computer");
  });
});
