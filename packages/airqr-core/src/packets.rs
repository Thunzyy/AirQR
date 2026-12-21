//! A frame budget includes source symbols. RaptorQ takes repairs *per block*.
use raptorq::{Encoder, EncodingPacket};

/// Preserve every source packet even if the requested budget is too small.
pub fn with_budget(encoder: &Encoder, frames: u32) -> Vec<EncodingPacket> {
    let blocks = encoder.get_block_encoders();
    let mut packets = Vec::new();
    for block in blocks {
        packets.extend(block.source_packets());
    }
    let repairs = frames.saturating_sub(packets.len() as u32);
    let count = blocks.len() as u32;
    for (index, block) in blocks.iter().enumerate() {
        let n = repairs / count + u32::from((index as u32) < repairs % count);
        if n > 0 {
            packets.extend(block.repair_packets(0, n));
        }
    }
    packets
}

#[cfg(test)]
mod tests {
    use super::*;
    use raptorq::{Decoder, ObjectTransmissionInformation};

    #[test]
    fn exact_single_block_wire_prefix() {
        let encoder = Encoder::with_defaults(&vec![42; 15999], 160);
        let mut old = encoder.get_encoded_packets(120);
        assert_eq!(old.len(), 220);
        old.truncate(120);
        assert_eq!(with_budget(&encoder, 120), old);
        assert_eq!(with_budget(&encoder, 1).len(), 100);
    }

    #[test]
    fn recovers_two_blocks_after_source_losses() {
        let data: Vec<_> = (0..16001).map(|i| (i % 251) as u8).collect();
        let config = ObjectTransmissionInformation::new(data.len() as u64, 160, 2, 1, 8);
        let packets = with_budget(&Encoder::new(&data, config), 122);
        assert_eq!(packets.len(), 122);
        let mut decoder = Decoder::new(config);
        let result = packets
            .into_iter()
            .filter(|p| p.payload_id().encoding_symbol_id() >= 5)
            .find_map(|p| decoder.decode(p));
        assert_eq!(result.as_deref(), Some(data.as_slice()));
    }

    #[test]
    #[ignore = "release microbenchmark, no camera or QR rendering"]
    fn measure_packet_generation() {
        let encoder = Encoder::with_defaults(&vec![42; 160000], 1600);
        for legacy in [true, false] {
            let mut times = Vec::new();
            for _ in 0..101 {
                let start = std::time::Instant::now();
                let mut packets = if legacy {
                    encoder.get_encoded_packets(120)
                } else {
                    with_budget(&encoder, 120)
                };
                packets.truncate(120);
                std::hint::black_box(packets);
                times.push(start.elapsed());
            }
            times.sort();
            println!("legacy={legacy} median={:?} p95={:?}", times[50], times[95]);
        }
    }
}
