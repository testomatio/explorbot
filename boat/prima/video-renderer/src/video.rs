use crate::project::{Check, Clip, Project, SceneDesign, Segment};
use crate::svg;
use crate::template::Templates;
use fframes::{AudioMap, Duration, FFramesContext, FFramesSyncedVideoFrame, Frame, FrameConvertOptions, ResizeVideoFrame, Scene, Scenes, Svgr, Video};
use fframes::usvgr::PreloadedImageData;
use minijinja::{Value, context};
use std::cell::RefCell;
use std::collections::VecDeque;
use std::sync::Arc;

/// The size of the video, and of the canvas templates draw on
pub const WIDTH: usize = 1920;
pub const HEIGHT: usize = 1080;
/// The rate Prima records at, so every frame of a recording is shown once
const FPS: usize = 30;
const BACKGROUND: &str = "background";
/// Frames of the recordings a render thread keeps resized, so a frame shown again or a cut
/// fading out does not take the decoder back
const RECENT_FRAMES: usize = 4;

thread_local! {
    static RECENT: RefCell<VecDeque<(String, i64, u32, Arc<PreloadedImageData>)>> = const { RefCell::new(VecDeque::new()) };
}

pub struct StoryVideo<'p> {
    templates: &'p Templates,
    title: &'p str,
    scenes: Vec<StoryScene<'p>>,
}

impl<'p> StoryVideo<'p> {
    pub fn new(project: &'p Project, templates: &'p Templates) -> Result<Self, String> {
        let mut scenes: Vec<StoryScene> = project.design.scenes.iter().flat_map(|design| StoryScene::build(design, project, templates)).collect();
        let names: Vec<&'static str> = scenes.iter().map(|scene| scene.name).collect();
        let total = scenes.len();
        for (index, scene) in scenes.iter_mut().enumerate() {
            scene.place = Place {
                index,
                total,
                previous: index.checked_sub(1).map_or("", |previous| names[previous]),
                next: names.get(index + 1).copied().unwrap_or_default(),
            };
        }
        if scenes.is_empty() {
            return Err("design.json and storyboard.json give no scene to show".to_owned());
        }
        // a scene without a recording of its own shows the first frame of the video when it comes
        // before the recordings, and the last one when it comes after them
        let clips = &project.storyboard.clips;
        let recorded: Vec<bool> = scenes.iter().map(|scene| scene.clip.is_some()).collect();
        for (index, scene) in scenes.iter_mut().enumerate() {
            if scene.clip.is_some() {
                continue;
            }
            scene.still = match recorded[index + 1..].contains(&true) {
                true => clips.first().map(|clip| (clip, true)),
                false => clips.last().map(|clip| (clip, false)),
            };
        }
        Ok(Self { templates, title: &project.storyboard.title, scenes })
    }
}

impl Video for StoryVideo<'_> {
    const FPS: usize = FPS;
    const WIDTH: usize = WIDTH;
    const HEIGHT: usize = HEIGHT;

    fn duration(&self) -> Duration<'_> {
        Duration::Auto
    }

    fn audio(&self) -> AudioMap<'_> {
        AudioMap::none()
    }

    fn define_scenes(&self) -> Scenes<'_> {
        Scenes::from(self.scenes.iter().map(|scene| scene as &dyn Scene).collect::<Vec<_>>())
    }

    fn render_frame<'a>(&'a self, frame: Frame, ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
        let seconds: f64 = self.scenes.iter().map(|scene| scene.seconds).sum();
        let values = context! { t => f64::from(frame.seconds()), seconds, title => self.title };
        let background = draw(self.templates, BACKGROUND, values, &|_, _| Vec::new());
        fframes::svgr!(
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1920 1080" width={WIDTH} height={HEIGHT}>
                {background}
                {ctx.render_scenes(&frame)}
            </svg>
        )
    }
}

#[derive(Debug)]
struct StoryScene<'p> {
    name: &'static str,
    templates: &'p Templates,
    project: &'p Project,
    seconds: f64,
    clip: Option<&'p Clip>,
    previous_clip: Option<&'p Clip>,
    /// The recording whose first (true) or last frame a scene without its own shows
    still: Option<(&'p Clip, bool)>,
    checks: &'p [Check],
    page: (usize, usize),
    place: Place,
}

