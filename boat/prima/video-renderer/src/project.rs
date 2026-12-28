use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug)]
pub struct Project {
    pub storyboard: Storyboard,
    pub design: Design,
}

impl Project {
    pub fn load(dir: &Path) -> Result<Self, String> {
        Ok(Self {
            storyboard: read_json(&dir.join("storyboard.json"))?,
            design: read_json(&dir.join("design.json"))?,
        })
    }
}

#[derive(Debug, Deserialize, Serialize)]
pub struct Storyboard {
    pub title: String,
    /// One line under the title on the cover
    #[serde(default)]
    pub subtitle: String,
    /// Lines of the end card; no end card when empty
    #[serde(default)]
    pub end: Vec<String>,
    #[serde(default)]
    pub clips: Vec<Clip>,
    #[serde(default)]
    pub checks: Vec<Check>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Clip {
    pub number: String,
    pub file: String,
    pub width: f64,
    pub height: f64,
    pub segments: Vec<Segment>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Segment {
    pub start: f64,
    pub end: f64,
    #[serde(default = "normal_speed")]
    pub speed: f64,
    #[serde(default)]
    pub caption: String,
    /// Where the page was when the step ended
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub events: Vec<Event>,
    /// Seconds the last frame of the segment stays on screen
    #[serde(default)]
    pub hold: f64,
    /// The element the step clicked or filled, in fractions of the recording
    #[serde(default)]
    pub target: Option<Rect>,
    /// How many times the camera enlarges the target, 0 for no zoom
    #[serde(default)]
    pub zoom: f64,
    #[serde(default)]
    pub focus: bool,
    /// Seconds into the segment, on screen, when the step's action was done
    #[serde(default)]
    pub acted: f64,
    /// The target is an area `--zoom` gave, not the element the step acted on
    #[serde(default)]
    pub area: bool,
    /// The element the step acted on, kept when the target is an area
    #[serde(default)]
    pub element: Option<Rect>,
    /// How the segment takes over from the footage before it
    #[serde(default)]
    pub transition: Transition,
}

#[derive(Debug, Clone, Copy, Default, Deserialize, Serialize)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
pub struct Transition {
    /// cut, fade, slide or zoom; empty for none
    pub kind: String,
    pub seconds: f64,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Event {
    pub source: String,
    pub error: bool,
    pub text: String,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Check {
    pub number: String,
    pub text: String,
    pub status: String,
    #[serde(default)]
    pub evidence: String,
}

#[derive(Debug, Deserialize)]
pub struct Design {
    pub default_font: String,
    /// Colors, fonts and sizes: whatever the templates read as `theme`
    pub theme: serde_json::Value,
    pub scenes: Vec<SceneDesign>,
}

#[derive(Debug, Deserialize)]
pub struct SceneDesign {
    pub template: String,
    /// "clips" makes one scene per recording, "checks" one per page of results, "end" one scene when
    /// the storyboard has end lines and none otherwise
    #[serde(default)]
    pub each: String,
    #[serde(default = "one_page")]
    pub page: usize,
    #[serde(default)]
    pub seconds: f64,
    #[serde(default)]
    pub seconds_per_item: f64,
}

fn normal_speed() -> f64 {
    1.0
}

fn one_page() -> usize {
    5
}

fn read_json<T: DeserializeOwned>(path: &Path) -> Result<T, String> {
    let text = std::fs::read_to_string(path).map_err(|error| format!("{}: {error}", path.display()))?;
    serde_json::from_str(&text).map_err(|error| format!("{}: {error}", path.display()))
}
