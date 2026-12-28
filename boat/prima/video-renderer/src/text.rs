use serde::Deserialize;
use std::path::Path;
use std::sync::Arc;

const ELLIPSIS: &str = "\u{2026}";

/// Measures text with the font files of the project, so a template can wrap and fit it.
#[derive(Debug, Clone)]
pub struct Fonts(Arc<Vec<Font>>);

#[derive(Debug)]
struct Font {
    family: String,
    weight: u16,
    data: Vec<u8>,
}

impl Fonts {
    pub fn load(dir: &Path) -> Result<Self, String> {
        let mut fonts = Vec::new();
        let entries = std::fs::read_dir(dir).map_err(|error| format!("{}: {error}", dir.display()))?;
        for path in entries.flatten().map(|entry| entry.path()) {
            let extension = path.extension().and_then(|value| value.to_str()).unwrap_or_default();
            if !matches!(extension, "ttf" | "otf") {
                continue;
            }
            let data = std::fs::read(&path).map_err(|error| format!("{}: {error}", path.display()))?;
            let face = ttf_parser::Face::parse(&data, 0).map_err(|error| format!("{}: {error}", path.display()))?;
            let family = family_name(&face).ok_or_else(|| format!("{}: the font has no family name", path.display()))?;
            let weight = face.weight().to_number();
            fonts.push(Font { family, weight, data });
        }
        Ok(Self(Arc::new(fonts)))
    }

    pub fn width(&self, text: &str, style: &Style) -> Result<f64, String> {
        let font = self
            .0
            .iter()
            .filter(|font| font.family == style.family)
            .min_by_key(|font| font.weight.abs_diff(style.weight))
            .ok_or_else(|| format!("font \"{}\" is not in media/", style.family))?;
        let face = ttf_parser::Face::parse(&font.data, 0).map_err(|error| error.to_string())?;
        let missing = f64::from(face.units_per_em()) / 2.0;
        let units: f64 = text
            .chars()
            .map(|char| face.glyph_index(char).and_then(|glyph| face.glyph_hor_advance(glyph)).map_or(missing, f64::from))
            .sum();
        Ok(units * style.size / f64::from(face.units_per_em()))
    }

    pub fn wrap(&self, text: &str, width: f64, max_lines: usize, style: &Style) -> Result<Vec<String>, String> {
        let mut lines: Vec<String> = Vec::new();
        let mut line = String::new();
        for word in text.split_whitespace() {
            let joined = format!("{line} {word}").trim_start().to_owned();
            if self.width(&joined, style)? <= width {
                line = joined;
                continue;
            }
            if !line.is_empty() {
                lines.push(std::mem::take(&mut line));
            }
            for char in word.chars() {
                let longer = format!("{line}{char}");
                if !line.is_empty() && self.width(&longer, style)? > width {
                    lines.push(std::mem::take(&mut line));
                }
                line.push(char);
            }
        }
        if !line.is_empty() {
            lines.push(line);
        }
        if lines.len() > max_lines {
            lines.truncate(max_lines);
            if let Some(last) = lines.last_mut() {
                last.push(' ');
                *last = self.shorten(last, width, style)?;
            }
        }
        Ok(lines)
    }

    /// Cuts `text` so that it ends with an ellipsis within `width`
    fn shorten(&self, text: &str, width: f64, style: &Style) -> Result<String, String> {
        let mut kept = text.trim_end().to_owned();
        while !kept.is_empty() && self.width(&format!("{kept}{ELLIPSIS}"), style)? > width {
            kept.pop();
        }
        Ok(format!("{}{ELLIPSIS}", kept.trim_end()))
    }
}

#[derive(Debug, Deserialize)]
pub struct Style {
    #[serde(rename = "font")]
    pub family: String,
    pub size: f64,
    pub weight: u16,
}

fn family_name(face: &ttf_parser::Face) -> Option<String> {
    let name = |id: u16| face.names().into_iter().filter(|name| name.name_id == id).find_map(|name| name.to_string());
    name(ttf_parser::name_id::TYPOGRAPHIC_FAMILY).or_else(|| name(ttf_parser::name_id::FAMILY))
}