#[derive(Debug, Default, Clone)]
struct Place {
    index: usize,
    total: usize,
    previous: &'static str,
    next: &'static str,
}

impl<'p> StoryScene<'p> {
    fn build(design: &SceneDesign, project: &'p Project, templates: &'p Templates) -> Vec<Self> {
        let name: &'static str = Box::leak(design.template.clone().into_boxed_str());
        let scene = |seconds: f64, clip: Option<&'p Clip>, previous_clip: Option<&'p Clip>, checks: &'p [Check], page: (usize, usize)| Self {
            name,
            templates,
            project,
            seconds,
            clip,
            previous_clip,
            still: None,
            checks,
            page,
            place: Place::default(),
        };
        if design.each == "clips" {
            let clips = &project.storyboard.clips;
            let previous = |index: usize| index.checked_sub(1).map(|previous| &clips[previous]);
            return clips.iter().enumerate().map(|(index, clip)| scene(design.seconds + clip_seconds(clip), Some(clip), previous(index), &[], (0, 1))).collect();
        }
        if design.each == "checks" {
            let pages: Vec<&[Check]> = project.storyboard.checks.chunks(design.page.max(1)).collect();
            let total = pages.len();
            let pages = pages.into_iter().enumerate();
            return pages.map(|(index, checks)| scene(design.seconds + design.seconds_per_item * checks.len() as f64, None, None, checks, (index, total))).collect();
        }
        if design.each == "end" && project.storyboard.end.is_empty() {
            return Vec::new();
        }
        vec![scene(design.seconds, None, None, &project.storyboard.checks, (0, 1))]
    }

    fn values(&self, t: f64, ctx: &FFramesContext<'_, '_>) -> Value {
        let all = &self.project.storyboard.checks;
        let shared = context! {
            t,
            seconds => self.seconds,
            title => self.project.storyboard.title,
            subtitle => self.project.storyboard.subtitle,
            end => self.project.storyboard.end,
            scene => context! { index => self.place.index, total => self.place.total, previous => self.place.previous, next => self.place.next },
            page => context! { index => self.page.0, total => self.page.1 },
            checks => self.checks,
            passed => all.iter().filter(|check| check.status == "passed").count(),
            total => all.len(),
        };
        let Some(clip) = self.clip else {
            return match self.still {
                Some((clip, _)) => context! { clip, ..shared },
                None => shared,
            };
        };
        let (index, at) = segment_at(clip, t);
        let caption = Caption::at(clip, index);
        let segment = &clip.segments[index];
        let seconds = segment_seconds(segment);
        let mut transition = context! { kind => "", seconds => 0.0, t => t - at };
        if !matches!(segment.transition.kind.as_str(), "" | "cut") && self.left_frame(ctx, clip, index).is_some() {
            transition = context! { kind => segment.transition.kind, seconds => segment.transition.seconds, t => t - at };
        }
        let neighbour = |other: Option<&Segment>| context! { zoom => other.map_or(0.0, |other| other.zoom), focus => other.is_some_and(|other| other.focus), target => other.and_then(|other| other.target), caption => other.map_or("", |other| other.caption.as_str()), acted => other.map_or(0.0, |other| other.acted), area => other.is_some_and(|other| other.area), element => other.and_then(|other| other.element), seconds => other.map_or(0.0, segment_seconds) };
        context! {
            clip,
            segment => context! {
                index,
                total => clip.segments.len(),
                t => t - at,
                seconds,
                hold => segment.hold,
                url => segment.url,
                events => segment.events,
                target => segment.target,
                zoom => segment.zoom,
                focus => segment.focus,
                acted => segment.acted,
                area => segment.area,
                element => segment.element,
                before => neighbour(index.checked_sub(1).map(|before| &clip.segments[before])),
                after => neighbour(clip.segments.get(index + 1)),
            },
            transition,
            caption => context! { text => clip.segments[index].caption, t => t - caption.start, left => caption.end - t, index => caption.index, total => caption.total },
            ..shared
        }
    }
}

