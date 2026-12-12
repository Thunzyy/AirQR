//! Experimental pull-based sender. The reader controls frame production via
//! pipe backpressure. No GIF, frame collection or file writes.
use airqr_core::{AirqrDecoder, DecodeResult};
use qrcodegen::{QrCode, QrCodeEcc};
use raptorq::Encoder;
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
    let mut payload = vec![0];
    payload.extend_from_slice(&(name.len() as u32).to_be_bytes());
    payload.extend_from_slice(name.as_bytes());
    const LIMIT: u64 = 32 * 1024 * 1024;
    std::fs::File::open(path)?
        .take(LIMIT + 1)
        .read_to_end(&mut payload)?;
    anyhow::ensure!(
        payload.len() <= LIMIT as usize,
        "live prototype limit is 32 MiB"
    );
    if compress {
        let mut deflater = flate2::write::DeflateEncoder::new(vec![2], flate2::Compression::fast());
        deflater.write_all(&payload[1..])?;
        let candidate = deflater.finish()?;
        if candidate.len() < payload.len() {
            payload = candidate;
        }
    }
    let total = payload.len() as u32;
    let encoder = Encoder::with_defaults(&payload, size);
    drop(payload);
    let blocks = encoder.get_block_encoders();
    let mut sources: Vec<_> = blocks
        .iter()
        .map(|b| b.source_packets().into_iter())
        .collect();
    let mut repairs = vec![0u32; blocks.len()];
    let mut wire = Vec::with_capacity(size as usize + 10);
    for i in (0..blocks.len()).cycle() {
        let packet = if let Some(packet) = sources[i].next() {
            packet
        } else {
            // Reserve room for source symbols in the 24-bit encoding symbol ID.
            anyhow::ensure!(repairs[i] < 0xff0000, "restart the live session");
            let mut batch = blocks[i].repair_packets(repairs[i], 1);
            repairs[i] += 1;
            batch.pop().unwrap()
        };
        wire.clear();
        wire.extend_from_slice(&total.to_be_bytes());
        wire.extend_from_slice(&encoder.get_config().symbol_size().to_be_bytes());
        wire.extend_from_slice(&packet.payload_id().serialize());
        wire.extend_from_slice(packet.data());
        let qr = QrCode::encode_binary(&wire, ecc)
            .map_err(|_| anyhow::anyhow!("reduce symbol size for this ECC"))?;
        let n = qr.size();
        let mut frame = Vec::with_capacity((n * n + 1) as usize);
        frame.push(n as u8);
        for y in 0..n {
            for x in 0..n {
                frame.push(if qr.get_module(x, y) { 0 } else { 255 });
            }
        }
        if let Err(e) = out.write_all(&frame).and_then(|_| out.flush()) {
            if e.kind() == io::ErrorKind::BrokenPipe {
                return Ok(());
            }
            return Err(e.into());
        }
    }
    Ok(())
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
