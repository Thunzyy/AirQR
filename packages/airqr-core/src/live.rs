//! Pull one QR at a time, interleaving RaptorQ blocks and then fresh repairs.
use qrcodegen::{QrCode, QrCodeEcc};
use raptorq::{Encoder, EncodingPacket};
use std::io::Write;

// The first wire byte must stay zero. Values 1 and 2 identify chunked transfers.
pub const MAX_FILE: usize = (1 << 24) - 1 - 5;

pub struct LiveSource {
    encoder: Encoder,
    sources: Vec<std::vec::IntoIter<EncodingPacket>>,
    repairs: Vec<u32>,
    total: u32,
    ecc: QrCodeEcc,
    next_block: usize,
}

impl LiveSource {
    pub fn new(
        name: &str,
        data: &[u8],
        size: u16,
        ecc: QrCodeEcc,
        compress: bool,
    ) -> anyhow::Result<Self> {
        anyhow::ensure!((64..=2943).contains(&size), "invalid symbol size");
        anyhow::ensure!(
            data.len() + name.len() <= MAX_FILE && name.len() <= 4096,
            "live input too large"
        );
        let mut payload = vec![0];
        payload.extend_from_slice(&(name.len() as u32).to_be_bytes());
        payload.extend_from_slice(name.as_bytes());
        payload.extend_from_slice(data);
        if compress {
            let mut deflater =
                flate2::write::DeflateEncoder::new(vec![2], flate2::Compression::fast());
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
        let sources: Vec<_> = blocks
            .iter()
            .map(|b| b.source_packets().into_iter())
            .collect();
        let repairs = vec![0u32; blocks.len()];
        Ok(Self {
            encoder,
            sources,
            repairs,
            total,
            ecc,
            next_block: 0,
        })
    }

    /// One byte for side length followed by row-major grayscale modules.
    pub fn next_matrix(&mut self) -> anyhow::Result<Vec<u8>> {
        let blocks = self.encoder.get_block_encoders();
        let i = self.next_block;
        self.next_block = (i + 1) % blocks.len();
        let repairs = &mut self.repairs;
        let sources = &mut self.sources;
        let packet = if let Some(packet) = sources[i].next() {
            packet
        } else {
            // Reserve room for source symbols in the 24-bit encoding symbol ID.
            anyhow::ensure!(repairs[i] < 0xff0000, "restart the live session");
            let mut batch = blocks[i].repair_packets(repairs[i], 1);
            repairs[i] += 1;
            batch.pop().unwrap()
        };
        let mut wire = Vec::with_capacity(packet.data().len() + 10);
        wire.extend_from_slice(&self.total.to_be_bytes());
        wire.extend_from_slice(&self.encoder.get_config().symbol_size().to_be_bytes());
        wire.extend_from_slice(&packet.payload_id().serialize());
        wire.extend_from_slice(packet.data());
        let qr = QrCode::encode_binary(&wire, self.ecc)
            .map_err(|_| anyhow::anyhow!("reduce symbol size for this ECC"))?;
        let n = qr.size();
        let mut frame = Vec::with_capacity((n * n + 1) as usize);
        frame.push(n as u8);
        for y in 0..n {
            for x in 0..n {
                frame.push(if qr.get_module(x, y) { 0 } else { 255 });
            }
        }
        Ok(frame)
    }
}
