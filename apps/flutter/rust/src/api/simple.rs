use airqr_core::api as core_api;
use gif::{Encoder as GifEncoder, Frame as GifFrame, Repeat};
use qrcodegen::{QrCode, QrCodeEcc};
use rand::Rng;
use raptorq::Encoder;
use rayon::prelude::*;
use std::io::{Cursor, Write};
use zip::{write::FileOptions, ZipWriter};

pub struct DecodeStatus {
    pub status: String,
    pub percent: f32,
    pub received_packets: u32,
    pub expected_packets: u32,
    pub duration_ms: u64,
    pub total_packets: u32,
    pub filename: Option<String>,
    pub file_data: Option<Vec<u8>>,
    pub error_msg: Option<String>,
    pub session_id: Option<u32>, // Session ID from QR packet (for cross-device sync)
}

pub struct EncodeProgress {
    pub phase: String,
    pub current: u32,
    pub total: u32,
    pub percent: f32,
}

pub struct EncodeResult {
    pub success: bool,
    pub gif_data: Option<Vec<u8>>,
    pub total_frames: u32,
    pub min_frames: u32,
    pub error_msg: Option<String>,
}

pub struct ChunkedEncodeResult {
    pub success: bool,
    pub zip_data: Option<Vec<u8>>,
    pub chunk_gifs: Vec<Vec<u8>>,     // Individual GIFs for preview
    pub chunk_frame_counts: Vec<u32>, // Frame count per chunk
    pub chunk_min_frames: Vec<u32>,   // Minimum frames required per chunk
    pub total_chunks: u32,
    pub total_frames: u32,
    pub min_frames: u32, // Minimum frames for successful decode
    pub error_msg: Option<String>,
}

#[flutter_rust_bridge::frb(init)]
pub fn init_app() {
    core_api::init_app();
}

pub fn reset_decoder() {
    core_api::reset_decoder();
}

pub fn process_chunk(data: Vec<u8>) -> DecodeStatus {
    let core_status = core_api::process_chunk(data);
    DecodeStatus {
        status: core_status.status,
        percent: core_status.percent,
        received_packets: core_status.received_packets,
        expected_packets: core_status.expected_packets,
        duration_ms: core_status.duration_ms,
        total_packets: core_status.total_packets,
        filename: core_status.filename,
        file_data: core_status.file_data,
        error_msg: core_status.error_msg,
        session_id: core_status.session_id,
    }
}

fn render_qr_1bit(qr: &QrCode, target_size: u32) -> (Vec<u8>, u16) {
    let size = qr.size() as u32;
    let border = 4;
    let module_count = size + border * 2;
    let scale = if target_size > 0 {
        (target_size / module_count).max(1)
    } else {
        (177 / module_count).max(1)
    };
    let img_size = module_count * scale;

    let mut buffer = vec![0u8; (img_size * img_size) as usize];

    for y in 0..size {
        for x in 0..size {
            if qr.get_module(x as i32, y as i32) {
                let start_x = (x + border) * scale;
                let start_y = (y + border) * scale;
                for py in 0..scale {
                    let row_offset = ((start_y + py) * img_size) as usize;
                    for px in 0..scale {
                        buffer[row_offset + (start_x + px) as usize] = 1;
                    }
                }
            }
        }
    }

    (buffer, img_size as u16)
}

fn prepare_payload(filename: &str, data: &[u8], compress: bool) -> Vec<u8> {
    let filename_bytes = filename.as_bytes();
    let mut payload = Vec::with_capacity(4 + filename_bytes.len() + data.len());
    payload.extend_from_slice(&(filename_bytes.len() as u32).to_be_bytes());
    payload.extend_from_slice(filename_bytes);
    payload.extend_from_slice(data);

    if compress {
        use flate2::write::DeflateEncoder;
        use flate2::Compression;

        let mut encoder = DeflateEncoder::new(Vec::new(), Compression::default());
        if encoder.write_all(&payload).is_ok() {
            if let Ok(deflated) = encoder.finish() {
                let mut encoded = Vec::with_capacity(1 + deflated.len());
                encoded.push(2u8);
                encoded.extend_from_slice(&deflated);
                return encoded;
            }
        }
    }

    let mut encoded = Vec::with_capacity(1 + payload.len());
    encoded.push(0u8);
    encoded.extend_from_slice(&payload);
    encoded
}

