//! Experimental pull-based sender. The reader controls frame production via
//! pipe backpressure. No GIF, frame collection or file writes.
use airqr_core::{AirqrDecoder, DecodeResult};
use qrcodegen::QrCodeEcc;
use std::io::{self, Read, Write};
use std::path::Path;

fn send(
    path: &Path,
    size: u16,
    ecc: QrCodeEcc,
    compress: bool,
    mut out: impl Write,
) -> anyhow::Result<()> {
    anyhow::ensure!((64..=2943).contains(&size), "invalid symbol size");
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| anyhow::anyhow!("invalid filename"))?;
    let mut data = Vec::new();
    std::fs::File::open(path)?
        .take(airqr_core::live::MAX_FILE as u64 + 1)
        .read_to_end(&mut data)?;
    let mut source = airqr_core::live::LiveSource::new(name, &data, size, ecc, compress)?;
    drop(data);
    loop {
        let frame = source.next_matrix()?;
        if let Err(e) = out.write_all(&frame).and_then(|_| out.flush()) {
            if e.kind() == io::ErrorKind::BrokenPipe {
                return Ok(());
            }
            return Err(e.into());
        }
    }
}

fn receive() -> anyhow::Result<()> {
    let mut decoder = AirqrDecoder::new();
    let mut input = io::stdin().lock();
    let mut out = io::stdout().lock();
    loop {
        let mut len = [0; 2];
        input.read_exact(&mut len)?;
        let n = u16::from_be_bytes(len) as usize;
        anyhow::ensure!((11..=2953).contains(&n), "invalid QR size");
        let mut wire = vec![0; n];
        input.read_exact(&mut wire)?;
        anyhow::ensure!(
            u32::from_be_bytes(wire[..4].try_into()?) <= 32 * 1024 * 1024,
            "oversize session"
        );
        match decoder.add_chunk(&wire) {
            DecodeResult::Completed { data, .. } => {
                out.write_all(b"1")?;
                out.write_all(&data)?;
                return Ok(());
            }
            DecodeResult::Progress { .. } => out.write_all(b"0")?,
            DecodeResult::Error(e) => anyhow::bail!(e),
        }
        out.flush()?;
    }
}

fn main() -> anyhow::Result<()> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    match args.as_slice() {
        [cmd] if cmd == "receive" => receive(),
        [cmd, path, size, level] if cmd == "send" || cmd == "auto" => {
            let ecc = match level.as_str() {
                "L" => QrCodeEcc::Low,
                "M" => QrCodeEcc::Medium,
                "Q" => QrCodeEcc::Quartile,
                "H" => QrCodeEcc::High,
                _ => anyhow::bail!("expected L/M/Q/H"),
            };
            send(
                Path::new(path),
                size.parse()?,
                ecc,
                cmd == "auto",
                io::stdout().lock(),
            )
        }
        _ => anyhow::bail!("live_qr (send|auto) FILE SIZE ECC | live_qr receive"),
    }
}
