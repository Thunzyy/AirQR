use airqr_core::live::LiveSource;
use qrcodegen::QrCodeEcc;

#[flutter_rust_bridge::frb(opaque)]
pub struct LiveEncoder {
    source: LiveSource,
    layers: u8,
}

impl LiveEncoder {
    pub fn create(
        name: String,
        data: Vec<u8>,
        size: u16,
        ecc: String,
        compress: bool,
        layers: u8,
    ) -> Result<Self, String> {
        let level = match ecc.as_str() {
            "LOW" => QrCodeEcc::Low,
            "MEDIUM" => QrCodeEcc::Medium,
            "QUARTILE" => QrCodeEcc::Quartile,
            "HIGH" => QrCodeEcc::High,
            _ => return Err("invalid ECC".into()),
        };
        if !(1..=4).contains(&layers) {
            return Err("invalid depth".into());
        }
        let source =
            LiveSource::new(&name, &data, size, level, compress).map_err(|e| e.to_string())?;
        Ok(Self { source, layers })
    }

    pub fn next_frame(&mut self) -> Result<Vec<u8>, String> {
        let labels = self
            .source
            .next_layers(self.layers)
            .map_err(|e| e.to_string())?;
        Ok(crate::color::render(&labels, self.layers))
    }
}

pub fn decode_live_color(jpeg: Vec<u8>, base: Vec<u8>) -> Vec<Vec<u8>> {
    crate::color::decode(&jpeg, &base)
}

// Desktop camera frames are already RGB888. Avoid a lossy JPEG round trip.
pub fn decode_live_rgb(rgb: Vec<u8>, width: u32, height: u32, base: Vec<u8>) -> Vec<Vec<u8>> {
    if !(1..=4096).contains(&width)
        || !(1..=4096).contains(&height)
        || rgb.len() != (width * height * 3) as usize
    {
        return vec![];
    }
    match image::RgbImage::from_raw(width, height, rgb) {
        Some(frame) => crate::color::decode_image(frame, &base),
        None => vec![],
    }
}