// Rotate each packet through the luminance plane once, just like colorGif.ts.
// A color receiver can read all groups on the first pass. A monochrome reader
// still sees every original packet over the full animation.
fn encode_packet_gif<F>(
    packets: &[raptorq::EncodingPacket],
    frame_delay_ms: u32,
    layers: u8,
    render: F,
) -> Result<Vec<u8>, String>
where
    F: Fn(&raptorq::EncodingPacket) -> Option<QrCode> + Sync,
{
    if !(1..=4).contains(&layers) || packets.is_empty() {
        return Err("Invalid layer or packet count".into());
    }
    let depth = usize::from(layers);
    let palette = if depth == 1 {
        vec![255, 255, 255, 0, 0, 0]
    } else {
        crate::color::palette(1 << depth)
            .into_iter()
            .flatten()
            .collect()
    };
    let prepare = |group: &[raptorq::EncodingPacket]| -> Result<Vec<GifFrame<'static>>, String> {
        let mut frames = Vec::with_capacity(group.len());
        let mut push = |pixels, width, height| {
            let mut frame = GifFrame::from_indexed_pixels(width, height, pixels, None);
            frame.delay = (frame_delay_ms / 10) as u16;
            frame.make_lzw_pre_encoded();
            frames.push(frame);
        };
        if depth == 1 {
            let qr = render(&group[0]).ok_or("QR encode failed")?;
            let (pixels, size) = render_qr_1bit(&qr, 177);
            push(pixels, size, size);
        } else {
            let planes = group
                .iter()
                .map(&render)
                .collect::<Option<Vec<_>>>()
                .ok_or("QR encode failed")?;
            let side = planes[0].size();
            if planes.iter().any(|qr| qr.size() != side) {
                return Err("QR frame dimensions changed".into());
            }
            let width = (side + 8) as usize;
            let mut pixels = vec![(1u8 << layers) - 1; width * (width + 4)];
            for (i, label) in pixels[..4 * width].iter_mut().enumerate() {
                *label = ((i % width) * (1 << depth) / width) as u8;
            }
            for rotation in 0..planes.len() {
                for y in 0..side {
                    for x in 0..side {
                        let mut label = 0;
                        for bit in 0..depth {
                            // In a short final group repeat the base in unused planes.
                            let index = if bit < planes.len() {
                                (rotation + bit) % planes.len()
                            } else {
                                rotation
                            };
                            label |= u8::from(!planes[index].get_module(x, y)) << bit;
                        }
                        pixels[(y as usize + 8) * width + x as usize + 4] = label;
                    }
                }
                push(pixels.clone(), width as u16, (width + 4) as u16);
            }
        }
        Ok(frames)
    };
    // Only keep compressed frames between groups.
    let groups = packets
        .par_chunks(depth)
        .map(prepare)
        .collect::<Result<Vec<_>, _>>()?;
    let first = &groups[0][0];
    let mut output = Vec::new();
    {
        let mut encoder = GifEncoder::new(&mut output, first.width, first.height, &palette)
            .map_err(|e| e.to_string())?;
        encoder
            .set_repeat(Repeat::Infinite)
            .map_err(|e| e.to_string())?;
        for rotation in 0..depth {
            for frame in groups.iter().filter_map(|group| group.get(rotation)) {
                if frame.width != first.width || frame.height != first.height {
                    return Err("QR frame dimensions changed".into());
                }
                encoder
                    .write_lzw_pre_encoded_frame(frame)
                    .map_err(|e| e.to_string())?;
            }
        }
    }
    Ok(output)
}

#[allow(clippy::too_many_arguments)]
pub fn encode_to_gif(
    filename: String,
    data: Vec<u8>,
    fps: u32,
    ecc_level: String,
    packet_size: u16,
    raptorq_overhead: f32,
    compress: bool,
    layers: u8,
) -> EncodeResult {
    let ecc = match ecc_level.to_uppercase().as_str() {
        "LOW" => QrCodeEcc::Low,
        "MEDIUM" => QrCodeEcc::Medium,
        "QUARTILE" => QrCodeEcc::Quartile,
        "HIGH" => QrCodeEcc::High,
        _ => QrCodeEcc::Medium,
    };

    let frame_delay_ms = if fps > 0 { 1000 / fps } else { 100 };

    // Payload contract shared with streaming chunks: mode 0 for plain bytes,
    // mode 2 for raw Deflate, followed by filename metadata and file data.
    let compressed = prepare_payload(&filename, &data, compress);

    // RaptorQ encoding - EXACTLY like wasm.rs
    let raptorq_encoder = Encoder::with_defaults(&compressed, packet_size);
    // with_defaults aligns the requested maximum down. Advertise and count
    // the actual symbol size, not the UI maximum (1500 becomes 1496).
    let packet_size = raptorq_encoder.get_config().symbol_size();
    let packets_to_generate =
        (compressed.len() as f64 / packet_size as f64 * raptorq_overhead as f64).ceil() as u32;
    let packets_to_generate = packets_to_generate.max(10);

    let packets = airqr_core::packets::with_budget(&raptorq_encoder, packets_to_generate);

    let total_frames = packets.len() as u32;
    let min_frames = (compressed.len() as f64 / packet_size as f64).ceil() as u32;
    let total_size = compressed.len() as u32;

    let gif_out = match encode_packet_gif(&packets, frame_delay_ms, layers, |packet| {
        let payload_data = packet.data();
        let mut qr_data = Vec::with_capacity(10 + payload_data.len());
        qr_data.extend_from_slice(&total_size.to_be_bytes());
        qr_data.extend_from_slice(&packet_size.to_be_bytes());
        qr_data.extend_from_slice(&packet.payload_id().serialize());
        qr_data.extend_from_slice(payload_data);
        QrCode::encode_binary(&qr_data, ecc).ok()
    }) {
        Ok(gif) => gif,
        Err(error) => {
            return EncodeResult {
                success: false,
                gif_data: None,
                total_frames: 0,
                min_frames: 0,
                error_msg: Some(error),
            }
        }
    };

    EncodeResult {
        success: true,
        gif_data: Some(gif_out),
        total_frames,
        min_frames,
        error_msg: None,
    }
}

