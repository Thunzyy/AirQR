use image::{ImageReader, RgbImage};
use rqrr::{BitGrid, Point, PreparedImage};
use rxing::{common::BitMatrix, qrcode::decoder::qrcode_decoder::decode_bitmatrix};
use std::io::Cursor;

type Color = [u8; 3];

// Same palette and top reference strip as the web encoder. Bit zero is luminance.
pub(crate) fn palette(count: usize) -> Vec<Color> {
    if count == 8 {
        return vec![
            [0, 0, 0],
            [255, 96, 255],
            [35, 43, 199],
            [47, 239, 239],
            [208, 16, 16],
            [221, 205, 18],
            [0, 132, 0],
            [255, 255, 255],
        ];
    }
    let dark: [Color; 8] = [
        [0, 0, 0],
        [50, 45, 165],
        [185, 0, 20],
        [8, 105, 6],
        [124, 11, 146],
        [93, 78, 0],
        [0, 89, 123],
        [115, 41, 0],
    ];
    (0..count)
        .map(|i| {
            if i % 2 == 0 {
                dark[i / 2]
            } else {
                dark[(count - 1 - i) / 2].map(|c| 255 - c)
            }
        })
        .collect()
}

// One byte of width, then unscaled RGBA pixels including the quiet zone.
pub fn render(labels: &[u8], layers: u8) -> Vec<u8> {
    let n = labels[0] as usize;
    let width = n + 8;
    let stripe = if layers > 1 { 4 } else { 0 };
    let colors = palette(1 << layers);
    let mut out = vec![255; 1 + 4 * width * (width + stripe)];
    out[0] = width as u8;
    for (i, pixel) in out[1..].chunks_exact_mut(4).enumerate() {
        let (x, y) = (i % width, i / width);
        let label = if y < stripe {
            x * colors.len() / width
        } else if (4..n + 4).contains(&x) && (stripe + 4..stripe + n + 4).contains(&y) {
            labels[1 + (y - stripe - 4) * n + x - 4] as usize
        } else {
            continue;
        };
        pixel[..3].copy_from_slice(&colors[label]);
    }
    out
}

fn distance(a: Color, b: Color) -> i32 {
    (0..3).map(|i| (a[i] as i32 - b[i] as i32).pow(2)).sum()
}

fn classify(image: &RgbImage, corners: [Point; 4], side: usize) -> Option<(usize, Vec<u8>)> {
    let [(ax, ay), (bx, by), (cx, cy), (dx, dy)] = corners.map(|p| (p.x as f64, p.y as f64));
    let det = (bx - cx) * (dy - cy) - (dx - cx) * (by - cy);
    if det.abs() < (side * side) as f64 {
        return None;
    }
    let ex = ax - bx + cx - dx;
    let ey = ay - by + cy - dy;
    let g = (ex * (dy - cy) - ey * (dx - cx)) / det;
    let h = (ey * (bx - cx) - ex * (by - cy)) / det;
    let n = side as f64;
    // rqrr 0.7 projects the far bounds at grid_size + 1.
    let sample = |x: f64, y: f64| {
        let (u, v) = (x / (n + 1.), y / (n + 1.));
        let w = 1. + g * u + h * v;
        let px = (ax + (bx * (1. + g) - ax) * u + (dx * (1. + h) - ax) * v) / w;
        let py = (ay + (by * (1. + g) - ay) * u + (dy * (1. + h) - ay) * v) / w;
        if px < 0. || py < 0. || w <= 0. {
            return None;
        }
        image.get_pixel_checked(px as u32, py as u32).map(|p| p.0)
    };
    classify_grid(side, sample)
}

// Like livePlanes.ts, check the strip relative to its measured black and white.
// Keep the observed colors for classifying cells, including older palettes.
fn calibrate(refs: &[Color]) -> bool {
    let black = refs[0].map(i32::from);
    let white = refs[refs.len() - 1].map(i32::from);
    if (0..3).any(|k| white[k] - black[k] < 60) {
        return false;
    }
    let normalize = |color: Color| -> Color {
        std::array::from_fn(|k| {
            ((i32::from(color[k]) - black[k]) * 255 / (white[k] - black[k])).clamp(0, 255) as u8
        })
    };
    let mut chroma = 0;
    let mut error = 0;
    for (&sample, expected) in refs.iter().zip(palette(refs.len())) {
        let [r, g, b] = normalize(sample);
        chroma = chroma.max(r.max(g).max(b) - r.min(g).min(b));
        error += distance([r, g, b], expected);
    }
    if chroma < 45 {
        return false;
    }
    if error <= 90 * 90 * refs.len() as i32 {
        return true;
    }
    if refs.len() != 4 {
        return false;
    }
    // A saturated yellow/blue pair can extend beyond the neutral range.
    let [yr, yg, yb] = normalize(refs[1]).map(i32::from);
    let [br, bg, bb] = normalize(refs[2]).map(i32::from);
    yr.min(yg) - yb >= 45
        && bb - br.max(bg) >= 45
        && yr - br >= 70
        && yg - bg >= 70
        && bb - yb >= 35
}

