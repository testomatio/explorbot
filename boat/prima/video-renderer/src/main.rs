mod project;
mod svg;
mod template;
mod text;
mod video;

use fframes::cli::{self, clap};
use fframes::{CombinedMediaProvider, EncoderOptions, MediaDirectory, MediaProcessingOptions, MediaProvider, RenderOptions, YuvMatrix};
use std::path::{Path, PathBuf};
use std::process::ExitCode;

#[derive(Debug, clap::Args)]
struct ProjectArgs {
    /// Folder with storyboard.json, design.json, scenes/, media/ and footage/
    #[arg(long, default_value = ".", global = true)]
    project: PathBuf,
}

fn main() -> ExitCode {
    // a broken scene is reported once, by the command, and not by every render thread too
    std::panic::set_hook(Box::new(|_| {}));
    let args = cli::parse::<ProjectArgs>();
    let dir = args.app.project.clone();
    match run(args, &dir) {
        Ok(code) => code,
        Err(error) => {
            eprintln!("error: {error}");
            ExitCode::FAILURE
        }
    }
}

fn run(args: cli::Cli<ProjectArgs>, dir: &Path) -> Result<ExitCode, String> {
    let project = project::Project::load(dir)?;
    let templates = template::Templates::load(dir, &project)?;
    let video = video::StoryVideo::new(&project, &templates)?;

    let options = MediaProcessingOptions { decode_video_audio: false };
    let media_dir = read_media(&dir.join("media"))?;
    let footage_dir = read_media(&dir.join("footage"))?;
    let media = media_dir.process_media_source_with_options(options).map_err(|error| error.to_string())?;
    let footage = footage_dir.process_media_source_with_options(options).map_err(|error| error.to_string())?;
    let providers = CombinedMediaProvider::from([&media as &dyn MediaProvider, &footage as &dyn MediaProvider]);

    let render = RenderOptions {
        media: Some(&providers),
        default_font: &project.design.default_font,
        // lossless: prima encodes the result once, with the ffmpeg of the machine
        video_encoder_options: EncoderOptions {
            preferred_encoder: Some("ffv1"),
            color_matrix: YuvMatrix::Bt709,
            ..Default::default()
        },
        ..Default::default()
    };
    Ok(cli::new(&video, render).args(args).default_output(dir.join("out.mkv")).run())
}

fn read_media(dir: &Path) -> Result<MediaDirectory, String> {
    MediaDirectory::read_folder(dir).map_err(|error| format!("{}: {error}", dir.display()))
}