#[derive(Clone, Copy)]
struct StreamingPacketHeader {
    session_id: u32,
    chunk_id: u32,
    total_chunks: u32,
    chunk_offset: u64,
    total_size: u32,
    packet_size: u16,
    payload_id: [u8; 4],
}

// Helper to render QR for streaming mode (mode=1 header)
fn build_streaming_packet(payload_data: &[u8], header: StreamingPacketHeader) -> Vec<u8> {
    // Streaming header (31 bytes): mode + session/chunk metadata + RaptorQ symbol.
    let mode: u8 = 1;
    let mut qr_data = Vec::with_capacity(31 + payload_data.len());
    qr_data.push(mode);
    qr_data.extend_from_slice(&header.session_id.to_be_bytes());
    qr_data.extend_from_slice(&header.chunk_id.to_be_bytes());
    qr_data.extend_from_slice(&header.total_chunks.to_be_bytes());
    qr_data.extend_from_slice(&header.chunk_offset.to_be_bytes());
    qr_data.extend_from_slice(&header.total_size.to_be_bytes());
    qr_data.extend_from_slice(&header.packet_size.to_be_bytes());
    qr_data.extend_from_slice(&header.payload_id);
    qr_data.extend_from_slice(payload_data);
    qr_data
}

// flutter_rust_bridge exposes this stable API directly to Dart.
#[allow(clippy::too_many_arguments)]
pub fn encode_chunked_to_zip(
    filename: String,
    data: Vec<u8>,
    chunk_size_kb: u32,
    fps: u32,
    ecc_level: String,
    packet_size: u16,
    raptorq_overhead: f32,
    compress: bool,
    layers: u8,
) -> ChunkedEncodeResult {
    let ecc = match ecc_level.to_uppercase().as_str() {
        "LOW" => QrCodeEcc::Low,
        "MEDIUM" => QrCodeEcc::Medium,
        "QUARTILE" => QrCodeEcc::Quartile,
        "HIGH" => QrCodeEcc::High,
        _ => QrCodeEcc::Medium,
    };

    let frame_delay_ms = if fps > 0 { 1000 / fps } else { 100 };
    let chunk_size_bytes = (chunk_size_kb as usize) * 1024;

    // Calculate number of chunks
    let total_chunks = data.len().div_ceil(chunk_size_bytes) as u32;
    let session_id: u32 = rand::thread_rng().gen();

    // Create ZIP archive in memory
    let mut zip_buffer = Cursor::new(Vec::new());
    let mut zip = ZipWriter::new(&mut zip_buffer);
    let options = FileOptions::default().compression_method(zip::CompressionMethod::Deflated);

    let base_name = filename.split('.').next().unwrap_or(&filename);

    let mut grand_total_frames: u32 = 0;
    let mut min_frames: u32 = 0;
    let mut chunk_gifs: Vec<Vec<u8>> = Vec::with_capacity(total_chunks as usize);
    let mut chunk_frame_counts: Vec<u32> = Vec::with_capacity(total_chunks as usize);
    let mut chunk_min_frames: Vec<u32> = Vec::with_capacity(total_chunks as usize);

    for chunk_id in 0..total_chunks {
        let chunk_offset = (chunk_id as usize) * chunk_size_bytes;
        let chunk_end = ((chunk_id as usize + 1) * chunk_size_bytes).min(data.len());
        let chunk_data = &data[chunk_offset..chunk_end];

        let compressed = prepare_payload(&filename, chunk_data, compress);
        let raptorq_encoder = Encoder::with_defaults(&compressed, packet_size);
        let packet_size = raptorq_encoder.get_config().symbol_size();
        let chunk_minimum = compressed.len().div_ceil(packet_size as usize) as u32;
        min_frames = min_frames.max(chunk_minimum);
        chunk_min_frames.push(chunk_minimum);

        // RaptorQ encoding
        let packets_to_generate =
            (compressed.len() as f64 / packet_size as f64 * raptorq_overhead as f64).ceil() as u32;
        let packets_to_generate = packets_to_generate.max(10);

        let packets = airqr_core::packets::with_budget(&raptorq_encoder, packets_to_generate);

        let total_size = compressed.len() as u32;

        let gif_out = match encode_packet_gif(&packets, frame_delay_ms, layers, |packet| {
            let bytes = build_streaming_packet(
                packet.data(),
                StreamingPacketHeader {
                    session_id,
                    chunk_id,
                    total_chunks,
                    chunk_offset: chunk_offset as u64,
                    total_size,
                    packet_size,
                    payload_id: packet.payload_id().serialize(),
                },
            );
            QrCode::encode_binary(&bytes, ecc).ok()
        }) {
            Ok(gif) => gif,
            Err(error) => {
                return ChunkedEncodeResult {
                    success: false,
                    zip_data: None,
                    chunk_gifs: vec![],
                    chunk_frame_counts: vec![],
                    chunk_min_frames: vec![],
                    total_chunks: 0,
                    total_frames: 0,
                    min_frames: 0,
                    error_msg: Some(error),
                }
            }
        };
        let chunk_frames = packets.len() as u32;
        grand_total_frames += chunk_frames;
        chunk_frame_counts.push(chunk_frames);

        // Add GIF to ZIP
        let gif_name = format!("{}_chunk_{}.gif", base_name, chunk_id + 1);
        if zip.start_file(&gif_name, options).is_ok() {
            let _ = zip.write_all(&gif_out);
        }
        chunk_gifs.push(gif_out);
    }

    // Finish ZIP and get the buffer back
    if let Err(e) = zip.finish() {
        return ChunkedEncodeResult {
            success: false,
            zip_data: None,
            chunk_gifs: vec![],
            chunk_frame_counts: vec![],
            chunk_min_frames: vec![],
            total_chunks: 0,
            total_frames: 0,
            min_frames: 0,
            error_msg: Some(format!("ZIP finalize error: {}", e)),
        };
    }
    drop(zip); // Explicitly drop to release the borrow

    ChunkedEncodeResult {
        success: true,
        zip_data: Some(zip_buffer.into_inner()),
        chunk_gifs,
        chunk_frame_counts,
        chunk_min_frames,
        total_chunks,
        total_frames: grand_total_frames,
        min_frames,
        error_msg: None,
    }
}

