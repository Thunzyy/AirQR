import { describe, expect, it } from "vitest";

import { repairMojibakeFilename } from "@web/utils/filenameMojibake";

describe("repairMojibakeFilename", () => {
  it("repairs UTF-8 read as Latin-1", () => {
    expect(repairMojibakeFilename("Ech\u00c3\u00a9ancier.pdf")).toBe(
      "Ech\u00e9ancier.pdf",
    );
  });

  it("repairs decomposed accents read as Latin-1", () => {
    expect(repairMojibakeFilename("Eche\u00cc\u0081ancier.pdf")).toBe(
      "Eche\u0301ancier.pdf",
    );
  });

  it("repairs UTF-8 read as Windows-1252", () => {
    expect(repairMojibakeFilename("l\u00e2\u20ac\u2122offre.pdf")).toBe(
      "l\u2019offre.pdf",
    );
  });

  it("repairs double mojibake", () => {
    expect(repairMojibakeFilename("Ech\u00c3\u0083\u00c2\u00a9ancier.pdf")).toBe(
      "Ech\u00e9ancier.pdf",
    );
  });

  it.each([
    "report.pdf",
    "Ech\u00e9ancier.pdf",
    "caf\u00e9.txt",
    "\u00c4rger \u00fcber \u00df.pdf",
    "\u65e5\u672c\u8a9e.txt",
    "\u{1f4c4} r\u00e9sum\u00e9.docx",
    "",
  ])("keeps %j unchanged", (name) => {
    expect(repairMojibakeFilename(name)).toBe(name);
  });
});
