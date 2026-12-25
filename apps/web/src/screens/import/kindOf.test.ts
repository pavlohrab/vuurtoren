import { describe, expect, it } from "vitest";
import { asLink, fileKind, kindOf, partOf, siteOf } from "./kindOf.js";

describe("kindOf", () => {
  it.each([
    "https://nos.nl/artikel/2500000-een-nieuwe-brug",
    "http://example.com",
    "HTTPS://NOS.NL/a",
    "  https://nos.nl/artikel/1\n",
    "www.nos.nl",
    "nos.nl/artikel/1",
    "https://nl.wikipedia.org/wiki/Brug_(bouwwerk)?a=b#c",
    "https://münchen.example/straße",
    "https://localhost/a",
    "http://localhost:8080/a",
    "http://192.168.1.4/a",
    "NOS.NL/artikel/1",
    "Nos.nl/artikel/1",
    "(https://nos.nl/a)",
    "<https://nos.nl/a>",
    "[nos.nl/a]",
  ])("%s is a link", (t) => expect(kindOf(t)).toBe("url"));

  it.each([
    "",
    "   ",
    "Fiets",
    "https://",
    "https://nos",
    "Ik fiets naar huis.",
    "https://nos.nl/artikel/1 Een nieuwe brug.",
    "https://nos.nl/artikel/1\nEen nieuwe brug.",
    "Een nieuwe brug: https://nos.nl/artikel/1",
    "https://nos.nl/a https://nos.nl/b",
    "https://nos.nl/a\nhttps://nos.nl/b",
    "huis.De",
    "1.5/2",
    "Ja.Nee/Misschien",
    "(huis)",
    "en/of",
    "a.b.",
    "naam@voorbeeld.nl",
    "javascript:alert(1)",
    "file:///home/les.pdf",
  ])("%j is a text", (t) => expect(kindOf(t)).toBe("paste"));

  it("a link typed without https gets it, and another one stays as it is", () => {
    expect(asLink(" www.nos.nl/a ")).toBe("https://www.nos.nl/a");
    expect(asLink("http://nos.nl/a")).toBe("http://nos.nl/a");
  });

  it("a link in brackets goes without them, and one that ends in a bracket keeps it", () => {
    expect(asLink("(https://nos.nl/a)")).toBe("https://nos.nl/a");
    expect(asLink("<nos.nl/a>")).toBe("https://nos.nl/a");
    expect(asLink("https://nl.wikipedia.org/wiki/Brug_(bouwwerk)")).toBe(
      "https://nl.wikipedia.org/wiki/Brug_(bouwwerk)",
    );
  });

  it("names the site of a link", () => {
    expect(siteOf("https://www.nos.nl/artikel/1")).toBe("nos.nl");
    expect(siteOf("nos.nl/artikel/1")).toBe("nos.nl");
  });
});

describe("fileKind", () => {
  it.each([
    ["les.pdf", "application/pdf", "pdf"],
    ["LES.PDF", "", "pdf"],
    ["page.jpg", "image/jpeg", "image"],
    ["page.heic", "", "image"],
    ["woorden.apkg", "", "deck"],
    ["collection.colpkg", "application/zip", "deck"],
    ["les.docx", "application/vnd.ms-word", null],
    ["les.txt", "text/plain", null],
  ])("%s", (name, type, kind) => expect(fileKind({ name, type })).toBe(kind));
});

describe("partOf: what the one sheet shows", () => {
  const none = { content: "", url: "", pdfFile: null, imageFile: null };
  const file = new File(["x"], "a");
  const field = (slot: string) => ({ part: "field", slot });

  it("is the field, for a text or a link", () => {
    expect(partOf(none, "paste", null)).toEqual(field("content"));
    expect(partOf(none, "url", null)).toEqual(field("url"));
    expect(partOf({ ...none, url: "u" }, "paste", null)).toEqual(field("url"));
    expect(partOf({ ...none, content: "c" }, "url", null)).toEqual(field("content"));
    expect(partOf({ ...none, content: "c", url: "u" }, "url", null)).toEqual(field("url"));
    expect(partOf({ ...none, content: "c", url: "u" }, "paste", null)).toEqual(field("content"));
  });

  it("stays with the one that is edited, also once it is empty", () => {
    expect(partOf({ ...none, url: "u" }, "paste", "content")).toEqual(field("content"));
  });

  it("is the file of its address, or a file where nothing else is", () => {
    const both = { ...none, content: "c", pdfFile: file, imageFile: file };
    expect(partOf(both, "pdf", null)).toEqual({ part: "file", slot: "pdfFile" });
    expect(partOf(both, "image", null)).toEqual({ part: "file", slot: "imageFile" });
    expect(partOf(both, "paste", null)).toEqual(field("content"));
    expect(partOf({ ...none, imageFile: file }, "paste", null)).toEqual({
      part: "file",
      slot: "imageFile",
    });
    expect(partOf({ ...none, pdfFile: file }, "image", null)).toEqual({
      part: "file",
      slot: "pdfFile",
    });
    expect(partOf({ ...none, content: "c" }, "pdf", null)).toEqual(field("content"));
  });

  it("is the other file where the file of the address is gone, and then what the field held", () => {
    const d = { ...none, content: "c", url: "u" };
    expect(partOf({ ...d, imageFile: file }, "pdf", null)).toEqual({
      part: "file",
      slot: "imageFile",
    });
    expect(partOf(d, "pdf", null, "url")).toEqual(field("url"));
    expect(partOf(d, "paste", null, "url")).toEqual(field("content"));
  });

  it("is the story for its address", () => {
    expect(partOf({ ...none, content: "c" }, "story", null)).toEqual({ part: "story" });
  });
});