pub struct GifDecodeResult {
    pub success: bool,
    pub filename: Option<String>,
    pub file_data: Option<Vec<u8>>,
    pub frames_processed: u32,
    pub qr_detected: u32,
    pub error_msg: Option<String>,
}

pub fn decode_gif_file(gif_data: Vec<u8>) -> GifDecodeResult {
    core_api::reset_decoder();
    decode_gif_internal(&gif_data)
}

// A ZIP uses one decoder session across all GIFs in the archive.
fn decode_gif_internal(gif_data: &[u8]) -> GifDecodeResult {
    use image::codecs::gif::GifDecoder as ImageGifDecoder;
    use image::AnimationDecoder;
    use rxing::{BarcodeFormat, DecodeHintType, DecodeHintValue, DecodingHintDictionary};

    // Use image crate's GifDecoder with AnimationDecoder for proper frame compositing
    let decoder = match ImageGifDecoder::new(Cursor::new(gif_data)) {
        Ok(d) => d,
        Err(e) => {
            return GifDecodeResult {
                success: false,
                filename: None,
                file_data: None,
                frames_processed: 0,
                qr_detected: 0,
                error_msg: Some(format!("GIF decode error: {}", e)),
            };
        }
    };

    // Collect all frames with proper compositing
    let frames = match decoder.into_frames().collect_frames() {
        Ok(f) => f,
        Err(e) => {
            return GifDecodeResult {
                success: false,
                filename: None,
                file_data: None,
                frames_processed: 0,
                qr_detected: 0,
                error_msg: Some(format!("Frame extract error: {}", e)),
            };
        }
    };

    let total_frames = frames.len();
    let mut frames_processed = 0u32;
    let mut qr_detected = 0u32;
    let mut first_frame_dims = String::new();
    let mut decode_errors = 0u32;

    // Setup hints for rxing QR detection
    let mut hints: DecodingHintDictionary = std::collections::HashMap::new();
    hints.insert(DecodeHintType::TRY_HARDER, DecodeHintValue::TryHarder(true));
    hints.insert(
        DecodeHintType::POSSIBLE_FORMATS,
        DecodeHintValue::PossibleFormats(std::collections::HashSet::from([BarcodeFormat::QR_CODE])),
    );

    for frame in frames {
        frames_processed += 1;

        // Get the properly composited RGBA buffer
        let rgba_img = frame.into_buffer();
        let (width, height) = rgba_img.dimensions();

        if frames_processed == 1 {
            first_frame_dims = format!("{}x{}", width, height);
        }

        let detected = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            if let Some(packets) = crate::color::gif_packets(&rgba_img) {
                return Some(packets);
            }
            let gray_img = image::imageops::grayscale(&rgba_img);
            let result = rxing::helpers::detect_in_luma_with_hints(
                gray_img.into_raw(),
                width,
                height,
                None,
                &mut hints.clone(),
            )
            .ok()?;
            Some(vec![result.getRawBytes().to_vec()])
        }));

        let Ok(Some(packets)) = detected else {
            decode_errors += 1;
            continue;
        };
        qr_detected += 1;
        for packet in packets {
            let status = core_api::process_chunk(packet);
            if status.status == "Completed" {
                return GifDecodeResult {
                    success: true,
                    filename: status.filename,
                    file_data: status.file_data,
                    frames_processed,
                    qr_detected,
                    error_msg: None,
                };
            }
        }
    }

    // Return detailed debug info in error message
    GifDecodeResult {
        success: false,
        filename: None,
        file_data: None,
        frames_processed,
        qr_detected,
        error_msg: Some(format!(
            "Incomplete: {} frames (first: {}), {} QR, {} errors, data={} bytes",
            total_frames,
            first_frame_dims,
            qr_detected,
            decode_errors,
            gif_data.len()
        )),
    }
}