impl Scene for StoryScene<'_> {
    fn name(&self) -> &'static str {
        self.name
    }

    fn duration(&self) -> Duration<'_> {
        Duration::Seconds(self.seconds as f32)
    }

    fn render_frame<'a>(&'a self, frame: Frame, ctx: &FFramesContext<'a, '_>) -> Svgr<'a> {
        let t = f64::from(frame.seconds());
        draw(self.templates, self.name, self.values(t, ctx), &|href, width| self.footage(&frame, ctx, t, href, width))
    }
}

impl<'p> StoryScene<'p> {
    /// The frames behind `href` at `t`, bottom first, each with its opacity. For the recording, a
    /// position between two frames of a slowed or sped up step blends them, so it does not stutter.
    /// For the previous footage, the frame the cut left, while the transition from it lasts.
    fn footage(&self, frame: &Frame, ctx: &FFramesContext<'_, '_>, t: f64, href: &str, width: f64) -> Vec<(Arc<PreloadedImageData>, f64)> {
        let Some(clip) = self.clip else { return self.still_frame(frame, ctx, href, width) };
        let (index, at) = segment_at(clip, t);
        let segment = &clip.segments[index];
        let played = output_frame(t) - first_frame(at);
        if href == svg::PREVIOUS_HREF {
            let transition = &segment.transition;
            if matches!(transition.kind.as_str(), "" | "cut") || played >= (transition.seconds * FPS as f64).round() {
                return Vec::new();
            }
            let Some((left, number)) = self.left_frame(ctx, clip, index) else { return Vec::new() };
            return source_frame(frame, ctx, left, number, source_rate(ctx, left), width).map(|image| vec![(image, 1.0)]).unwrap_or_default();
        }

        let rate = source_rate(ctx, clip);
        let (first, last) = frame_range(segment, rate);
        let position = (first + played * segment.speed * rate / FPS as f64).min(last);
        let shown = position.floor();
        let mut layers = vec![(shown, 1.0)];
        if position - shown > 0.01 {
            layers.push((shown + 1.0, position - shown));
        }
        layers.into_iter().filter_map(|(number, opacity)| Some((source_frame(frame, ctx, clip, number, rate, width)?, opacity))).collect()
    }

    fn still_frame(&self, frame: &Frame, ctx: &FFramesContext<'_, '_>, href: &str, width: f64) -> Vec<(Arc<PreloadedImageData>, f64)> {
        let Some((clip, first)) = self.still.filter(|_| href == svg::CLIP_HREF) else { return Vec::new() };
        let rate = source_rate(ctx, clip);
        let segment = match first {
            true => clip.segments.first(),
            false => clip.segments.last(),
        };
        let Some(segment) = segment else { return Vec::new() };
        let (start, end) = frame_range(segment, rate);
        let number = if first { start } else { end };
        source_frame(frame, ctx, clip, number, rate, width).map(|image| vec![(image, 1.0)]).unwrap_or_default()
    }

    /// The last frame before the cut into segment `index`: of the segment before it, or of the
    /// recording of the scene before when that one shows its recording in the same place
    fn left_frame(&self, ctx: &FFramesContext<'_, '_>, clip: &'p Clip, index: usize) -> Option<(&'p Clip, f64)> {
        let segment = &clip.segments[index];
        if let Some(previous) = index.checked_sub(1).map(|previous| &clip.segments[previous]) {
            let rate = source_rate(ctx, clip);
            return (segment.start - previous.end > 1.5 / rate).then(|| (clip, frame_range(previous, rate).1));
        }
        let previous_clip = self.previous_clip.filter(|_| self.place.previous == self.name)?;
        let previous = previous_clip.segments.last()?;
        Some((previous_clip, frame_range(previous, source_rate(ctx, previous_clip)).1))
    }
}

struct Caption {
    start: f64,
    end: f64,
    index: usize,
    total: usize,
}

