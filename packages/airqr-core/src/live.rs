//! Pull one QR at a time, interleaving RaptorQ blocks and then fresh repairs.
use qrcodegen::{Mask, QrCode, QrCodeEcc, QrSegment, Version};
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

    /// Source symbols needed before losses, after optional compression.
    pub fn source_symbols(&self) -> u32 {
        self.total
            .div_ceil(u32::from(self.encoder.get_config().symbol_size()))
    }

    /// One byte for side length followed by row-major grayscale modules.
    pub fn next_matrix(&mut self) -> anyhow::Result<Vec<u8>> {
        let mut frame = self.next_layers(1)?;
        for module in &mut frame[1..] {
            *module *= 255;
        }
        Ok(frame)
    }

    /// The visible luminance QR keeps its normal mask search. The remaining
    /// planes are sampled directly on its grid, so reuse its signalled mask.
    pub fn next_layers(&mut self, depth: u8) -> anyhow::Result<Vec<u8>> {
        anyhow::ensure!((1..=4).contains(&depth), "invalid layer count");
        let base = self.next_code(None)?;
        let mask = base.mask();
        let n = base.size();
        let mut labels = vec![0; (n * n + 1) as usize];
        labels[0] = n as u8;
        let mut qr = base;
        for bit in 0..depth {
            if bit > 0 {
                qr = self.next_code(Some(mask))?;
                anyhow::ensure!(qr.size() == n, "inconsistent QR dimensions");
            }
            for y in 0..n {
                for x in 0..n {
                    labels[1 + (y * n + x) as usize] |= u8::from(!qr.get_module(x, y)) << bit;
                }
            }
        }
        Ok(labels)
    }

    fn next_code(&mut self, mask: Option<Mask>) -> anyhow::Result<QrCode> {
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
        QrCode::encode_segments_advanced(
            &[QrSegment::make_bytes(&wire)],
            self.ecc,
            Version::MIN,
            Version::MAX,
            mask,
            true,
        )
        .map_err(|_| anyhow::anyhow!("reduce symbol size for this ECC"))
    }
}

#[cfg(all(test, not(target_arch = "wasm32")))]
mod tests {
    use super::*;
    use rqrr::{Grid, SimpleGrid};

    #[test]
    fn source_count_matches_encoded_blocks_and_survives_playback() {
        for compress in [true, false] {
            let mut session =
                LiveSource::new("x", &[7; 7000], 1500, QrCodeEcc::Low, compress).unwrap();
            let count = session.source_symbols();
            assert_eq!(
                count as usize,
                session
                    .sources
                    .iter()
                    .map(|block| block.len())
                    .sum::<usize>()
            );
            assert_eq!(count, if compress { 1 } else { 5 });
            session.next_layers(2).unwrap();
            assert_eq!(session.source_symbols(), count);
        }
    }

    #[test]
    fn layered_codes_preserve_each_original_packet_and_repairs() {
        let data: Vec<u8> = (0..7000).map(|i| (i % 251) as u8).collect();
        for size in [800, 2800] {
            let mut session = LiveSource::new("x", &data, size, QrCodeEcc::Low, false).unwrap();
            assert!(session.next_layers(0).is_err());
            assert!(session.next_layers(5).is_err());
            let mut decoder = crate::AirqrDecoder::new();
            let mut recovered = false;
            for _ in 0..5 {
                let frame = session.next_layers(4).unwrap();
                let side = frame[0] as usize;
                assert_eq!(frame.len(), 1 + side * side);
                for bit in 0..4 {
                    let grid = SimpleGrid::from_func(side, |x, y| {
                        frame[1 + x + side * y] & (1 << bit) == 0
                    });
                    let mut packet = vec![];
                    Grid::new(grid).decode_to(&mut packet).unwrap();
                    // Erase the first source packet to require a repair.
                    if packet[6..10] == [0; 4] || recovered {
                        continue;
                    }
                    if let crate::DecodeResult::Completed { data: result, .. } =
                        decoder.add_chunk(&packet)
                    {
                        assert_eq!(result, data);
                        recovered = true;
                    }
                }
            }
            assert!(recovered);
        }
    }
}
