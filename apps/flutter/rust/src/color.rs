use image::{ImageReader, RgbImage};
use rqrr::{BitGrid, Point, PreparedImage};
use rxing::{common::BitMatrix, qrcode::decoder::qrcode_decoder::decode_bitmatrix};
use std::io::Cursor;

type Color = [u8; 3];

// Same palette and top reference strip as the web encoder. Bit zero is luminance.
fn palette(count: usize) -> Vec<Color> {
    let dark: [Color; 8] = [
        [0, 0, 0],
        [50, 45, 165],
        [164, 16, 15],
        [13, 96, 13],
        [124, 11, 146],
        [76, 61, 11],
        [6, 80, 107],
        [114, 42, 14],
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
    let strip =
        |i: usize, count: usize| sample((i as f64 + 0.5) * (n + 8.) / count as f64 - 4., -6.);
    let layers = (2..=4).find(|depth| {
        let colors = palette(1 << depth);
        (0..16).all(|i| {
            strip(i, 16).is_some_and(|c| distance(c, colors[i * colors.len() / 16]) < 95 * 95)
        })
    })?;
    let count = 1 << layers;
    let refs = (0..count)
        .map(|i| strip(i, count))
        .collect::<Option<Vec<_>>>()?;
    let mut labels = Vec::with_capacity(side * side);
    for y in 0..side {
        for x in 0..side {
            let c = sample(x as f64 + 0.5, y as f64 + 0.5)?;
            labels.push((0..count).min_by_key(|&i| distance(c, refs[i]))? as u8);
        }
    }
    Some((layers, labels))
}

pub fn decode(jpeg: &[u8], base: &[u8]) -> Vec<Vec<u8>> {
    if base.len() < 74
        || base[0] != 0
        || base.len() != 10 + u16::from_be_bytes([base[4], base[5]]) as usize
    {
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
    let image = frame.into_rgb8();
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
        // Reuse the sampled grid across planes and verify the optical base
        // against the scanner before accepting any additional symbols.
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
        if plane(0).as_deref() != Some(base) {
            continue;
        }
        let mut packets = vec![];
        for bit in 1..layers {
            let Some(packet) = plane(bit) else { continue };
            if packet.len() == base.len()
                && packet[..6] == base[..6]
                && packet[6..10] != base[6..10]
                && !packets.contains(&packet)
            {
                packets.push(packet);
            }
        }
        return packets;
    }
    vec![]
}

#[cfg(test)]
mod tests {
    use super::*;
    use airqr_core::live::LiveSource;
    use image::codecs::jpeg::JpegEncoder;
    use qrcodegen::QrCodeEcc;
    use rqrr::{Grid, SimpleGrid};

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
