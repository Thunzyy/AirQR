//! Repair of file names whose UTF-8 bytes were read as Latin-1 / Windows-1252.
//!
//! Files reach AirQR with names such as `EchÃ©ancier.pdf` (for `Echéancier.pdf`)
//! when a browser or mail client decoded a UTF-8 `Content-Disposition` as
//! Latin-1. AirQR carries names byte-exact, so it used to put that broken name
//! in every GIF, history entry and saved file. Decoders repair it so GIFs that
//! already carry such a name still decode to the intended one.

/// Most mojibake is a single wrong decode; allow a couple of nested ones.
const MAX_REPAIR_PASSES: usize = 3;

/// Returns `name` with UTF-8-read-as-Latin-1 mojibake undone, or `name`
/// unchanged when it is not such mojibake.
///
/// A name is only rewritten when every character maps back to one Latin-1 /
/// Windows-1252 byte and those bytes form valid UTF-8 containing at least one
/// multi-byte sequence. Real names in Latin-1 scripts (`café.txt`, `Ärger.pdf`)
/// do not form valid UTF-8 that way and stay untouched.
pub fn repair_mojibake_filename(name: &str) -> String {
    let mut current = name.to_string();
    for _ in 0..MAX_REPAIR_PASSES {
        match undo_latin1_decode(&current) {
            Some(repaired) => current = repaired,
            None => break,
        }
    }
    current
}

fn undo_latin1_decode(text: &str) -> Option<String> {
    if text.is_ascii() {
        return None;
    }
    let mut bytes = Vec::with_capacity(text.len());
    for character in text.chars() {
        bytes.push(single_byte_for(character)?);
    }
    String::from_utf8(bytes).ok()
}

fn single_byte_for(character: char) -> Option<u8> {
    let code = character as u32;
    if code <= 0xFF {
        return Some(code as u8);
    }
    // Windows-1252 assigns printable characters to 0x80..=0x9F.
    let byte = match character {
        '\u{20AC}' => 0x80,
        '\u{201A}' => 0x82,
        '\u{0192}' => 0x83,
        '\u{201E}' => 0x84,
        '\u{2026}' => 0x85,
        '\u{2020}' => 0x86,
        '\u{2021}' => 0x87,
        '\u{02C6}' => 0x88,
        '\u{2030}' => 0x89,
        '\u{0160}' => 0x8A,
        '\u{2039}' => 0x8B,
        '\u{0152}' => 0x8C,
        '\u{017D}' => 0x8E,
        '\u{2018}' => 0x91,
        '\u{2019}' => 0x92,
        '\u{201C}' => 0x93,
        '\u{201D}' => 0x94,
        '\u{2022}' => 0x95,
        '\u{2013}' => 0x96,
        '\u{2014}' => 0x97,
        '\u{02DC}' => 0x98,
        '\u{2122}' => 0x99,
        '\u{0161}' => 0x9A,
        '\u{203A}' => 0x9B,
        '\u{0153}' => 0x9C,
        '\u{017E}' => 0x9E,
        '\u{0178}' => 0x9F,
        _ => return None,
    };
    Some(byte)
}

#[cfg(test)]
mod tests {
    use super::repair_mojibake_filename;

    #[test]
    fn repairs_utf8_read_as_latin1() {
        assert_eq!(
            repair_mojibake_filename("Ech\u{c3}\u{a9}ancier.pdf"),
            "Ech\u{e9}ancier.pdf"
        );
    }

    #[test]
    fn repairs_decomposed_accents_read_as_latin1() {
        // NFD "é" is "e" + U+0301, UTF-8 CC 81.
        assert_eq!(
            repair_mojibake_filename("Eche\u{cc}\u{81}ancier.pdf"),
            "Eche\u{301}ancier.pdf"
        );
    }

    #[test]
    fn repairs_utf8_read_as_windows_1252() {
        // "’" is UTF-8 E2 80 99, shown as "â€™" in Windows-1252.
        assert_eq!(
            repair_mojibake_filename("l\u{e2}\u{20ac}\u{2122}offre.pdf"),
            "l\u{2019}offre.pdf"
        );
    }

    #[test]
    fn repairs_double_mojibake() {
        assert_eq!(
            repair_mojibake_filename("Ech\u{c3}\u{83}\u{c2}\u{a9}ancier.pdf"),
            "Ech\u{e9}ancier.pdf"
        );
    }

    #[test]
    fn keeps_correct_and_ascii_names() {
        for name in [
            "report.pdf",
            "Ech\u{e9}ancier.pdf",
            "caf\u{e9}.txt",
            "\u{c4}rger \u{fc}ber \u{df}.pdf",
            "\u{65e5}\u{672c}\u{8a9e}.txt",
            "\u{1f4c4} r\u{e9}sum\u{e9}.docx",
            "",
        ] {
            assert_eq!(repair_mojibake_filename(name), name);
        }
    }
}