impl Caption {
    /// Neighbouring segments with the same text show one caption, so it moves in and out once
    fn at(clip: &Clip, segment: usize) -> Self {
        let mut captions: Vec<Self> = Vec::new();
        let mut shown = 0;
        let mut total = 0;
        let mut start = 0.0;
        for (index, part) in clip.segments.iter().enumerate() {
            let end = start + segment_seconds(part);
            let continues = index > 0 && clip.segments[index - 1].caption == part.caption;
            match captions.last_mut() {
                Some(last) if continues => last.end = end,
                _ => {
                    total += usize::from(!part.caption.is_empty());
                    captions.push(Self { start, end, index: total, total: 0 });
                }
            }
            if index == segment {
                shown = captions.len() - 1;
            }
            start = end;
        }
        Self { total, ..captions.swap_remove(shown) }
    }
}

fn draw(templates: &Templates, name: &str, values: Value, clip: svg::Footage) -> Svgr<'static> {
    let drawn = templates.render(name, values).and_then(|markup| svg::parse(&markup, clip).map_err(|error| format!("scenes/{name}.svg: {error}")));
    // fframes stops the render on a panic and names the frame, which is what a broken scene needs
    drawn.unwrap_or_else(|error| panic!("{error}"))
}

/// The segment shown at `t` seconds of the scene and when it started
fn segment_at(clip: &Clip, t: f64) -> (usize, f64) {
    let frame = output_frame(t);
    let mut start = 0.0;
    for (index, segment) in clip.segments.iter().enumerate() {
        let end = start + segment_seconds(segment);
        if frame < first_frame(end) || index + 1 == clip.segments.len() {
            return (index, start);
        }
        start = end;
    }
    (0, 0.0)
}

/// The number of the frame of the video on screen at `seconds`. Frames are counted, not
/// timed: their time is a float that lands on either side of a frame.
fn output_frame(seconds: f64) -> f64 {
    (seconds * FPS as f64).round()
}

/// The number of the first frame of the video at or after `seconds`
fn first_frame(seconds: f64) -> f64 {
    (seconds * FPS as f64 - 1e-6).ceil()
}

/// The first and the last frame of a recording a segment shows
fn frame_range(segment: &Segment, rate: f64) -> (f64, f64) {
    let first = (segment.start * rate).round();
    (first, ((segment.end * rate - 1e-6).ceil() - 1.0).max(first))
}

fn source_rate(ctx: &FFramesContext<'_, '_>, clip: &Clip) -> f64 {
    let rate = ctx.get_video(&clip.file).and_then(|video| video.metadata).map(|metadata| f64::from(metadata.fps));
    rate.filter(|rate| *rate > 0.0).unwrap_or(FPS as f64)
}

/// Frame `number` of a recording, resized to `width` of the canvas
fn source_frame(frame: &Frame, ctx: &FFramesContext<'_, '_>, clip: &Clip, number: f64, rate: f64, width: f64) -> Option<Arc<PreloadedImageData>> {
    let width = width.round().max(1.0) as u32;
    let key = number as i64;
    let recent = RECENT.with_borrow(|recent| recent.iter().find(|(file, at, size, _)| *file == clip.file && *at == key && *size == width).map(|(_, _, _, image)| image.clone()));
    if recent.is_some() {
        return recent;
    }
    let image = frame.video_frame_at(ctx, &clip.file, number / rate, None)?;
    let height = (f64::from(width) * clip.height / clip.width).round().max(1.0) as u32;
    let resize = ResizeVideoFrame { width, height };
    let image = image.into_resized_image(&FrameConvertOptions { resize })?.href();
    RECENT.with_borrow_mut(|recent| {
        if recent.len() == RECENT_FRAMES {
            recent.pop_front();
        }
        recent.push_back((clip.file.clone(), key, width, image.clone()));
    });
    Some(image)
}

fn segment_seconds(segment: &Segment) -> f64 {
    (segment.end - segment.start) / segment.speed + segment.hold
}

fn clip_seconds(clip: &Clip) -> f64 {
    clip.segments.iter().map(segment_seconds).sum::<f64>()
}
