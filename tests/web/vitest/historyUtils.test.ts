import { describe, expect, it } from "vitest";

import { buildNoteFilename } from "@web/utils/noteDetection";
import {
  buildBulkDownloadArchiveEntries,
  createHistoryItem,
  formatBulkDownloadArchiveName,
  getVersionedHistoryTitle,
  normalizeHistoryItem,
  resolveHistoryDownloadFilename,
} from "@web/utils/history";

describe("history utils", () => {
  it("normalizes binary payloads and array-like chunk minima from loose storage records", () => {
    const fileData = new Uint8Array([1, 2, 3]).buffer;
    const chunkMinFrames = {
      0: "12",
      1: 13,
      length: 2,
    };

    const item = normalizeHistoryItem({
      id: "scan-1",
      origin: "scanned",
      title: "capture.gif",
      date: "2026-04-02T10:00:00.000Z",
      fileData,
      chunkMinFrames,
    });

    expect(item.fileData).toBeInstanceOf(Uint8Array);
    expect(Array.from(item.fileData as Uint8Array)).toEqual([1, 2, 3]);
    expect(item.chunkMinFrames).toEqual([12, 13]);
    expect(item.mimeType).toBe("image/gif");
  });

  it("creates text history items for transport note filenames", () => {
    const item = createHistoryItem({
      id: "note-1",
      origin: "generated",
      filename: buildNoteFilename("markdown"),
      fileData: new TextEncoder().encode("# hello"),
    });

    expect(item.type).toBe("text");
    expect(item.mimeType).toBe("text/plain");
    expect(item.title).toBe("note.md");
  });

  it("normalizes note-like records to friendly text items", () => {
    const item = normalizeHistoryItem({
      id: "note-2",
      origin: "scanned",
      title: "__airqr_note__.py",
      fileData: new TextEncoder().encode("print('ok')"),
    });

    expect(item.type).toBe("text");
    expect(item.mimeType).toBe("text/plain");
    expect(item.title).toBe("note.py");
  });

  it("treats text mime types as text items even when raw storage tagged them as files", () => {
    const item = normalizeHistoryItem({
      id: "note-3",
      origin: "scanned",
      type: "file",
      title: "note.md",
      mimeType: "text/plain",
      fileData: new TextEncoder().encode("# hello"),
    });

    expect(item.type).toBe("text");
    expect(item.title).toBe("note.md");
  });

  it("infers previewable media MIME types from filenames when storage omitted them", () => {
    expect(normalizeHistoryItem({ title: "photo.jpeg" }).mimeType).toBe("image/jpeg");
    expect(normalizeHistoryItem({ title: "clip.mp4" }).mimeType).toBe("video/mp4");
    expect(normalizeHistoryItem({ title: "document.pdf" }).mimeType).toBe("application/pdf");

    const created = createHistoryItem({
      id: "scan-photo-1",
      origin: "scanned",
      filename: "capture.png",
      fileData: new Uint8Array([1, 2, 3]),
    });

    expect(created.mimeType).toBe("image/png");
    expect(created.type).toBe("file");
  });

  it("versions repeated note titles while preserving the extension", () => {
    const title = getVersionedHistoryTitle(
      [
        { title: "note.md" },
        { title: "note (2).md" },
        { title: "capture.gif" },
      ],
      "note.md"
    );

    expect(title).toBe("note (3).md");
  });

  it("stores the date category that matches the item timestamp", () => {
    const DAY = 24 * 60 * 60 * 1000;
    const create = (timestamp: number) =>
      createHistoryItem({
        id: `item-${timestamp}`,
        origin: "scanned",
        filename: "scan.bin",
        fileData: new Uint8Array([1]),
        timestamp,
      }).category;

    expect(create(Date.now())).toBe("today");
    expect(create(Date.now() - DAY)).toBe("yesterday");
    expect(create(Date.now() - 5 * DAY)).toBe("older");
  });

  it("adds the missing extension a downloaded history file needs", () => {
    expect(resolveHistoryDownloadFilename("capture", "image/gif")).toBe("capture.gif");
    expect(resolveHistoryDownloadFilename("bundle.tar", "application/zip")).toBe("bundle.zip");
    expect(resolveHistoryDownloadFilename("note", "text/plain")).toBe("note.txt");
    expect(resolveHistoryDownloadFilename("report.pdf", "application/pdf")).toBe("report.pdf");
  });

  it("names the bulk download archive after the local date and time", () => {
    expect(formatBulkDownloadArchiveName(new Date(2026, 10, 9, 7, 5))).toBe(
      "airqr-history-20261109-0705.zip"
    );
  });

  it("builds archive entries with unique file names", () => {
    const entries = buildBulkDownloadArchiveEntries([
      { title: "photo", mimeType: "image/gif", data: new Uint8Array([1]) },
      { title: "photo.gif", mimeType: "image/gif", data: new Uint8Array([2]) },
      { title: "photo.gif", mimeType: "image/gif", data: new Uint8Array([3]) },
      { title: "notes", mimeType: "text/plain", data: new Uint8Array([4]) },
    ]);

    expect(Object.keys(entries)).toEqual([
      "photo.gif",
      "photo (2).gif",
      "photo (3).gif",
      "notes.txt",
    ]);
    expect(Array.from(entries["photo (3).gif"])).toEqual([3]);
    expect(entries["notes.txt"]).toBeInstanceOf(Uint8Array);
  });

  it.each([
    ["explicit and nested versions", [
      "A (007).PDF", "a.pdf", "A.pdf", "a (8).pdf", "a (8).pdf", "a.pdf",
      "a (0).txt", "a.txt", "a.txt", "a (99).txt", "A.TXT",
    ]],
    ["extensions and literal punctuation", [
      ".env (4)", ".env", ".ENV", ".env.local", ".env.local",
      "a+b[1].tar (3).gz", "A+B[1].tar.gz", "a+b[1].tar.gz", "a.", "a.",
      "readme", "README", "readme (2)", "readme",
    ]],
    ["Unicode case matching", [
      "ς (7).pdf", "σ.pdf", "Σ.PDF", "K (8)", "K", "k",
      "ß (3)", "SS", "ss", "İ", "i\u0307", "ı (9)", "I", "i",
    ]],
    ["large numeric suffixes", [
      "a (" + "9".repeat(310) + ")", "a", "a", "b (1000000000000000000000)", "b", "b", "b",
    ]],
  ] as const)("matches sequential history naming for %s", (_, titles) => {
    const sources = titles.map((title, index) => ({ title, data: Uint8Array.of(index) }));
    const used: { title: string }[] = [];
    const expected = new Map<string, Uint8Array>();
    for (const source of sources) {
      const title = getVersionedHistoryTitle(used, source.title);
      used.push({ title });
      expected.set(title, source.data);
    }

    const entries = buildBulkDownloadArchiveEntries(sources);
    expect(Object.keys(entries)).toEqual([...expected.keys()]);
    for (const [title, data] of expected) expect(entries[title]).toBe(data);
  });

  it("indexes only flat, resolved names and keeps prototype keys safe", () => {
    const entries = buildBulkDownloadArchiveEntries([
      { title: "..\\dir\\ photo (5).gif ", data: Uint8Array.of(1) },
      { title: "../photo", mimeType: "image/gif", data: Uint8Array.of(2) },
      { title: "Photo.gif", data: Uint8Array.of(3) },
      { title: "bundle.pdf", mimeType: "application/zip", data: Uint8Array.of(4) },
      { title: "bundle.zip", data: Uint8Array.of(5) },
      { title: "path/", data: Uint8Array.of(6) },
      { title: "...", data: Uint8Array.of(7) },
      { title: "__proto__", data: Uint8Array.of(8) },
      { title: "__proto__", data: Uint8Array.of(9) },
      { title: "constructor", data: Uint8Array.of(10) },
    ]);

    expect(Object.getPrototypeOf(entries)).toBeNull();
    expect(Object.keys(entries)).toEqual([
      "photo (5).gif", "photo.gif", "Photo (6).gif", "bundle.zip", "bundle (2).zip",
      "file", "file (2)", "__proto__", "__proto__ (2)", "constructor",
    ]);
  });

  it("strips folder separators from archive entry names", () => {
    const entries = buildBulkDownloadArchiveEntries([
      { title: "../evil/name.txt", mimeType: "text/plain", data: new Uint8Array([1]) },
    ]);

    expect(Object.keys(entries)).toEqual(["name.txt"]);
  });

  it("keeps dot-only and prototype-like titles as ordinary archive entries", () => {
    const entries = buildBulkDownloadArchiveEntries([
      { title: "x/..", data: new Uint8Array([1]) },
      { title: "__proto__", data: new Uint8Array([2]) },
    ]);

    expect(Object.keys(entries)).toEqual(["file", "__proto__"]);
    expect(Array.from(entries["__proto__"])).toEqual([2]);
  });
});
