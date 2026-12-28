use crate::project::{Project, Rect};
use crate::text::{Fonts, Style};
use crate::video::{HEIGHT, WIDTH};
use fframes::animation::{AnimationRuntime, Easing};
use minijinja::value::ViaDeserialize;
use minijinja::{AutoEscape, Environment, Error, ErrorKind, UndefinedBehavior, Value};
use serde::Deserialize;
use std::collections::HashMap;
use std::path::Path;

const SPRING: Easing = Easing::Spring { mass: 1.0, stiffness: 180.0, damping: 22.0 };
const DEFAULT_LINES: usize = 3;
/// The largest share of the view a zoomed target may take, so it is still seen whole
const ZOOM_FILL: f64 = 0.7;
const CANVAS_WIDTH: f64 = WIDTH as f64;
const CANVAS_HEIGHT: f64 = HEIGHT as f64;

#[derive(Debug)]
pub struct Templates(Environment<'static>);

impl Templates {
    pub fn load(dir: &Path, project: &Project) -> Result<Self, String> {
        let mut env = Environment::new();
        env.set_undefined_behavior(UndefinedBehavior::Strict);
        env.set_auto_escape_callback(|_| AutoEscape::Html);
        env.add_global("theme", Value::from_serialize(&project.design.theme));
        env.add_function("ease", |t: f64, start: f64, end: f64, from: f64, to: f64| ease(t, start, end, from, to, &Easing::EaseOut));
        env.add_function("ease_in", |t: f64, start: f64, end: f64, from: f64, to: f64| ease(t, start, end, from, to, &Easing::EaseIn));
        env.add_function("ease_in_out", |t: f64, start: f64, end: f64, from: f64, to: f64| ease(t, start, end, from, to, &Easing::EaseInOut));
        env.add_function("spring", spring);
        env.add_function("zoom", |view: ViaDeserialize<Rect>, target: ViaDeserialize<Rect>, level: f64| Value::from_serialize(zoom(&view, &target, level)));
        env.add_function("mix", |from: ViaDeserialize<Rect>, to: ViaDeserialize<Rect>, amount: f64| Value::from_serialize(mix(&from, &to, amount)));
        env.add_function("contains", |area: Option<ViaDeserialize<Rect>>, inner: Option<ViaDeserialize<Rect>>| match (area, inner) {
            (Some(area), Some(inner)) => contains(&area, &inner),
            _ => false,
        });
        let crops: HashMap<String, String> = project.design.theme.get("crop").and_then(|crop| serde_json::from_value(crop.clone()).ok()).unwrap_or_default();
        env.add_function("fit", move |clip: ViaDeserialize<Recording>| Value::from_serialize(fit(&clip, crops.get(&clip.number).map_or("", String::as_str))));

        let fonts = Fonts::load(&dir.join("media"))?;
        let measuring = fonts.clone();
        env.add_function("text_width", move |text: String, style: ViaDeserialize<Style>| measuring.width(&text, &style).map_err(invalid));
        env.add_function("wrap", move |text: String, width: f64, style: ViaDeserialize<Style>, lines: Option<usize>| {
            fonts.wrap(&text, width, lines.unwrap_or(DEFAULT_LINES), &style).map_err(invalid)
        });

        let scenes = dir.join("scenes");
        let entries = std::fs::read_dir(&scenes).map_err(|error| format!("{}: {error}", scenes.display()))?;
        for path in entries.flatten().map(|entry| entry.path()) {
            if path.extension().and_then(|value| value.to_str()) != Some("svg") {
                continue;
            }
            let Some(name) = path.file_stem().and_then(|value| value.to_str()) else { continue };
            let source = std::fs::read_to_string(&path).map_err(|error| format!("{}: {error}", path.display()))?;
            env.add_template_owned(name.to_owned(), source).map_err(|error| describe(name, &error))?;
        }
        Ok(Self(env))
    }

    pub fn render(&self, name: &str, context: Value) -> Result<String, String> {
        let template = self.0.get_template(name).map_err(|error| describe(name, &error))?;
        template.render(context).map_err(|error| describe(name, &error))
    }
}

fn ease(t: f64, start: f64, end: f64, from: f64, to: f64, easing: &Easing) -> f64 {
    if t <= start {
        return from;
    }
    if t >= end {
        return to;
    }
    let progress = AnimationRuntime::new((end - start) as f32, easing).solve(&((t - start) as f32));
    from + (to - from) * f64::from(progress)
}

fn spring(t: f64, start: f64, from: f64, to: f64) -> f64 {
    if t <= start {
        return from;
    }
    let runtime = AnimationRuntime::new(f32::MAX, &SPRING);
    let elapsed = (t - start) as f32;
    if elapsed >= runtime.get_duration() {
        return to;
    }
    from + (to - from) * f64::from(runtime.solve(&elapsed))
}

/// Where to draw `view` so that it shows `target`, given in fractions of the view, `level` times
/// larger: the target comes to the middle as far as the view still fills its own place, and a
/// target too large for the level gets less
fn zoom(view: &Rect, target: &Rect, level: f64) -> Rect {
    let fit = (ZOOM_FILL / target.width.max(0.001)).min(ZOOM_FILL / target.height.max(0.001));
    let level = level.min(fit).max(1.0);
    let width = view.width * level;
    let height = view.height * level;
    let x = view.x + view.width / 2.0 - (target.x + target.width / 2.0) * width;
    let y = view.y + view.height / 2.0 - (target.y + target.height / 2.0) * height;
    Rect {
        x: x.clamp(view.x + view.width - width, view.x),
        y: y.clamp(view.y + view.height - height, view.y),
        width,
        height,
    }
}

/// Where a recording fills the canvas: whole and centred, or across the full width with the
/// `crop` edge, top or bottom, cut off
fn fit(clip: &Recording, crop: &str) -> Rect {
    let scale = match crop {
        "" => (CANVAS_WIDTH / clip.width).min(CANVAS_HEIGHT / clip.height),
        _ => CANVAS_WIDTH / clip.width,
    };
    let width = (clip.width * scale).round();
    let height = (clip.height * scale).round();
    let y = match crop {
        "bottom" => 0.0,
        "top" => CANVAS_HEIGHT - height,
        _ => ((CANVAS_HEIGHT - height) / 2.0).round(),
    };
    Rect { x: ((CANVAS_WIDTH - width) / 2.0).round(), y, width, height }
}

#[derive(Deserialize)]
struct Recording {
    #[serde(default)]
    number: String,
    width: f64,
    height: f64,
}

/// The rectangle `amount` of the way from `from` to `to`
fn mix(from: &Rect, to: &Rect, amount: f64) -> Rect {
    let between = |a: f64, b: f64| a + (b - a) * amount;
    Rect { x: between(from.x, to.x), y: between(from.y, to.y), width: between(from.width, to.width), height: between(from.height, to.height) }
}

/// Whether the middle of `inner` lies within `area`
fn contains(area: &Rect, inner: &Rect) -> bool {
    let x = inner.x + inner.width / 2.0;
    let y = inner.y + inner.height / 2.0;
    x >= area.x && x <= area.x + area.width && y >= area.y && y <= area.y + area.height
}

fn invalid(message: String) -> Error {
    Error::new(ErrorKind::InvalidOperation, message)
}

fn describe(name: &str, error: &Error) -> String {
    let mut message = format!("scenes/{name}.svg: {error}");
    let mut source = std::error::Error::source(error);
    while let Some(cause) = source {
        message.push_str(&format!(": {cause}"));
        source = cause.source();
    }
    message
}