fn classify_grid(
    side: usize,
    sample: impl Fn(f64, f64) -> Option<Color>,
) -> Option<(usize, Vec<u8>)> {
    let (layers, refs) = (2..=4).find_map(|layers| {
        let count = 1 << layers;
        let width = (side + 8) as f64 / count as f64;
        let refs = (0..count)
            .map(|i| {
                let x = (i as f64 + 0.5) * width - 4.;
                let row = |y| {
                    let left = sample(x - width / 4., y)?;
                    let center = sample(x, y)?;
                    let right = sample(x + width / 4., y)?;
                    Some(median(left, center, right))
                };
                let center = row(-6.)?;
                Some(match (row(-7.), row(-5.)) {
                    (Some(top), Some(bottom)) => median(top, center, bottom),
                    _ => center,
                })
            })
            .collect::<Option<Vec<_>>>()?;
        calibrate(&refs).then_some((layers, refs))
    })?;
    let count = refs.len();
    let mut labels = Vec::with_capacity(side * side);
    for y in 0..side {
        for x in 0..side {
            let c = sample(x as f64 + 0.5, y as f64 + 0.5)?;
            labels.push((0..count).min_by_key(|&i| distance(c, refs[i]))? as u8);
        }
    }
    Some((layers, labels))
}

fn median(a: Color, b: Color, c: Color) -> Color {
    std::array::from_fn(|i| a[i].min(b[i]).max(a[i].max(b[i]).min(c[i])))
}

// Offset of the four-byte packet ID. GIF mode 2 includes the session,
// chunk, offset and exact packet count in its common header.
fn id_offset(packet: &[u8]) -> Option<usize> {
    let (id, size) = match packet.first()? {
        0 => (6, 4),
        1 => (27, 25),
        2 => (31, 25),
        _ => return None,
    };
    let symbol_size = u16::from_be_bytes(packet.get(size..size + 2)?.try_into().ok()?);
    (symbol_size > 0 && packet.len() == id + 4 + usize::from(symbol_size)).then_some(id)
}

fn read_planes(
    side: usize,
    layers: usize,
    labels: &[u8],
    expected_base: Option<&[u8]>,
) -> Option<Vec<Vec<u8>>> {
    let plane = |bit: usize| -> Option<Vec<u8>> {
        let mut matrix = BitMatrix::new(side as u32, side as u32).ok()?;
        for (i, &label) in labels.iter().enumerate() {
            if label & (1 << bit) == 0 {
                matrix.set((i % side) as u32, (i / side) as u32);
            }
        }
        let decoded = decode_bitmatrix(&matrix).ok()?;
        let [bytes] = decoded.getByteSegments().as_slice() else {
            return None;
        };
        Some(bytes.clone())
    };
    let base = plane(0)?;
    let id = id_offset(&base)?;
    if expected_base.is_some_and(|expected| expected != base) {
        return None;
    }
    let mut packets = vec![base];
    for bit in 1..layers {
        let Some(packet) = plane(bit) else { continue };
        if packet.len() == packets[0].len()
            && packet[..id] == packets[0][..id]
            && !packets
                .iter()
                .any(|other| other[id..id + 4] == packet[id..id + 4])
        {
            packets.push(packet);
        }
    }
    Some(packets)
}

// Original Web GIFs have one pixel per module, a four-pixel quiet zone,
// and four extra rows of swatches above it. No optical localization needed.
pub fn gif_packets(frame: &image::RgbaImage) -> Option<Vec<Vec<u8>>> {
    let (width, height) = frame.dimensions();
    if !(29..=185).contains(&width) || width % 4 != 1 || height != width + 4 {
        return None;
    }
    let side = (width - 8) as usize;
    let (layers, labels) = classify_grid(side, |x, y| {
        let pixel = frame.get_pixel_checked((x + 4.) as u32, (y + 8.) as u32)?;
        Some([pixel[0], pixel[1], pixel[2]])
    })?;
    read_planes(side, layers, &labels, None)
}

