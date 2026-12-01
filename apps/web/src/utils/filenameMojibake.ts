/** Most mojibake is a single wrong decode; allow a couple of nested ones. */
const MAX_REPAIR_PASSES = 3;

/** Windows-1252 assigns printable characters to bytes 0x80..0x9F. */
const WINDOWS_1252_BYTES: ReadonlyMap<number, number> = new Map([
  [0x20ac, 0x80],
  [0x201a, 0x82],
  [0x0192, 0x83],
  [0x201e, 0x84],
  [0x2026, 0x85],
  [0x2020, 0x86],
  [0x2021, 0x87],
  [0x02c6, 0x88],
  [0x2030, 0x89],
  [0x0160, 0x8a],
  [0x2039, 0x8b],
  [0x0152, 0x8c],
  [0x017d, 0x8e],
  [0x2018, 0x91],
  [0x2019, 0x92],
  [0x201c, 0x93],
  [0x201d, 0x94],
  [0x2022, 0x95],
  [0x2013, 0x96],
  [0x2014, 0x97],
  [0x02dc, 0x98],
  [0x2122, 0x99],
  [0x0161, 0x9a],
  [0x203a, 0x9b],
  [0x0153, 0x9c],
  [0x017e, 0x9e],
  [0x0178, 0x9f],
]);

const strictUtf8 = new TextDecoder("utf-8", { fatal: true });

function undoLatin1Decode(text: string): string | null {
  const bytes: number[] = [];
  let hasNonAscii = false;
  for (const character of text) {
    const codePoint = character.codePointAt(0) ?? 0;
    const byte =
      codePoint <= 0xff ? codePoint : WINDOWS_1252_BYTES.get(codePoint);
    if (byte === undefined) return null;
    if (byte >= 0x80) hasNonAscii = true;
    bytes.push(byte);
  }
  if (!hasNonAscii) return null;
  try {
    return strictUtf8.decode(new Uint8Array(bytes));
  } catch {
    return null;
  }
}

/**
 * Returns `name` with UTF-8-read-as-Latin-1 mojibake undone, or `name`
 * unchanged when it is not such mojibake.
 *
 * Files can reach AirQR named `EchÃ©ancier.pdf` (for `Echéancier.pdf`) when a
 * browser or mail client decoded a UTF-8 `Content-Disposition` as Latin-1,
 * and GIFs encoded from them carry that name. A name is only rewritten when
 * every character maps back to one Latin-1 / Windows-1252 byte and those bytes
 * form valid UTF-8 with at least one multi-byte sequence, so real names such
 * as `café.txt` stay untouched.
 *
 * Mirrors `repair_mojibake_filename` in `packages/airqr-core/src/filename.rs`;
 * the web keeps its own copy because the committed wasm bundles predate it.
 */
export function repairMojibakeFilename(name: string): string {
  let current = name;
  for (let pass = 0; pass < MAX_REPAIR_PASSES; pass += 1) {
    const repaired = undoLatin1Decode(current);
    if (repaired === null) break;
    current = repaired;
  }
  return current;
}
