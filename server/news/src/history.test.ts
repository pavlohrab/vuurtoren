import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HISTORY_FILE, readHistory, readPreviousLabels, recordTheme } from "./history.js";

const dir = () => mkdtempSync(join(tmpdir(), "news-history-"));
const theme = (n: number) => ({ topic: `Onderwerp ${n}`, plot: `Plot ${n}.` });
const day = (n: number) => new Date(Date.UTC(2026, 0, 1 + n)).toISOString().slice(0, 10);

describe("the stories history", () => {
  it("is empty when the file is missing", () => {
    expect(readHistory(dir())).toEqual([]);
  });

  it("is empty when the file is corrupt or has the wrong shape", () => {
    const d = dir();
    writeFileSync(join(d, HISTORY_FILE), "{not json");
    expect(readHistory(d)).toEqual([]);
    writeFileSync(join(d, HISTORY_FILE), JSON.stringify({ date: "2026-12-01" }));
    expect(readHistory(d)).toEqual([]);
  });

  it("skips entries without a date, topic and plot", () => {
    const d = dir();
    writeFileSync(
      join(d, HISTORY_FILE),
      JSON.stringify([{ date: "2026-12-01", ...theme(1) }, { date: "2026-12-02", topic: 3 }, null]),
    );
    expect(readHistory(d)).toEqual([{ date: "2026-12-01", ...theme(1) }]);
  });

  it("appends a day's theme once and keeps the last 60", () => {
    const d = dir();
    for (let n = 0; n < 65; n++) recordTheme(d, day(n), theme(n));
    // The same day again replaces its entry.
    recordTheme(d, day(64), theme(99));
    const h = readHistory(d);
    expect(h).toHaveLength(60);
    expect(h[0]).toEqual({ date: day(5), ...theme(5) });
    expect(h.at(-1)).toEqual({ date: day(64), ...theme(99) });
    expect(h.filter((e) => e.date === day(64))).toHaveLength(1);
    // One entry per line keeps the file small and readable.
    expect(readFileSync(join(d, HISTORY_FILE), "utf8").trim().split("\n")).toHaveLength(62);
  });

  it("starts over from a corrupt file", () => {
    const d = dir();
    writeFileSync(join(d, HISTORY_FILE), "oops");
    recordTheme(d, "2026-12-04", theme(1));
    expect(readHistory(d)).toEqual([{ date: "2026-12-04", ...theme(1) }]);
  });
});

describe("the previous day's labels", () => {
  const drafts = (d: string, date: string, body: object) =>
    writeFileSync(join(d, `drafts-${date}.json`), JSON.stringify({ date, ...body }));

  it("are nothing without an earlier drafts file", () => {
    const d = dir();
    drafts(d, "2026-12-04", { labels: ["vandaag"] });
    expect(readPreviousLabels(d, "2026-12-04")).toEqual([]);
    expect(readPreviousLabels(dir(), "2026-12-04")).toEqual([]);
  });

  it("come from the newest drafts file before the date", () => {
    const d = dir();
    drafts(d, "2026-12-01", { labels: ["oud"] });
    drafts(d, "2026-12-02", { labels: ["Storing bij NS", "Kabinet en ov"] });
    drafts(d, "2026-12-04", { labels: ["morgen"] });
    expect(readPreviousLabels(d, "2026-12-03")).toEqual(["Storing bij NS", "Kabinet en ov"]);
  });

  it("are the news titles in a file without labels, and nothing in a broken file", () => {
    const d = dir();
    drafts(d, "2026-12-02", {
      items: [
        { kind: "news", title: "Geen trein" },
        { kind: "story", title: "Soep voor Els" },
      ],
    });
    expect(readPreviousLabels(d, "2026-12-03")).toEqual(["Geen trein"]);
    writeFileSync(join(d, "drafts-2026-12-02.json"), "{not json");
    expect(readPreviousLabels(d, "2026-12-03")).toEqual([]);
  });
});