pub fn decode(jpeg: &[u8], base: &[u8]) -> Vec<Vec<u8>> {
    if id_offset(base).is_none() {
        return vec![];
    }
    let mut reader = ImageReader::with_format(Cursor::new(jpeg), image::ImageFormat::Jpeg);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(4096);
    limits.max_image_height = Some(4096);
    limits.max_alloc = Some(64 << 20);
    reader.limits(limits);
    let Ok(frame) = reader.decode() else {
        return vec![];
    };
    decode_image(frame.into_rgb8(), base)
}

pub(crate) fn decode_image(image: RgbImage, base: &[u8]) -> Vec<Vec<u8>> {
    if id_offset(base).is_none() {
        return vec![];
    }
    let mut prepared = PreparedImage::prepare_from_greyscale(
        image.width() as usize,
        image.height() as usize,
        |x, y| {
            let [r, g, b] = image.get_pixel(x as u32, y as u32).0;
            ((77 * r as u32 + 150 * g as u32 + 29 * b as u32) >> 8) as u8
        },
    );
    for grid in prepared.detect_grids() {
        let side = grid.grid.size();
        let Some((layers, labels)) = classify(&image, grid.bounds, side) else {
            continue;
        };
        if let Some(packets) = read_planes(side, layers, &labels, Some(base)) {
            return packets.into_iter().skip(1).collect();
        }
    }
    vec![]
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use airqr_core::live::LiveSource;
    use image::codecs::jpeg::JpegEncoder;
    use qrcodegen::QrCodeEcc;
    use rqrr::{Grid, SimpleGrid};

    pub(crate) fn web_frame(packets: &[Vec<u8>]) -> image::RgbaImage {
        let planes: Vec<_> = packets
            .iter()
            .map(|packet| qrcodegen::QrCode::encode_binary(packet, QrCodeEcc::Low).unwrap())
            .collect();
        let n = planes[0].size();
        let mut labels = vec![n as u8];
        for y in 0..n {
            for x in 0..n {
                labels.push(planes.iter().enumerate().fold(0, |label, (bit, plane)| {
                    label | (u8::from(!plane.get_module(x, y)) << bit)
                }));
            }
        }
        let raw = render(&labels, packets.len() as u8);
        let width = raw[0] as u32;
        image::RgbaImage::from_raw(width, width + 4, raw[1..].to_vec()).unwrap()
    }

    #[test]
    fn mode_two_rejects_foreign_sessions_and_duplicate_ids() {
        let mut base = vec![0; 35 + 128];
        base[0] = 2;
        base[26] = 128;
        base[30] = 4;
        assert_eq!(id_offset(&base[..34]), None);
        assert_eq!(id_offset(&base[..36]), None);
        let mut second = base.clone();
        second[34] = 1;
        let mut foreign = base.clone();
        foreign[4] = 2;
        foreign[34] = 2;
        let mut duplicate = second.clone();
        duplicate[35] = 3;
        let frame = web_frame(&[base.clone(), second.clone(), foreign, duplicate]);
        assert_eq!(gif_packets(&frame).unwrap(), [base.clone(), second.clone()]);
        let scaled = image::imageops::resize(
            &frame,
            frame.width() * 6,
            frame.height() * 6,
            image::imageops::FilterType::Nearest,
        );
        let mut jpeg = vec![];
        JpegEncoder::new_with_quality(&mut jpeg, 80)
            .encode_image(&scaled)
            .unwrap();
        assert_eq!(decode(&jpeg, &base), [second]);
    }

    #[test]
    fn calibration_accepts_previous_palettes_and_rejects_grayscale() {
        let old_dark: [Color; 8] = [
            [0, 0, 0],
            [50, 45, 165],
            [164, 16, 15],
            [13, 96, 13],
            [124, 11, 146],
            [76, 61, 11],
            [6, 80, 107],
            [114, 42, 14],
        ];
        for count in [4, 8, 16] {
            let old: Vec<_> = (0..count)
                .map(|i| {
                    if i % 2 == 0 {
                        old_dark[i / 2]
                    } else {
                        old_dark[(count - 1 - i) / 2].map(|v| 255 - v)
                    }
                })
                .collect();
            assert!(calibrate(&old), "{count} colors");
            let tinted: Vec<_> = palette(count)
                .iter()
                .map(|c| std::array::from_fn(|i| (u16::from(c[i]) * 3 / 4) as u8 + [20, 45, 60][i]))
                .collect();
            assert!(calibrate(&tinted));
        }
        assert!(!calibrate(&[[0; 3], [220; 3], [30; 3], [255; 3]]));
    }

    #[test]
    fn jpeg_roundtrip() {
        let data: Vec<u8> = (0..8100).map(|i| (i % 251) as u8).collect();
        for layers in 1..=4 {
            let mut source = LiveSource::new("x", &data, 1500, QrCodeEcc::Low, false).unwrap();
            let labels = source.next_layers(layers).unwrap();
            let n = labels[0] as usize;
            let packets: Vec<_> = (0..layers)
                .map(|bit| {
                    let mut packet = vec![];
                    Grid::new(SimpleGrid::from_func(n, |x, y| {
                        labels[1 + x + y * n] & (1 << bit) == 0
                    }))
                    .decode_to(&mut packet)
                    .unwrap();
                    packet
                })
                .collect();
            let jpeg = fixture(&labels, layers, 6);
            if layers == 4 {
                assert!(decode(&jpeg, &packets[1]).is_empty());
                assert!(decode(&jpeg[..20], &packets[0]).is_empty());
                let img = image::load_from_memory(&jpeg).unwrap().into_rgb8();
                let clipped =
                    image::imageops::crop_imm(&img, 0, 24, img.width(), img.height() - 24)
                        .to_image();
                let mut missing = vec![];
                JpegEncoder::new_with_quality(&mut missing, 80)
                    .encode_image(&clipped)
                    .unwrap();
                assert!(decode(&missing, &packets[0]).is_empty());
            }
            let start = std::time::Instant::now();
            let extras = decode(&jpeg, &packets[0]);
            eprintln!(
                "{layers} layers {:?} {} recovered",
                start.elapsed(),
                extras.len()
            );
            assert_eq!(extras.len(), packets.len() - 1);
            assert_eq!(extras, packets[1..]);
        }
    }

    fn fixture(labels: &[u8], layers: u8, scale: u32) -> Vec<u8> {
        let raw = render(labels, layers);
        let w = raw[0] as u32;
        let h = (raw.len() - 1) as u32 / 4 / w;
        let img = RgbImage::from_fn(w * scale, h * scale, |x, y| {
            let i = 1 + 4 * (x / scale + y / scale * w) as usize;
            image::Rgb(raw[i..i + 3].try_into().unwrap())
        });
        let mut jpeg = vec![];
        JpegEncoder::new_with_quality(&mut jpeg, 80)
            .encode_image(&img)
            .unwrap();

        jpeg
    }

    #[test]
    #[ignore = "synthetic native color throughput, run in release"]
    fn color_throughput() {
        use airqr_core::{AirqrDecoder, DecodeResult};
        use std::time::{Duration, Instant};
        let data: Vec<u8> = (0..128 * 1024)
            .map(|i| ((i * 71 + i / 256) % 256) as u8)
            .collect();
        for (size, scale) in [(1500, 6), (1500, 4), (2800, 4), (2800, 6)] {
            let mut source = LiveSource::new("bench", &data, size, QrCodeEcc::Low, false).unwrap();
            let mut decoder = AirqrDecoder::new();
            let mut elapsed = Duration::ZERO;
            let mut recovered = 0;
            let mut frames = 0;
            'frames: for _ in 0..120 {
                let labels = source.next_layers(4).unwrap();
                let n = labels[0] as usize;
                let mut base = vec![];
                Grid::new(SimpleGrid::from_func(n, |x, y| {
                    labels[1 + x + y * n] & 1 == 0
                }))
                .decode_to(&mut base)
                .unwrap();
                let jpeg = fixture(&labels, 4, scale);
                let start = Instant::now();
                let extras = decode(&jpeg, &base);
                frames += 1;
                recovered += extras.len();
                for packet in std::iter::once(base).chain(extras) {
                    if let DecodeResult::Completed { data: out, .. } = decoder.add_chunk(&packet) {
                        elapsed += start.elapsed();
                        assert_eq!(out, data);
                        eprintln!("size={size} scale={scale} frames={frames} extra={recovered}/{} native decode {:.1} kB/s",3*frames,data.len() as f64/elapsed.as_secs_f64()/1000.);
                        break 'frames;
                    }
                }
                elapsed += start.elapsed();
            }
            assert!(frames < 120);
        }
    }
}