pub fn decode_zip_file(zip_data: Vec<u8>) -> GifDecodeResult {
    use zip::ZipArchive;

    // Reset decoder first
    core_api::reset_decoder();

    let cursor = Cursor::new(zip_data);
    let mut archive = match ZipArchive::new(cursor) {
        Ok(a) => a,
        Err(e) => {
            return GifDecodeResult {
                success: false,
                filename: None,
                file_data: None,
                frames_processed: 0,
                qr_detected: 0,
                error_msg: Some(format!("Failed to open ZIP: {}", e)),
            };
        }
    };

    // Collect GIF files and sort by name
    let mut gif_names: Vec<String> = (0..archive.len())
        .filter_map(|i| {
            archive.by_index(i).ok().and_then(|f| {
                let name = f.name().to_string();
                if name.to_lowercase().ends_with(".gif") {
                    Some(name)
                } else {
                    None
                }
            })
        })
        .collect();
    gif_names.sort();

    let mut total_frames = 0u32;
    let mut total_qr = 0u32;

    for gif_name in gif_names {
        let gif_data: Vec<u8> = {
            let mut file = match archive.by_name(&gif_name) {
                Ok(f) => f,
                Err(_) => continue,
            };
            let mut buf = Vec::new();
            std::io::Read::read_to_end(&mut file, &mut buf).ok();
            buf
        };

        // Don't reset decoder between chunks - they form one stream
        let result = decode_gif_internal(&gif_data);
        total_frames += result.frames_processed;
        total_qr += result.qr_detected;

        if result.success {
            return GifDecodeResult {
                success: true,
                filename: result.filename,
                file_data: result.file_data,
                frames_processed: total_frames,
                qr_detected: total_qr,
                error_msg: None,
            };
        }
    }

    GifDecodeResult {
        success: false,
        filename: None,
        file_data: None,
        frames_processed: total_frames,
        qr_detected: total_qr,
        error_msg: Some("Incomplete: not all chunks decoded".to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::{
        build_streaming_packet, decode_gif_file, decode_zip_file, encode_chunked_to_zip,
        encode_to_gif, prepare_payload, StreamingPacketHeader,
    };
    use airqr_core::streaming::{StreamDecodeResult, StreamingDecoder};
    use flate2::read::DeflateDecoder;
    use raptorq::Encoder;
    use std::io::Read;

    // The FFI API deliberately exposes one global scanner/decoder session.
    static DECODE_TEST_LOCK: std::sync::Mutex<()> = std::sync::Mutex::new(());

    fn raw_payload(filename: &str, data: &[u8]) -> Vec<u8> {
        let mut payload = Vec::with_capacity(4 + filename.len() + data.len());
        payload.extend_from_slice(&(filename.len() as u32).to_be_bytes());
        payload.extend_from_slice(filename.as_bytes());
        payload.extend_from_slice(data);
        payload
    }

    fn assert_streaming_roundtrip(compress: bool) {
        let filename = "chunked-roundtrip.bin";
        let chunks = [vec![b'A'; 2048], vec![b'B'; 1536]];
        let packet_size = 256u16;
        let session_id = 0x1234_5678;
        let mut decoder = StreamingDecoder::new();
        let mut first_chunk_metadata = None;
        let mut completed = None;

        for (chunk_id, chunk) in chunks.iter().enumerate() {
            let encoded_payload = prepare_payload(filename, chunk, compress);
            let total_size = encoded_payload.len() as u32;
            let encoder = Encoder::with_defaults(&encoded_payload, packet_size);
            let source_packets = encoded_payload.len().div_ceil(packet_size as usize) as u32;

            for packet in encoder.get_encoded_packets(source_packets.max(10)) {
                let packet_data = build_streaming_packet(
                    packet.data(),
                    StreamingPacketHeader {
                        session_id,
                        chunk_id: chunk_id as u32,
                        total_chunks: chunks.len() as u32,
                        chunk_offset: chunks[..chunk_id].iter().map(Vec::len).sum::<usize>() as u64,
                        total_size,
                        packet_size,
                        payload_id: packet.payload_id().serialize(),
                    },
                );

                match decoder.add_packet(&packet_data) {
                    StreamDecodeResult::ChunkCompleted {
                        chunk_id,
                        total_chunks,
                        chunk_data,
                        filename,
                        ..
                    } => {
                        first_chunk_metadata = Some((chunk_id, total_chunks, chunk_data, filename));
                    }
                    StreamDecodeResult::AllCompleted { filename, data, .. } => {
                        completed = Some((filename, data));
                    }
                    StreamDecodeResult::Error(error) => panic!("decode error: {error}"),
                    StreamDecodeResult::Progress { .. } => {}
                }
            }
        }

        let (chunk_id, total_chunks, chunk_data, decoded_filename) =
            first_chunk_metadata.expect("first chunk should complete before the stream");
        assert_eq!(chunk_id, 0);
        assert_eq!(total_chunks, 2);
        assert_eq!(chunk_data, chunks[0]);
        assert_eq!(decoded_filename.as_deref(), Some(filename));

        let (decoded_filename, decoded_data) = completed.expect("stream should complete");
        assert_eq!(decoded_filename, filename);
        assert_eq!(
            decoded_data,
            [chunks[0].as_slice(), chunks[1].as_slice()].concat()
        );
    }

    #[test]
    fn chunk_payload_uses_normal_gif_compression_contract() {
        let filename = "compressible.bin";
        let data = vec![b'A'; 4096];
        let expected = raw_payload(filename, &data);

        let plain = prepare_payload(filename, &data, false);
        assert_eq!(plain[0], 0, "plain payload must use mode 0");
        assert_eq!(&plain[1..], expected.as_slice());

        let compressed = prepare_payload(filename, &data, true);
        assert_eq!(
            compressed[0], 2,
            "compressed payload must use deflate mode 2"
        );
        assert_ne!(&compressed[1..], expected.as_slice());
        let mut inflated = Vec::new();
        DeflateDecoder::new(&compressed[1..])
            .read_to_end(&mut inflated)
            .expect("deflate payload should inflate");
        assert_eq!(inflated, expected);
    }

    #[test]
    fn chunk_stream_roundtrips_plain_and_deflate_with_metadata() {
        assert_streaming_roundtrip(false);
        assert_streaming_roundtrip(true);
    }

    #[test]
    fn chunked_encode_reports_consistent_chunk_metadata_in_both_modes() {
        let mut minimum_frames = Vec::new();
        for compress in [false, true] {
            let result = encode_chunked_to_zip(
                "metadata.bin".to_string(),
                vec![b'Z'; 2048],
                1,
                10,
                "LOW".to_string(),
                500,
                1.3,
                compress,
                1,
            );

            assert!(result.success, "encode failed: {:?}", result.error_msg);
            assert_eq!(result.total_chunks, 2);
            assert_eq!(result.chunk_gifs.len(), 2);
            assert_eq!(result.chunk_frame_counts.len(), 2);
            assert_eq!(
                result.chunk_frame_counts.iter().sum::<u32>(),
                result.total_frames
            );
            assert!(result.chunk_frame_counts.iter().all(|count| *count > 0));
            assert!(result.min_frames > 0);
            minimum_frames.push(result.min_frames);
        }
        assert!(
            minimum_frames[1] < minimum_frames[0],
            "deflate should lower the decode threshold for compressible chunks"
        );
    }

    #[test]
    fn gif_and_zip_roundtrip_unaligned_packet_sizes() {
        let _guard = DECODE_TEST_LOCK.lock().unwrap();
        let data: Vec<u8> = (0..8192).map(|n| (n % 251) as u8).collect();
        for size in [100u16, 250, 500, 1500] {
            for compress in [false, true] {
                let encoded = encode_to_gif(
                    "bytes.bin".into(),
                    data.clone(),
                    10,
                    "LOW".into(),
                    size,
                    1.3,
                    compress,
                    1,
                );
                assert!(encoded.success, "{:?}", encoded.error_msg);
                let result = decode_gif_file(encoded.gif_data.unwrap());
                assert!(
                    result.success,
                    "GIF size={size} compress={compress}: {:?}",
                    result.error_msg
                );
                assert_eq!(result.filename.as_deref(), Some("bytes.bin"));
                assert_eq!(result.file_data.unwrap(), data);
                let encoded = encode_chunked_to_zip(
                    "bytes.bin".into(),
                    data.clone(),
                    4,
                    10,
                    "LOW".into(),
                    size,
                    1.3,
                    compress,
                    1,
                );
                assert!(encoded.success, "{:?}", encoded.error_msg);
                let result = decode_zip_file(encoded.zip_data.unwrap());
                assert!(
                    result.success,
                    "ZIP size={size} compress={compress}: {:?}",
                    result.error_msg
                );
                assert_eq!(result.filename.as_deref(), Some("bytes.bin"));
                assert_eq!(result.file_data.unwrap(), data);
            }
        }
    }

    #[test]
    fn gif_and_zip_roundtrip_non_ascii_filenames() {
        let _guard = DECODE_TEST_LOCK.lock().unwrap();
        let data: Vec<u8> = (0..4096).map(|n| (n % 241) as u8).collect();
        // NFC and NFD spellings of the same name, plus non-Latin scripts.
        for filename in [
            "Ech\u{e9}ancier.pdf",
            "Eche\u{301}ancier.pdf",
            "\u{65e5}\u{672c}\u{8a9e}.txt",
            "\u{1f4c4} r\u{e9}sum\u{e9}.docx",
        ] {
            for compress in [false, true] {
                let encoded = encode_to_gif(
                    filename.to_string(),
                    data.clone(),
                    10,
                    "LOW".into(),
                    500,
                    1.3,
                    compress,
                    1,
                );
                assert!(encoded.success, "{:?}", encoded.error_msg);
                let result = decode_gif_file(encoded.gif_data.unwrap());
                assert!(result.success, "{:?}", result.error_msg);
                assert_eq!(result.filename.as_deref(), Some(filename));

                let encoded = encode_chunked_to_zip(
                    filename.to_string(),
                    data.clone(),
                    2,
                    10,
                    "LOW".into(),
                    500,
                    1.3,
                    compress,
                    1,
                );
                assert!(encoded.success, "{:?}", encoded.error_msg);
                let result = decode_zip_file(encoded.zip_data.unwrap());
                assert!(result.success, "{:?}", result.error_msg);
                assert_eq!(result.filename.as_deref(), Some(filename));
                assert_eq!(result.file_data.unwrap(), data);
            }
        }
    }

    #[test]
    fn decoding_repairs_utf8_read_as_latin1_filenames_from_existing_gifs() {
        let _guard = DECODE_TEST_LOCK.lock().unwrap();
        let data = b"pdf bytes".to_vec();
        // GIFs already in the wild carry "Echéancier.pdf" whose UTF-8 bytes
        // were read as Latin-1 before encoding.
        let encoded = encode_to_gif(
            "Ech\u{c3}\u{a9}ancier.pdf".to_string(),
            data.clone(),
            10,
            "LOW".into(),
            500,
            1.3,
            false,
            1,
        );
        assert!(encoded.success, "{:?}", encoded.error_msg);
        let result = decode_gif_file(encoded.gif_data.unwrap());
        assert!(result.success, "{:?}", result.error_msg);
        assert_eq!(result.filename.as_deref(), Some("Ech\u{e9}ancier.pdf"));
        assert_eq!(result.file_data.unwrap(), data);
    }

    #[test]
    fn native_color_gif_and_zip_keep_every_plane_and_file() {
        use image::AnimationDecoder;
        let _guard = DECODE_TEST_LOCK.lock().unwrap();
        let data: Vec<u8> = (0..2210).map(|i| (i % 251) as u8).collect();
        for layers in 2..=4 {
            let encoded = encode_to_gif(
                "colors.bin".into(),
                data.clone(),
                30,
                "LOW".into(),
                300,
                1.3,
                false,
                layers,
            );
            let gif = encoded.gif_data.unwrap();
            let frames = image::codecs::gif::GifDecoder::new(std::io::Cursor::new(&gif))
                .unwrap()
                .into_frames()
                .collect_frames()
                .unwrap();
            assert_eq!(frames.len(), encoded.total_frames as usize);
            let mut ids = std::collections::HashSet::new();
            for frame in &frames {
                let packets = crate::color::gif_packets(frame.buffer()).unwrap();
                assert!(
                    ids.insert(packets[0][6..10].to_vec()),
                    "every packet must appear once in luminance"
                );
            }
            assert_eq!(
                crate::color::gif_packets(frames[0].buffer()).unwrap().len(),
                layers as usize
            );
            let result = decode_gif_file(gif);
            assert_eq!(result.file_data.as_ref(), Some(&data));
            assert!(result.frames_processed <= encoded.min_frames.div_ceil(u32::from(layers)));
            let chunks = encode_chunked_to_zip(
                "colors.bin".into(),
                data.clone(),
                1,
                15,
                "LOW".into(),
                300,
                1.3,
                false,
                layers,
            );
            assert_eq!(chunks.total_chunks, 3);
            let result = decode_zip_file(chunks.zip_data.unwrap());
            assert_eq!(result.file_data.as_ref(), Some(&data));
        }
    }

    #[test]
    fn web_color_gif_and_zip_recover_all_symbols_from_one_frame() {
        use std::io::{Cursor, Write};
        let _guard = DECODE_TEST_LOCK.lock().unwrap();
        for layers in 2..=4 {
            let data: Vec<u8> = (0..layers * 128 - 32).map(|i| (i % 251) as u8).collect();
            let payload = prepare_payload("web.bin", &data, false);
            let encoder = Encoder::with_defaults(&payload, 128);
            let packets: Vec<_> = encoder
                .get_encoded_packets(0)
                .into_iter()
                .map(|packet| {
                    let mut wire = build_streaming_packet(
                        packet.data(),
                        StreamingPacketHeader {
                            session_id: 7,
                            chunk_id: 0,
                            total_chunks: 1,
                            chunk_offset: 0,
                            total_size: payload.len() as u32,
                            packet_size: 128,
                            payload_id: packet.payload_id().serialize(),
                        },
                    );
                    // Web mode 2 inserts the exact number of packets before the ID.
                    wire[0] = 2;
                    wire.splice(27..27, (layers as u32).to_be_bytes());
                    wire
                })
                .collect();
            assert_eq!(packets.len(), layers);
            let frame = crate::color::tests::web_frame(&packets);
            let mut gif = vec![];
            image::codecs::gif::GifEncoder::new(&mut gif)
                .encode_frame(image::Frame::new(frame))
                .unwrap();
            let mut zip = zip::ZipWriter::new(Cursor::new(vec![]));
            zip.start_file("web.gif", zip::write::FileOptions::default())
                .unwrap();
            zip.write_all(&gif).unwrap();
            for result in [
                decode_gif_file(gif),
                decode_zip_file(zip.finish().unwrap().into_inner()),
            ] {
                assert!(result.success, "{:?}", result.error_msg);
                assert_eq!((result.frames_processed, result.qr_detected), (1, 1));
                assert_eq!(result.filename.as_deref(), Some("web.bin"));
                assert_eq!(result.file_data.as_deref(), Some(data.as_slice()));
            }
        }
    }

    #[test]
    fn decode_gif_file_default_settings_roundtrip() {
        let _guard = DECODE_TEST_LOCK.lock().unwrap();
        let data: Vec<u8> = (0..40_000u32)
            .flat_map(|n| format!("{n},row-{n},{}\n", n.wrapping_mul(7919)).into_bytes())
            .collect();
        let encoded = encode_to_gif(
            "csv.csv".into(),
            data.clone(),
            10,
            "LOW".into(),
            1500,
            1.3,
            true,
            1,
        );
        assert!(encoded.success, "{:?}", encoded.error_msg);
        let decoded = decode_gif_file(encoded.gif_data.unwrap());
        assert!(decoded.success, "{:?}", decoded.error_msg);
        assert_eq!(decoded.filename.as_deref(), Some("csv.csv"));
        assert_eq!(decoded.file_data.unwrap(), data);
    }

    #[test]
    fn decode_gif_file_roundtrip() {
        let _guard = DECODE_TEST_LOCK.lock().unwrap();
        let filename = "roundtrip.bin".to_string();
        let data: Vec<u8> = (0u8..=255u8).collect();

        let encoded = encode_to_gif(
            filename.clone(),
            data.clone(),
            10,
            "MEDIUM".to_string(),
            200,
            1.5,
            false,
            1,
        );

        assert!(encoded.success, "encode failed: {:?}", encoded.error_msg);
        let gif = encoded.gif_data.expect("missing gif_data");

        let decoded = decode_gif_file(gif);
        assert!(decoded.success, "decode failed: {:?}", decoded.error_msg);
        assert_eq!(decoded.filename.as_deref(), Some(filename.as_str()));
        assert_eq!(decoded.file_data.expect("missing file_data"), data);
    }

    #[test]
    #[ignore = "manual release-mode generation benchmark"]
    fn performance_encode_sample() {
        let mut state = 0x12345678u32;
        let data: Vec<u8> = (0..256 * 1024)
            .map(|_| {
                state ^= state << 13;
                state ^= state >> 17;
                state ^= state << 5;
                state as u8
            })
            .collect();
        for sample in 0..3 {
            let started = std::time::Instant::now();
            let result = encode_to_gif(
                "benchmark.bin".into(),
                data.clone(),
                10,
                "MEDIUM".into(),
                1200,
                1.2,
                false,
                1,
            );
            let elapsed = started.elapsed();
            assert!(result.success, "{:?}", result.error_msg);
            let gif = result.gif_data.unwrap();
            println!(
                "PERF sample={sample} elapsed_ms={} frames={} gif_bytes={}",
                elapsed.as_millis(),
                result.total_frames,
                gif.len()
            );
            if sample == 0 {
                if let Ok(path) = std::env::var("AIRQR_PERF_OUTPUT") {
                    std::fs::write(path, gif).unwrap();
                }
            }
        }
    }
}
